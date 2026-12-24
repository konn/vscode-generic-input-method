import * as assert from "assert";
import {
  isPrecededByEscape,
  ScopeRegistry,
  shouldAutoTrigger
} from "../../context_scope";
import {
  isInMarkdownCode,
  isInMarkdownMath,
  markdownScopes
} from "../../markdown_scope";

suite("Context Scope Detection", () => {
  test("isPrecededByEscape detects odd vs even backslashes", () => {
    assert.strictEqual(isPrecededByEscape("\\\\", 1), true);
    assert.strictEqual(isPrecededByEscape("\\;", 1), true);
    assert.strictEqual(isPrecededByEscape("\\\\;", 2), false);
    assert.strictEqual(isPrecededByEscape("abc;", 3), false);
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

  test("isInMarkdownMath handles math, escaped $, and code blocks", () => {
    const md = [
      "Price is \\$100 and \\alpha",
      "Inline math $x + \\beta$ outside \\gamma",
      "Display math $$\\delta$$ outside \\epsilon",
      "Code `$` should not toggle \\zeta"
    ].join("\n");

    assert.strictEqual(
      isInMarkdownMath(md, md.indexOf("\\alpha")),
      false
    );
    assert.strictEqual(
      isInMarkdownMath(md, md.indexOf("\\beta")),
      true
    );
    assert.strictEqual(
      isInMarkdownMath(md, md.indexOf("\\gamma")),
      false
    );
    assert.strictEqual(
      isInMarkdownMath(md, md.indexOf("\\delta")),
      true
    );
    assert.strictEqual(
      isInMarkdownMath(md, md.indexOf("\\epsilon")),
      false
    );
    assert.strictEqual(
      isInMarkdownMath(md, md.indexOf("\\zeta")),
      false
    );
  });

  test("shouldAutoTrigger combines Markdown guards cleanly", () => {
    const registry = new ScopeRegistry();
    registry.register(["markdown"], markdownScopes);
    const md = "Text \\a `$\\b` $\\c$ \\\\d";
    const triggers = (offset: number) =>
      shouldAutoTrigger(md, offset, "markdown", registry, {
        notIn: ["code", "math"]
      });
    assert.strictEqual(triggers(md.indexOf("\\a")), true);
    assert.strictEqual(triggers(md.indexOf("\\b")), false);
    assert.strictEqual(triggers(md.indexOf("\\c")), false);
    assert.strictEqual(triggers(md.indexOf("\\\\d") + 1), false);
  });

  test("shouldAutoTrigger matches scopes of registered providers by name", () => {
    const registry = new ScopeRegistry();
    const disposable = registry.register(["a", "b"], (text, offset) =>
      text.slice(0, offset).split(" ").filter(Boolean)
    );
    const at = (scopes: string, guard?: object, lang = "a") =>
      shouldAutoTrigger(scopes, scopes.length, lang, registry, guard);

    assert.strictEqual(at("x y", { onlyIn: ["y", "z"] }), true);
    assert.strictEqual(at("x", { onlyIn: ["y", "z"] }), false);
    assert.strictEqual(at("x y", { onlyIn: ["y"], notIn: ["x"] }), false);
    assert.strictEqual(at("y", { onlyIn: ["y"] }, "b"), true);
    assert.strictEqual(at("y", { onlyIn: ["y"] }, "c"), false);
    assert.strictEqual(at("x"), true);
    assert.strictEqual(at("comment"), false);
    assert.strictEqual(at("comment", { notIn: [] }), true);

    disposable.dispose();
    assert.strictEqual(at("y", { onlyIn: ["y"] }), false);
  });
});
