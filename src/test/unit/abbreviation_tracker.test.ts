import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import {
  AbbreviationTrie,
  TrackedAbbreviation,
  TrackingOptions
} from "../../abbreviation_tracker";

const DEFAULT_OPTS: TrackingOptions = {
  eagerReplacement: true,
  consumeCommitSpace: false
};

suite("AbbreviationTrie & TrackedAbbreviation", () => {
  const trie = new AbbreviationTrie<string>([
    { label: "a", item: "\\alpha" },
    { label: "e", item: "\\epsilon" },
    { label: "e-", item: "\\varepsilon" },
    { label: "-+", item: "\\mp" },
    { label: "->", item: "\\to" },
    { label: "|->", item: "\\mapsto" },
    { label: "(", item: "\\subset" },
    { label: "(->", item: "\\hookrightarrow" },
    { label: ")", item: "\\supset" },
    { label: ")(", item: "\\wr" },
    { label: "[", item: "\\sqsubset" },
    { label: "[-", item: "\\sqsubseteq" },
    { label: "[]", item: "\\Box" },
    { label: "{", item: "\\in" },
    { label: "alpha", item: "α" },
    { label: "E/", item: "∄" }
  ]);

  test("handles symbol-heavy abbreviations without dropping minus", () => {
    // User types ";-+" starting at offset 5
    const abbr = new TrackedAbbreviation("img", ";", 5, trie);

    // Type "-" at offset 6
    const a1 = abbr.processChange(
      { rangeOffset: 6, rangeLength: 0, text: "-" },
      DEFAULT_OPTS
    );
    assert.strictEqual(a1.kind, "continue");
    assert.strictEqual(abbr.text, "-");
    assert.strictEqual(abbr.endOffset, 7);

    // Type "+" at offset 7 -> unique exact match "-+"
    const a2 = abbr.processChange(
      { rangeOffset: 7, rangeLength: 0, text: "+" },
      DEFAULT_OPTS
    );
    assert.strictEqual(a2.kind, "replace");
    if (a2.kind === "replace") {
      assert.strictEqual(a2.replaceStart, 5);
      assert.strictEqual(a2.replaceEnd, 8);
      assert.strictEqual(a2.item, "\\mp");
      assert.strictEqual(a2.trailingText, "");
    }
  });

  test("does not eagerly replace ambiguous prefix (e vs e-)", () => {
    const abbr = new TrackedAbbreviation("greek", ":", 0, trie);

    // Type "e": exact match for \epsilon, but "e-" also exists
    const a1 = abbr.processChange(
      { rangeOffset: 1, rangeLength: 0, text: "e" },
      DEFAULT_OPTS
    );
    assert.strictEqual(a1.kind, "continue");
    assert.strictEqual(abbr.getExactMatch(), "\\epsilon");

    // Type "-": now unique exact match "e-" -> \varepsilon
    const a2 = abbr.processChange(
      { rangeOffset: 2, rangeLength: 0, text: "-" },
      DEFAULT_OPTS
    );
    assert.strictEqual(a2.kind, "replace");
    if (a2.kind === "replace") {
      assert.strictEqual(a2.replaceStart, 0);
      assert.strictEqual(a2.replaceEnd, 3);
      assert.strictEqual(a2.item, "\\varepsilon");
    }
  });

  test("commits exact match and preserves trailing char (e.g. $, +, -, space)", () => {
    const abbr = new TrackedAbbreviation("greek", ":", 0, trie);
    abbr.processChange(
      { rangeOffset: 1, rangeLength: 0, text: "e" },
      DEFAULT_OPTS
    );

    // User types "$" after ":e" -> replace [0, 2) with \epsilon, keep "$"
    const a2 = abbr.processChange(
      { rangeOffset: 2, rangeLength: 0, text: "$" },
      DEFAULT_OPTS
    );
    assert.strictEqual(a2.kind, "replace");
    if (a2.kind === "replace") {
      assert.strictEqual(a2.replaceStart, 0);
      assert.strictEqual(a2.replaceEnd, 2);
      assert.strictEqual(a2.item, "\\epsilon");
      assert.strictEqual(a2.trailingText, "$");
    }
  });

  test("commits exact match when typing over an auto-closed character", () => {
    // `$:e|$` with `$` typed over the closing `$`
    const abbr = new TrackedAbbreviation("greek", ":", 1, trie);
    abbr.processChange(
      { rangeOffset: 2, rangeLength: 0, text: "e" },
      DEFAULT_OPTS
    );
    assert.deepStrictEqual(
      abbr.processChange(
        { rangeOffset: 3, rangeLength: 1, text: "$" },
        DEFAULT_OPTS
      ),
      {
        kind: "replace",
        replaceStart: 1,
        replaceEnd: 3,
        item: "\\epsilon",
        trailingText: "$"
      }
    );
  });

  test("respects consumeCommitSpace option", () => {
    const abbr = new TrackedAbbreviation("greek", ":", 0, trie);
    abbr.processChange(
      { rangeOffset: 1, rangeLength: 0, text: "e" },
      { eagerReplacement: false, consumeCommitSpace: true }
    );

    const a2 = abbr.processChange(
      { rangeOffset: 2, rangeLength: 0, text: " " },
      { eagerReplacement: false, consumeCommitSpace: true }
    );
    assert.strictEqual(a2.kind, "replace");
    if (a2.kind === "replace") {
      assert.strictEqual(a2.replaceStart, 0);
      assert.strictEqual(a2.replaceEnd, 3); // includes the space
      assert.strictEqual(a2.trailingText, "");
    }
  });

  test("aborts cleanly on non-matching input like \\$ without modifying text", () => {
    const abbr = new TrackedAbbreviation("math", "\\", 10, trie);

    // User types "$" right after "\" -> not a prefix and "" has no exact match
    const a1 = abbr.processChange(
      { rangeOffset: 11, rangeLength: 0, text: "$" },
      DEFAULT_OPTS
    );
    assert.strictEqual(a1.kind, "abort");
  });

  test("handles backspace inside abbreviation and past trigger", () => {
    const abbr = new TrackedAbbreviation("img", ";", 4, trie);
    abbr.processChange(
      { rangeOffset: 5, rangeLength: 0, text: "-" },
      DEFAULT_OPTS
    );
    assert.strictEqual(abbr.text, "-");

    // Backspace "-" -> back to empty prefix, still tracking
    const aBack = abbr.processChange(
      { rangeOffset: 5, rangeLength: 1, text: "" },
      DEFAULT_OPTS
    );
    assert.strictEqual(aBack.kind, "continue");
    assert.strictEqual(abbr.text, "");

    // Backspace ";" -> deletes trigger -> abort
    const aDelTrigger = abbr.processChange(
      { rangeOffset: 4, rangeLength: 1, text: "" },
      DEFAULT_OPTS
    );
    assert.strictEqual(aDelTrigger.kind, "abort");
  });

  test("shifts offsets when edits happen before startOffset", () => {
    const abbr = new TrackedAbbreviation("img", ";", 10, trie);
    const a1 = abbr.processChange(
      { rangeOffset: 2, rangeLength: 0, text: "hello" },
      DEFAULT_OPTS
    );
    assert.strictEqual(a1.kind, "continue");
    assert.strictEqual(abbr.startOffset, 15);
  });

  test("strips auto-closed brackets for ;(-> (\\hookrightarrow)", () => {
    const abbr = new TrackedAbbreviation("img", ";", 0, trie);

    // User types "(" and VS Code auto-closes to "()"
    const a1 = abbr.processChange(
      { rangeOffset: 1, rangeLength: 0, text: "()" },
      DEFAULT_OPTS
    );
    assert.strictEqual(a1.kind, "stripAutoClose");
    if (a1.kind === "stripAutoClose") {
      assert.strictEqual(a1.deleteStart, 2);
      assert.strictEqual(a1.deleteEnd, 3);
    }
    assert.strictEqual(abbr.text, "(");

    // User types "-" then ">" -> unique match "(->" -> \hookrightarrow
    const a2 = abbr.processChange(
      { rangeOffset: 2, rangeLength: 0, text: "-" },
      DEFAULT_OPTS
    );
    assert.strictEqual(a2.kind, "continue");
    const a3 = abbr.processChange(
      { rangeOffset: 3, rangeLength: 0, text: ">" },
      DEFAULT_OPTS
    );
    assert.strictEqual(a3.kind, "replace");
    if (a3.kind === "replace") {
      assert.strictEqual(a3.replaceStart, 0);
      assert.strictEqual(a3.replaceEnd, 4);
      assert.strictEqual(a3.item, "\\hookrightarrow");
    }
  });

  test("handles ;)( (\\wr) when ( is auto-closed to ()", () => {
    const abbr = new TrackedAbbreviation("img", ";", 0, trie);

    // Type ")" -> exact match \supset, but ")(" exists so keep tracking
    const a1 = abbr.processChange(
      { rangeOffset: 1, rangeLength: 0, text: ")" },
      DEFAULT_OPTS
    );
    assert.strictEqual(a1.kind, "continue");

    // Type "(" -> VS Code auto-closes to "()" -> unique match ")(" -> \wr
    // Replacement covers ";)" + "()" = [0, 4) so no trailing ")" is left
    const a2 = abbr.processChange(
      { rangeOffset: 2, rangeLength: 0, text: "()" },
      DEFAULT_OPTS
    );
    assert.strictEqual(a2.kind, "replace");
    if (a2.kind === "replace") {
      assert.strictEqual(a2.replaceStart, 0);
      assert.strictEqual(a2.replaceEnd, 4);
      assert.strictEqual(a2.item, "\\wr");
    }
  });

  test("handles ;[- (\\sqsubseteq) and ;{ (\\in) when brackets auto-close", () => {
    const abbr1 = new TrackedAbbreviation("img", ";", 0, trie);
    // Type "[" -> auto-closed to "[]" -> strip "]" so we don't prematurely get \Box
    const s1 = abbr1.processChange(
      { rangeOffset: 1, rangeLength: 0, text: "[]" },
      DEFAULT_OPTS
    );
    assert.strictEqual(s1.kind, "stripAutoClose");
    assert.strictEqual(abbr1.text, "[");
    // Type "-" -> \sqsubseteq
    const s2 = abbr1.processChange(
      { rangeOffset: 2, rangeLength: 0, text: "-" },
      DEFAULT_OPTS
    );
    assert.strictEqual(s2.kind, "replace");
    if (s2.kind === "replace") {
      assert.strictEqual(s2.item, "\\sqsubseteq");
    }

    // Type "{" -> auto-closed to "{}" -> unique match "{" -> \in covering "{}"
    const abbr2 = new TrackedAbbreviation("img", ";", 0, trie);
    const s3 = abbr2.processChange(
      { rangeOffset: 1, rangeLength: 0, text: "{}" },
      DEFAULT_OPTS
    );
    assert.strictEqual(s3.kind, "replace");
    if (s3.kind === "replace") {
      assert.strictEqual(s3.replaceStart, 0);
      assert.strictEqual(s3.replaceEnd, 3);
      assert.strictEqual(s3.item, "\\in");
    }
  });

  test("built-in math.json and greeks.json dictionaries load cleanly", () => {
    const root = path.resolve(__dirname, "../../../defaults");
    for (const file of ["math.json", "greeks.json"]) {
      const data = JSON.parse(
        fs.readFileSync(path.join(root, file), "utf8")
      ) as Array<{ label: string; body: string }>;
      assert.ok(Array.isArray(data) && data.length > 0, `${file} non-empty`);
      const t = new AbbreviationTrie(
        data.map(d => ({ label: d.label, item: d.body }))
      );
      assert.ok(t.hasPrefix(data[0].label));
    }
  });
});
