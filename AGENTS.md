# AGENTS.md — `vscode-generic-input-method`

## Overview

`generic-input-method` (`mr-konn.generic-input-method`) is a VS Code extension providing a general-purpose, Lean 4 / Agda-style abbreviation input method and QuickPick completer. It is also the base extension used by [CaTeX](../catex) (`mr-konn.catex`) via its exported extension API (`GenericInputMethodAPI`).

## Architecture

- `src/extension.ts`: Extension entry point (`activate` / `deactivate`), configuration loading and hot-reloading, command registration (`extension.input-methods.invoke`, `extension.input-methods.toggle`, `extension.input-methods.abort`, `extension.input-methods.commit`), and `GenericInputMethodAPI` export.
- `src/input_method.ts`: `InputMethod` class, dictionary loading, expanders (`SimpleExpander`, `RawStringExpander`, custom registered expanders), QuickPick invocation, and `CompletionItemProvider` (range-aware, non-destructive).
- `src/abbreviation_tracker.ts`: Pure, VS Code-independent state machine for Lean 4 / Agda-style abbreviation tracking (`AbbreviationTrie`, `TrackedAbbreviation`, prefix matching, exact/unique match logic, edit tracking). Designed to be thoroughly unit-tested without launching Electron.
- `src/abbreviation_rewriter.ts`: VS Code editor integration for `TrackedAbbreviation` — listens to `onDidChangeTextDocument` and `onDidChangeTextEditorSelection`, renders underline decorations on active abbreviations, handles commit (`Tab`, non-matching continuation, cursor move) and abort (`Escape`, backspace past trigger), and supports both plain text and `SnippetString` replacements.
- `src/context_scope.ts`: Language-independent context guards: `ScopeRegistry` (scope providers by language id) and `shouldAutoTrigger` (`onlyIn` / `notIn` / `skipAfterEscape`). Scope names are opaque here; knowledge of a language's syntax belongs in a scope provider.
- `src/markdown_scope.ts`: Built-in scope provider for Markdown (`code`: fenced code blocks and inline code, `math`: math spans). Scopes of other languages are registered by downstream extensions via `registerScopeProvider` (LaTeX: `catex`).
- `src/api.ts`: Public `GenericInputMethodAPI` interface consumed by downstream extensions like `catex`.
- `src/exception.ts`: `InputMethodException` error class.
- `defaults/`: Built-in dictionaries (`math.json`, `greeks.json`).

## Commands

```bash
npm run compile        # TypeScript compilation (tsc -p ./)
npm run watch          # Watch mode compilation
npm run lint           # ESLint check on src/**/*.ts
npm run test:unit      # Fast Mocha unit tests (no VS Code Electron host required)
npm test               # Full VS Code extension integration tests
npm audit              # Check for dependency vulnerabilities
```

## Conventions & Guidelines

- **TypeScript strict mode** is enabled (`strict: true`, `noUnusedLocals: true`). Avoid `any` where practical.
- **No runtime npm dependencies** unless genuinely required by `src/`. Keep `package.json` `dependencies` empty or minimal so the `.vsix` stays small and free of transitive vulnerabilities.
- **Never mutate shared `CompletionItem` objects** inside `provideCompletionItems`. Always return fresh items with explicit `range` covering the trigger + typed prefix, and never abuse `additionalTextEdits` + `commitCharacters` for abbreviation replacement.
- **Keep pure logic separate from `vscode` imports**: Put core matching, tracking, and context-detection logic in pure TypeScript modules (`abbreviation_tracker.ts`, `context_scope.ts`, `markdown_scope.ts`) so `npm run test:unit` can verify edge cases rapidly.
- **API compatibility with `catex`**: Changes to `src/api.ts` or exported types in `src/input_method.ts` must be kept in sync with `../catex/src/generic-input-method/`.
- **Default Markdown behavior**: Never auto-trigger `\` Unicode math replacement in Markdown by default (`autoTrigger: false` by default for the built-in Markdown Unicode Math IM), and always respect code/math/escape context guards.
