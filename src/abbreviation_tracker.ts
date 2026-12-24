export interface TrieEntry<T> {
  label: string;
  item: T;
}

class TrieNode<T> {
  public children: Map<string, TrieNode<T>> = new Map();
  public entry?: TrieEntry<T>;
}

/**
 * Prefix tree for fast, symbol-safe abbreviation lookup (Lean 4 / Agda style).
 * Works identically for alphabetic sequences (`alpha`), symbols (`-+`, `->`, `|->`),
 * and mixed sequences (`e-`, `E/`).
 */
export class AbbreviationTrie<T> {
  private readonly root: TrieNode<T> = new TrieNode<T>();

  constructor(entries: Iterable<TrieEntry<T>> = []) {
    for (const entry of entries) {
      this.insert(entry.label, entry.item);
    }
  }

  public insert(label: string, item: T): void {
    if (label.length === 0) {
      return;
    }
    let node = this.root;
    for (const ch of label) {
      let next = node.children.get(ch);
      if (!next) {
        next = new TrieNode<T>();
        node.children.set(ch, next);
      }
      node = next;
    }
    node.entry = { label, item };
  }

  private findNode(prefix: string): TrieNode<T> | undefined {
    let node: TrieNode<T> | undefined = this.root;
    for (const ch of prefix) {
      node = node.children.get(ch);
      if (!node) {
        return undefined;
      }
    }
    return node;
  }

  public getExact(prefix: string): T | undefined {
    if (prefix.length === 0) {
      return undefined;
    }
    return this.findNode(prefix)?.entry?.item;
  }

  public hasPrefix(prefix: string): boolean {
    if (prefix.length === 0) {
      return this.root.children.size > 0;
    }
    return this.findNode(prefix) !== undefined;
  }

  public hasLongerPrefix(prefix: string): boolean {
    const node = this.findNode(prefix);
    return node !== undefined && node.children.size > 0;
  }

  /**
   * Returns true if `prefix` matches an entry exactly and no other entry
   * has `prefix` as a strict prefix.
   */
  public isUniqueExact(prefix: string): boolean {
    if (prefix.length === 0) {
      return false;
    }
    const node = this.findNode(prefix);
    return node !== undefined && node.entry !== undefined && node.children.size === 0;
  }

  public getCompletions(prefix: string): TrieEntry<T>[] {
    const startNode = this.findNode(prefix);
    if (!startNode) {
      return [];
    }
    const results: TrieEntry<T>[] = [];
    const dfs = (node: TrieNode<T>) => {
      if (node.entry) {
        results.push(node.entry);
      }
      for (const child of node.children.values()) {
        dfs(child);
      }
    };
    dfs(startNode);
    return results;
  }
}

export interface TextChange {
  /** Offset in the document BEFORE this change was applied */
  rangeOffset: number;
  /** Length of the replaced range BEFORE this change */
  rangeLength: number;
  /** Newly inserted text */
  text: string;
}

export interface TrackingOptions {
  eagerReplacement: boolean;
  consumeCommitSpace: boolean;
}

export const AUTO_CLOSE_PAIRS: Readonly<Record<string, string>> = {
  "(": ")",
  "[": "]",
  "{": "}",
  "<": ">",
  "\"": "\"",
  "'": "'"
};

export type AbbreviationAction<T> =
  | { kind: "continue" }
  | { kind: "abort" }
  | {
      kind: "stripAutoClose";
      /** Range [deleteStart, deleteEnd) in the CURRENT (post-change) document to remove */
      deleteStart: number;
      deleteEnd: number;
    }
  | {
      kind: "replace";
      /** Range [start, end) in the CURRENT (post-change) document to replace */
      replaceStart: number;
      replaceEnd: number;
      item: T;
      /** Text that triggered commit and remains immediately after `replaceEnd` (empty if consumed) */
      trailingText: string;
    };

/**
 * Tracks a single active abbreviation sequence in a document.
 * All offsets are UTF-16 code unit offsets matching VS Code's `document.offsetAt`.
 */
export class TrackedAbbreviation<T> {
  public startOffset: number;
  public text: string;

  constructor(
    public readonly imName: string,
    public readonly trigger: string,
    startOffset: number,
    public readonly trie: AbbreviationTrie<T>,
    initialText: string = ""
  ) {
    this.startOffset = startOffset;
    this.text = initialText;
  }

  public get bodyStartOffset(): number {
    return this.startOffset + this.trigger.length;
  }

  public get endOffset(): number {
    return this.startOffset + this.trigger.length + this.text.length;
  }

