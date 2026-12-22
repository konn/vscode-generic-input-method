import * as assert from "assert";
import {
  isInLatexComment,
  isInMarkdownCode,
  isInMathScope,
  isPrecededByEscape,
  shouldAutoTrigger
} from "../../context_scope";

suite("Context Scope Detection", () => {
  test("isPrecededByEscape detects odd vs even backslashes", () => {
    assert.strictEqual(isPrecededByEscape("\\\\", 1), true);
    assert.strictEqual(isPrecededByEscape("\\;", 1), true);
    assert.strictEqual(isPrecededByEscape("\\\\;", 2), false);
    assert.strictEqual(isPrecededByEscape("abc;", 3), false);
  });

  test("isInLatexComment detects % comments while ignoring \\%", () => {
    const text = "x + y % comment ;a\n100\\% ;b\n";
    assert.strictEqual(isInLatexComment(text, text.indexOf(";a")), true);
    assert.strictEqual(isInLatexComment(text, text.indexOf(";b")), false);
  });

  test("isInMarkdownCode detects inline code and fenced code blocks", () => {
    const md = [
      "Normal \\alpha text",
      "Inline `\\beta` and after \\gamma",
      "```latex",
      "\\delta",
      "```",
      "Outside \\epsilon"
    ].join("\n");

    assert.strictEqual(isInMarkdownCode(md, md.indexOf("\\alpha")), false);
    assert.strictEqual(isInMarkdownCode(md, md.indexOf("\\beta")), true);
    assert.strictEqual(isInMarkdownCode(md, md.indexOf("\\gamma")), false);
    assert.strictEqual(isInMarkdownCode(md, md.indexOf("\\delta")), true);
    assert.strictEqual(isInMarkdownCode(md, md.indexOf("\\epsilon")), false);
  });

  test("isInMathScope handles Markdown math, escaped $, and code blocks", () => {
    const md = [
      "Price is \\$100 and \\alpha",
      "Inline math $x + \\beta$ outside \\gamma",
      "Display math $$\\delta$$ outside \\epsilon",
      "Code `$` should not toggle \\zeta"
    ].join("\n");

    assert.strictEqual(
      isInMathScope(md, md.indexOf("\\alpha"), "markdown"),
      false
    );
    assert.strictEqual(
      isInMathScope(md, md.indexOf("\\beta"), "markdown"),
      true
    );
    assert.strictEqual(
      isInMathScope(md, md.indexOf("\\gamma"), "markdown"),
      false
    );
    assert.strictEqual(
      isInMathScope(md, md.indexOf("\\delta"), "markdown"),
      true
    );
    assert.strictEqual(
      isInMathScope(md, md.indexOf("\\epsilon"), "markdown"),
      false
    );
    assert.strictEqual(
      isInMathScope(md, md.indexOf("\\zeta"), "markdown"),
      false
    );
  });

  test("isInMathScope handles LaTeX environments and comments", () => {
    const tex = [
      "Text ;a",
      "% comment with $ should not toggle",
      "Still text ;b",
      "\\begin{align}",
      "  x = ;c",
      "\\end{align}",
      "After ;d"
    ].join("\n");

    assert.strictEqual(isInMathScope(tex, tex.indexOf(";a"), "latex"), false);
    assert.strictEqual(isInMathScope(tex, tex.indexOf(";b"), "latex"), false);
    assert.strictEqual(isInMathScope(tex, tex.indexOf(";c"), "latex"), true);
    assert.strictEqual(isInMathScope(tex, tex.indexOf(";d"), "latex"), false);
  });

  test("shouldAutoTrigger combines Markdown & LaTeX guards cleanly", () => {
    const md = "Text \\a `$\\b` $\\c$ \\\\d";
    const mdGuard = {
      skipInCode: true,
      skipInMath: true,
      skipAfterEscape: true
    };
    assert.strictEqual(
      shouldAutoTrigger(md, md.indexOf("\\a"), "markdown", mdGuard),
      true
    );
    assert.strictEqual(
      shouldAutoTrigger(md, md.indexOf("\\b"), "markdown", mdGuard),
      false
    );
    assert.strictEqual(
      shouldAutoTrigger(md, md.indexOf("\\c"), "markdown", mdGuard),
      false
    );
    assert.strictEqual(
      shouldAutoTrigger(md, md.indexOf("\\\\d") + 1, "markdown", mdGuard),
      false
    );
  });
});
