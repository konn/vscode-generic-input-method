import {
  commands,
  Disposable,
  Range,
  SnippetString,
  TextDocument,
  TextDocumentChangeEvent,
  TextEditor,
  TextEditorDecorationType,
  TextEditorSelectionChangeEvent,
  ThemeColor,
  window,
  workspace
} from "vscode";
import InputMethod, { InputMethodItem } from "./input_method";
import {
  TrackedAbbreviation,
  TrackingOptions
} from "./abbreviation_tracker";

interface PendingReplacement {
  replaceStart: number;
  replaceEnd: number;
  item: InputMethodItem;
  trailingText: string;
}

/**
 * Checks whether a SnippetString contains interactive tabstops/placeholders
 * (`$0`, `$1`, `${1:...}`, `${TM_...}`, etc.).
 */
function hasSnippetTabstops(snippetValue: string): boolean {
  // Match unescaped `$` followed by digit, `{`, or uppercase variable name
  for (let i = 0; i < snippetValue.length; i++) {
    if (snippetValue[i] === "\\") {
      i++; // skip escaped character
      continue;
    }
    if (snippetValue[i] === "$") {
      const next = snippetValue[i + 1];
      if (next && (next === "{" || (next >= "0" && next <= "9") || (next >= "A" && next <= "Z"))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Unescapes a SnippetString that has no tabstops into literal plain text.
 */
function unescapeSnippetPlainText(snippetValue: string): string {
  return snippetValue.replace(/\\([\\$}])/g, "$1");
}

/**
 * Lean 4 / Agda-style abbreviation rewriter for VS Code editors.
 *
 * Tracks active trigger sequences directly via `onDidChangeTextDocument` and
 * `onDidChangeTextEditorSelection`, renders a subtle underline decoration while
 * an abbreviation is active, and performs exact range-based replacements so
 * symbol-heavy sequences (`-+`, `->`, `|->`, `\$`) never corrupt text or drop
 * characters.
 */
export class AbbreviationRewriter implements Disposable {
  private readonly disposables: Disposable[] = [];
  private readonly decorationType: TextEditorDecorationType;
  private tracked: TrackedAbbreviation<InputMethodItem>[] = [];
  private trackedDocumentUri?: string;
  private isRewriting = false;

  constructor(private readonly getInputMethods: () => Iterable<InputMethod>) {
    this.decorationType = window.createTextEditorDecorationType({
      textDecoration: "none; border-bottom: 1px dotted",
      borderColor: new ThemeColor("editorInfo.foreground")
    });
    this.disposables.push(this.decorationType);

    this.disposables.push(
      workspace.onDidChangeTextDocument(e => this.onDidChangeTextDocument(e)),
      window.onDidChangeTextEditorSelection(e =>
        this.onDidChangeSelection(e)
      ),
      window.onDidChangeActiveTextEditor(() => this.abortAll())
    );
  }

  public dispose(): void {
    this.abortAll();
    this.disposables.forEach(d => d.dispose());
  }

  private getOptions(): {
    enabled: boolean;
    tracking: TrackingOptions;
    replaceOnCursorMove: boolean;
  } {
    const cfg = workspace.getConfiguration("generic-input-methods");
    return {
      enabled: cfg.get<boolean>("enabled", true),
      tracking: {
        eagerReplacement: cfg.get<boolean>("eagerReplacement", true),
        consumeCommitSpace: cfg.get<boolean>("consumeCommitSpace", false)
      },
      replaceOnCursorMove: cfg.get<boolean>("replaceOnCursorMove", true)
    };
  }

  private updateDecorationsAndContext(editor?: TextEditor): void {
    const targetEditor = editor ?? window.activeTextEditor;
    const isActive = this.tracked.length > 0;
    void commands.executeCommand(
      "setContext",
      "genericInputMethod.active",
      isActive
    );

    if (!targetEditor) {
      return;
    }

    if (
      !isActive ||
      targetEditor.document.uri.toString() !== this.trackedDocumentUri
    ) {
      targetEditor.setDecorations(this.decorationType, []);
      return;
    }

    const ranges = this.tracked.map(
      t =>
        new Range(
          targetEditor.document.positionAt(t.startOffset),
          targetEditor.document.positionAt(t.endOffset)
        )
    );
    targetEditor.setDecorations(this.decorationType, ranges);
  }

  public abortAll(): void {
    this.tracked = [];
    this.trackedDocumentUri = undefined;
    this.updateDecorationsAndContext();
  }

  public async commitAll(editor: TextEditor): Promise<boolean> {
    if (
      this.tracked.length === 0 ||
      editor.document.uri.toString() !== this.trackedDocumentUri
    ) {
      return false;
    }

    const replacements: PendingReplacement[] = [];
    for (const abbr of this.tracked) {
      const exact = abbr.getExactMatch();
      if (exact) {
        replacements.push({
          replaceStart: abbr.startOffset,
          replaceEnd: abbr.endOffset,
          item: exact,
          trailingText: ""
        });
      }
    }

    this.tracked = [];
    this.trackedDocumentUri = undefined;
    this.updateDecorationsAndContext(editor);

    if (replacements.length === 0) {
      return false;
    }

    await this.applyReplacements(editor, replacements);
    return true;
  }

  private findMatchingInputMethod(
    document: TextDocument,
    trigger: string,
    triggerOffset: number
  ): InputMethod | undefined {
    for (const im of this.getInputMethods()) {
      if (
        im.triggers.includes(trigger) &&
        im.canAutoTrigger(document, triggerOffset)
      ) {
        return im;
      }
    }
    return undefined;
  }

  private async onDidChangeTextDocument(
    event: TextDocumentChangeEvent
  ): Promise<void> {
    if (this.isRewriting) {
      return;
    }
    const editor = window.activeTextEditor;
    if (!editor || event.document !== editor.document) {
      return;
    }
    if (event.contentChanges.length === 0) {
      return;
    }

    const { enabled, tracking } = this.getOptions();
    if (!enabled) {
      if (this.tracked.length > 0) {
        this.abortAll();
      }
      return;
    }

    const docUri = event.document.uri.toString();
    if (this.trackedDocumentUri && this.trackedDocumentUri !== docUri) {
      this.abortAll();
    }

    const replacements: PendingReplacement[] = [];
    const stripRanges: Array<{ deleteStart: number; deleteEnd: number }> = [];
    const nextTracked: TrackedAbbreviation<InputMethodItem>[] = [];
    const consumedChangeIndices = new Set<number>();

    // Process changes against existing tracked abbreviations
    for (const abbr of this.tracked) {
      let alive = true;
      for (let idx = 0; idx < event.contentChanges.length; idx++) {
        const change = event.contentChanges[idx];
        const prevStart = abbr.startOffset;
        const prevEnd = abbr.endOffset;
        const touchesAbbr =
          change.rangeOffset >= prevStart && change.rangeOffset <= prevEnd;

        const action = abbr.processChange(
          {
            rangeOffset: change.rangeOffset,
            rangeLength: change.rangeLength,
            text: change.text
          },
          tracking
        );

        if (touchesAbbr) {
          consumedChangeIndices.add(idx);
        }

        if (action.kind === "abort") {
          alive = false;
          break;
        } else if (action.kind === "stripAutoClose") {
          stripRanges.push({
            deleteStart: action.deleteStart,
            deleteEnd: action.deleteEnd
          });
        } else if (action.kind === "replace") {
          alive = false;
          replacements.push({
            replaceStart: action.replaceStart,
            replaceEnd: action.replaceEnd,
            item: action.item,
            trailingText: action.trailingText
          });
          break;
        }
      }
      if (alive) {
        nextTracked.push(abbr);
      }
    }

    // Check unconsumed single-character insertions for new triggers
    for (let idx = 0; idx < event.contentChanges.length; idx++) {
      if (consumedChangeIndices.has(idx)) {
        continue;
      }
      const change = event.contentChanges[idx];
      if (change.rangeLength === 0 && change.text.length > 0) {
        const im = this.findMatchingInputMethod(
          event.document,
          change.text,
          change.rangeOffset
        );
        if (im) {
          nextTracked.push(
            new TrackedAbbreviation(
              im.name,
              change.text,
              change.rangeOffset,
              im.trie
            )
          );
        }
      }
    }

    this.tracked = nextTracked;
    this.trackedDocumentUri = nextTracked.length > 0 ? docUri : undefined;

    if (stripRanges.length > 0) {
      await this.applyStripAutoClose(editor, stripRanges);
    }

    if (replacements.length > 0) {
      await this.applyReplacements(editor, replacements);
      // Support chained triggers: e.g. `:a;>` commits `:a` -> `\alpha` and starts tracking `;`
      if (replacements.length === 1 && replacements[0].trailingText.length > 0) {
        const trailing = replacements[0].trailingText;
        const cursorOffset = editor.document.offsetAt(editor.selection.active);
        const triggerOffset = cursorOffset - trailing.length;
        if (triggerOffset >= 0) {
          const im = this.findMatchingInputMethod(
            editor.document,
            trailing,
            triggerOffset
          );
          if (im) {
            this.tracked.push(
              new TrackedAbbreviation(
                im.name,
                trailing,
                triggerOffset,
                im.trie
              )
            );
            this.trackedDocumentUri = docUri;
          }
        }
      }
    }

    this.updateDecorationsAndContext(editor);
  }

  private async onDidChangeSelection(
    event: TextEditorSelectionChangeEvent
  ): Promise<void> {
    if (this.isRewriting || this.tracked.length === 0) {
      return;
    }
    const editor = event.textEditor;
    if (editor.document.uri.toString() !== this.trackedDocumentUri) {
      return;
    }

    const { replaceOnCursorMove } = this.getOptions();
    const stillActive: TrackedAbbreviation<InputMethodItem>[] = [];
    const replacements: PendingReplacement[] = [];

    for (const abbr of this.tracked) {
      const hasSelectionInside = event.selections.some(sel => {
        const activeOffset = editor.document.offsetAt(sel.active);
        return abbr.containsOffset(activeOffset);
      });

      if (hasSelectionInside) {
        stillActive.push(abbr);
      } else if (replaceOnCursorMove) {
        const exact = abbr.getExactMatch();
        if (exact) {
          replacements.push({
            replaceStart: abbr.startOffset,
            replaceEnd: abbr.endOffset,
            item: exact,
            trailingText: ""
          });
        }
      }
    }

    this.tracked = stillActive;
    this.trackedDocumentUri =
      stillActive.length > 0 ? editor.document.uri.toString() : undefined;

    if (replacements.length > 0) {
      await this.applyReplacements(editor, replacements);
    }

    this.updateDecorationsAndContext(editor);
  }

  private async applyStripAutoClose(
    editor: TextEditor,
    stripRanges: Array<{ deleteStart: number; deleteEnd: number }>
  ): Promise<void> {
    this.isRewriting = true;
    try {
      const sorted = [...stripRanges].sort(
        (a, b) => b.deleteStart - a.deleteStart
      );
      await editor.edit(
        editBuilder => {
          for (const sr of sorted) {
            const range = new Range(
              editor.document.positionAt(sr.deleteStart),
              editor.document.positionAt(sr.deleteEnd)
            );
            editBuilder.delete(range);
          }
        },
        { undoStopBefore: false, undoStopAfter: false }
      );
    } finally {
      this.isRewriting = false;
    }
  }

  private async applyReplacements(
    editor: TextEditor,
    replacements: PendingReplacement[]
  ): Promise<void> {
    if (replacements.length === 0) {
      return;
    }

    this.isRewriting = true;
    try {
      // Single snippet with interactive tabstops -> use insertSnippet
      if (replacements.length === 1) {
        const rep = replacements[0];
        const snippet: SnippetString = rep.item.toSnippet();
        const range = new Range(
          editor.document.positionAt(rep.replaceStart),
          editor.document.positionAt(rep.replaceEnd)
        );
        if (hasSnippetTabstops(snippet.value)) {
          await editor.insertSnippet(snippet, range);
          return;
        }
      }

      // Plain text (or multi-cursor) -> atomic edit
      const sorted = [...replacements].sort(
        (a, b) => b.replaceStart - a.replaceStart
      );
      await editor.edit(
        editBuilder => {
          for (const rep of sorted) {
            const snippet = rep.item.toSnippet();
            const plain = unescapeSnippetPlainText(snippet.value);
            const range = new Range(
              editor.document.positionAt(rep.replaceStart),
              editor.document.positionAt(rep.replaceEnd)
            );
            editBuilder.replace(range, plain);
          }
        },
        { undoStopBefore: false, undoStopAfter: true }
      );
    } finally {
      this.isRewriting = false;
    }
  }
}