  public getExactMatch(): T | undefined {
    return this.trie.getExact(this.text);
  }

  public containsOffset(offset: number): boolean {
    return offset >= this.startOffset && offset <= this.endOffset;
  }

  /**
   * Processes a single document change and returns the resulting state transition.
   */
  public processChange(
    change: TextChange,
    options: TrackingOptions
  ): AbbreviationAction<T> {
    // Typing over an auto-closed character right after the abbreviation (e.g. `$`
    // in `$:e|$`) replaces it with itself, which amounts to appending it.
    if (
      change.rangeOffset === this.endOffset &&
      change.rangeLength === 1 &&
      change.text.length === 1
    ) {
      change = { ...change, rangeLength: 0 };
    }

    const changeStart = change.rangeOffset;
    const changeEnd = change.rangeOffset + change.rangeLength;
    const delta = change.text.length - change.rangeLength;

    // 1. Change strictly before the trigger: shift offsets
    if (changeEnd <= this.startOffset) {
      this.startOffset += delta;
      return { kind: "continue" };
    }

    // 2. Change strictly after the tracked range: unaffected
    if (changeStart > this.endOffset) {
      return { kind: "continue" };
    }

    // 3. Change overlaps or deletes the trigger itself: abort cleanly
    if (changeStart < this.bodyStartOffset) {
      return { kind: "abort" };
    }

    // 4. Change is inside [bodyStartOffset, endOffset]
    const oldText = this.text;
    const oldEndOffset = this.endOffset;
    const relStart = changeStart - this.bodyStartOffset;
    const relEnd = Math.min(changeEnd - this.bodyStartOffset, oldText.length);

    // If the change extends past the tracked abbreviation, abort to avoid corrupting trailing text
    if (changeEnd > oldEndOffset) {
      return { kind: "abort" };
    }

    // Handle VS Code auto-closing brackets/quotes (e.g. typing `(` inserts `()`).
    // When the opening character extends a valid abbreviation prefix (e.g. `;(->`
    // for `\hookrightarrow`, `;[-` for `\sqsubseteq`, `;{` for `\in`), strip the
    // auto-inserted closing character so it never leaves garbage behind.
    if (
      change.rangeLength === 0 &&
      change.text.length === 2 &&
      AUTO_CLOSE_PAIRS[change.text[0]] === change.text[1]
    ) {
      const openChar = change.text[0];
      const candidateText =
        oldText.slice(0, relStart) + openChar + oldText.slice(relEnd);
      if (this.trie.hasPrefix(candidateText)) {
        this.text = candidateText;
        if (options.eagerReplacement && this.trie.isUniqueExact(candidateText)) {
          const item = this.trie.getExact(candidateText);
          if (item !== undefined) {
            return {
              kind: "replace",
              // Cover trigger + candidateText + the auto-inserted closing char
              replaceStart: this.startOffset,
              replaceEnd: this.endOffset + 1,
              item,
              trailingText: ""
            };
          }
        }
        return {
          kind: "stripAutoClose",
          deleteStart: changeStart + 1,
          deleteEnd: changeStart + 2
        };
      }
    }

    const newText =
      oldText.slice(0, relStart) + change.text + oldText.slice(relEnd);

    // Still a valid prefix (including empty string after backspacing to trigger)
    if (this.trie.hasPrefix(newText)) {
      this.text = newText;
      if (options.eagerReplacement && this.trie.isUniqueExact(newText)) {
        const item = this.trie.getExact(newText);
        if (item !== undefined) {
          return {
            kind: "replace",
            replaceStart: this.startOffset,
            replaceEnd: this.endOffset,
            item,
            trailingText: ""
          };
        }
      }
      return { kind: "continue" };
    }

    // Not a valid prefix anymore.
    // If the user appended text at the end of an exact match, commit the exact match
    // and preserve the newly typed character(s) (e.g. `\alpha$` -> `α$`, `;e+` -> `\epsilon+`).
    const isSimpleAppend =
      changeStart === oldEndOffset &&
      change.rangeLength === 0 &&
      change.text.length > 0;

    if (isSimpleAppend) {
      const exactItem = this.trie.getExact(oldText);
      if (exactItem !== undefined) {
        const consumeSpace =
          options.consumeCommitSpace && change.text === " ";
        return {
          kind: "replace",
          replaceStart: this.startOffset,
          replaceEnd: consumeSpace
            ? oldEndOffset + change.text.length
            : oldEndOffset,
          item: exactItem,
          trailingText: consumeSpace ? "" : change.text
        };
      }
    }

    // Otherwise abort cleanly without modifying the document!
    return { kind: "abort" };
  }
}
