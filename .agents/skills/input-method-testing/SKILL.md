---
name: input-method-testing
description: Guidelines for testing and verifying abbreviation tracking, symbol replacement, and Markdown/LaTeX context scoping in vscode-generic-input-method.
---

# Testing `vscode-generic-input-method`

## When to Use

Use this skill whenever modifying:
- `src/abbreviation_tracker.ts`
- `src/abbreviation_rewriter.ts`
- `src/context_scope.ts`
- `src/input_method.ts`
- `defaults/math.json` or `defaults/greeks.json`

## Verification Checklist

1. **Pure unit tests (`npm run test:unit`)**:
   - Verify symbol-heavy abbreviations (`-+`, `->`, `|->`, `<-`, `<=`, `>=`, `!=`, `~`, `E/`, `!`, `*`) match and commit cleanly without dropping `-` or corrupting adjacent text.
   - Verify non-matching continuations (e.g., typing `\$`, `\ `, `\-` when not matching, or `\alpha+` where `\alpha` is an exact match followed by `+`) either abort cleanly (leaving literal text untouched) or commit the exact prefix while preserving the newly typed character.
   - Verify `Tab` commits and consumes the tab; `Escape` aborts and preserves raw text; backspace past the trigger aborts cleanly.
   - Verify context scoping:
     - Markdown: skips fenced code blocks (`` ``` ``), inline code (`` `...` ``), and LaTeX math (`$...$`, `$$...$$`).
     - LaTeX: skips comments (`% ...`) and escaped triggers (`\;`, `\:`, `\@`, `\\`).
     - Default Markdown `Unicode Math` IM has `autoTrigger: false` so typing `\` in Markdown does not hijack normal editing.
2. **Type-check & Lint**:
   - Run `npm run compile && npm run lint`.
3. **Downstream sync**:
   - If public types in `src/api.ts` or `src/input_method.ts` changed, update `../catex/src/generic-input-method/` and verify `catex` compiles and passes its tests too.
