# Change Log

## [0.2.0] - 2026-12-24

### Added

- `registerScopeProvider` API: extensions can provide named scopes for a language, which input methods refer to in `context.onlyIn` / `context.notIn`.

### Changed

- **Breaking**: `context.skipInCode`, `skipInMath`, `onlyInMath` and `skipInComments` are replaced with `context.onlyIn` and `context.notIn`, which take scope names (default: `"notIn": ["code", "comment"]`). LaTeX scopes are now provided by CaTeX.

### Fixed

- Typing over an auto-closed character (e.g. the closing `$` in `$:e|$`) commits the active abbreviation instead of aborting it.

## [0.1.1] - 2026-12-23

### Changed

- Extended LaTeX context scope guards (`%` comments and math detection) to `doctex` and `latex-expl3` language IDs (used by `.sty`, `.cls`, `.dtx` files).

## [0.1.0] - 2026-12-22

### Added

- Lean 4 / Agda-style abbreviation tracking engine (`AbbreviationTrie`, `TrackedAbbreviation`, `AbbreviationRewriter`) with dotted underline decoration on active abbreviations.
- Context guards (`context.skipInCode`, `context.skipInMath`, `context.onlyInMath`, `context.skipInComments`, `context.skipAfterEscape`) and per-IM `enabled` / `autoTrigger` options.
- Global settings (`generic-input-methods.enabled`, `eagerReplacement`, `consumeCommitSpace`, `replaceOnCursorMove`) and commands (`extension.input-methods.toggle`, `commit`, `abort`).
- Automatic stripping of VS Code auto-closed brackets/quotes (`()`, `[]`, `{}`, `<>`) when typing symbol abbreviations such as `;(->` (`\hookrightarrow`) or `;)(` (`\wr`).
- Pure Mocha unit test suite (`npm run test:unit`).

### Changed

- Built-in Markdown `Unicode Math` input method now defaults to `autoTrigger: false` (with `skipInCode: true`, `skipInMath: true`, `skipAfterEscape: true`) so typing `\` in Markdown does not hijack normal editing or LaTeX math.
- Replaced destructive `CompletionItemProvider` (`additionalTextEdits` / `commitCharacters`) with non-mutating, range-aware completion items.
- Modernized TypeScript, ESLint, Mocha, and removed unused legacy runtime dependencies (0 `npm audit` vulnerabilities).

## [0.0.11] - 2018-12-05

- Revives `defaults/greeks.json` dictionary from [CaTeX] extension.
  There is no default input-method using `defaults/greeks.json`, but you can use it to implement custom input methods for other extensions.

## [0.0.10] - 2018-11-28

- Automatic settings update

## [0.0.9] - 2018-11-27

- Workaround for `event-stream` vulnerability

## [0.0.8]

- Moves LaTeX-related functionalities to [CaTeX] extension.
- Custom QuickPick invoker
- Fixes Expander registration logic
- Path reference now respects absolute paths

[CaTeX]: https://marketplace.visualstudio.com/items?itemName=mr-konn.catex

## [0.0.7]

- Uses `body` field if the `description` misses.
- Introduces generic snippet expander mechanism.
- Exposes expander registration API: `registerExpander`.
- Renames `SnippetString` renderer to `Snippet`.
- Custom Exception for InputMethods.

## [0.0.6]

### Added

- Implements `extension.input-methods.invoke` command.
- Adds `invokeInputMethod` function to the API.

### Changed

- README enhancement
- Started to keep a Changelog.
