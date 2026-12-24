/**
 * Names the scopes enclosing `offset` in `text`, e.g. `math` or `comment`.
 * Scope names carry no meaning here; they only have to match the ones used in
 * {@link ContextGuardConfig}.
 */
export type ScopeProvider = (text: string, offset: number) => Iterable<string>;

export interface ContextGuardConfig {
  /** Only auto-trigger inside at least one of these scopes. Default: anywhere */
  onlyIn?: string[];
  /** Never auto-trigger inside any of these scopes. Default: {@link DEFAULT_NOT_IN} */
  notIn?: string[];
  /** Skip auto-triggering when trigger is immediately preceded by an odd number of backslashes. Default: true */
  skipAfterEscape?: boolean;
}

export const DEFAULT_NOT_IN: readonly string[] = ["code", "comment"];

/** Scope providers by language id. */
export class ScopeRegistry {
  private readonly providers = new Map<string, Set<ScopeProvider>>();

  public register(
    languages: readonly string[],
    provider: ScopeProvider
  ): { dispose(): void } {
    for (const lang of languages) {
      const existing = this.providers.get(lang) ?? new Set();
      this.providers.set(lang, existing.add(provider));
    }
    return {
      dispose: () =>
        languages.forEach(lang => this.providers.get(lang)?.delete(provider))
    };
  }

  public scopesAt(
    text: string,
    offset: number,
    languageId: string
  ): Set<string> {
    const scopes = new Set<string>();
    for (const provider of this.providers.get(languageId) ?? []) {
      for (const scope of provider(text, offset)) {
        scopes.add(scope);
      }
    }
    return scopes;
  }
}

/**
 * Returns true if the position `offset` is immediately preceded by an odd number
 * of backslashes (meaning the character at `offset` is escaped, e.g. `\\` or `\;`).
 */
export function isPrecededByEscape(text: string, offset: number): boolean {
  let backslashes = 0;
  let i = offset - 1;
  while (i >= 0 && text[i] === "\\") {
    backslashes += 1;
    i -= 1;
  }
  return backslashes % 2 === 1;
}

/**
 * Evaluates whether auto-triggering should activate for a trigger character
 * located at `triggerOffset` in `text`.
 */
export function shouldAutoTrigger(
  text: string,
  triggerOffset: number,
  languageId: string,
  registry: ScopeRegistry,
  guard: ContextGuardConfig = {}
): boolean {
  const { onlyIn, notIn = DEFAULT_NOT_IN, skipAfterEscape = true } = guard;
  if (skipAfterEscape && isPrecededByEscape(text, triggerOffset)) {
    return false;
  }
  const scopes = registry.scopesAt(text, triggerOffset, languageId);
  return (
    !notIn.some(s => scopes.has(s)) &&
    (onlyIn === undefined || onlyIn.some(s => scopes.has(s)))
  );
}
