import { isPrecededByEscape, ScopeProvider } from "./context_scope";

/**
 * Returns true if `offset` lies inside a Markdown fenced code block (``` or ~~~)
 * or inline code span (`...`).
 */
export function isInMarkdownCode(text: string, offset: number): boolean {
  const limit = Math.min(offset, text.length);
  let i = 0;
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let inlineBacktickLen = 0;

  while (i < limit) {
    const atLineStart = i === 0 || text[i - 1] === "\n";

    if (atLineStart && inlineBacktickLen === 0) {
      // Allow up to 3 leading spaces before a code fence
      let j = i;
      let spaces = 0;
      while (j < limit && text[j] === " " && spaces < 3) {
        j++;
        spaces++;
      }
      if (j < limit && (text[j] === "`" || text[j] === "~")) {
        const ch = text[j];
        let run = 0;
        while (j + run < text.length && text[j + run] === ch) {
          run++;
        }
        if (run >= 3) {
          const lineEnd = text.indexOf("\n", j + run);
          const endOfLine = lineEnd === -1 ? text.length : lineEnd;
          if (!inFence) {
            // Opening fence: backtick info string cannot contain backticks
            const info = text.slice(j + run, endOfLine);
            if (ch === "~" || !info.includes("`")) {
              inFence = true;
              fenceChar = ch;
              fenceLen = run;
              if (endOfLine >= limit) {
                return true;
              }
              i = endOfLine + 1;
              continue;
            }
          } else if (ch === fenceChar && run >= fenceLen) {
            const rest = text.slice(j + run, endOfLine);
            if (/^\s*$/.test(rest)) {
              if (endOfLine >= limit) {
                return true;
              }
              inFence = false;
              fenceChar = "";
              fenceLen = 0;
              i = endOfLine + 1;
              continue;
            }
          }
        }
      }
    }

    if (inFence) {
      const nextNl = text.indexOf("\n", i);
      if (nextNl === -1 || nextNl >= limit) {
        return true;
      }
      i = nextNl + 1;
      continue;
    }

    // Blank line resets unclosed inline code span
    if (
      inlineBacktickLen > 0 &&
      text[i] === "\n" &&
      i + 1 < limit &&
      text[i + 1] === "\n"
    ) {
      inlineBacktickLen = 0;
      i += 2;
      continue;
    }

    if (text[i] === "`" && (inlineBacktickLen > 0 || !isPrecededByEscape(text, i))) {
      let run = 0;
      while (i + run < limit && text[i + run] === "`") {
        run++;
      }
      if (inlineBacktickLen === 0) {
        inlineBacktickLen = run;
      } else if (run === inlineBacktickLen) {
        inlineBacktickLen = 0;
      }
      i += run;
      continue;
    }

    i++;
  }

  return inFence || inlineBacktickLen > 0;
}

/**
 * Returns true if `offset` lies inside a math span (`$...$`, `$$...$$`, `\(...\)`,
 * or `\[...\]`) of a Markdown document.
 */
export function isInMarkdownMath(text: string, offset: number): boolean {
  const limit = Math.min(offset, text.length);
  let i = 0;
  let inSingleDollar = false;
  let inDoubleDollar = false;
  let inParenMath = false;
  let inBracketMath = false;

  // Code tracking so `$` inside code blocks doesn't toggle math state
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let inlineBacktickLen = 0;

  while (i < limit) {
    const atLineStart = i === 0 || text[i - 1] === "\n";
    if (atLineStart && inlineBacktickLen === 0) {
      let j = i;
      let spaces = 0;
      while (j < limit && text[j] === " " && spaces < 3) {
        j++;
        spaces++;
      }
      if (j < limit && (text[j] === "`" || text[j] === "~")) {
        const ch = text[j];
        let run = 0;
        while (j + run < text.length && text[j + run] === ch) {
          run++;
        }
        if (run >= 3) {
          const lineEnd = text.indexOf("\n", j + run);
          const endOfLine = lineEnd === -1 ? text.length : lineEnd;
          if (!inFence) {
            inFence = true;
            fenceChar = ch;
            fenceLen = run;
            i = endOfLine + 1;
            continue;
          } else if (
            ch === fenceChar &&
            run >= fenceLen &&
            /^\s*$/.test(text.slice(j + run, endOfLine))
          ) {
            inFence = false;
            fenceChar = "";
            fenceLen = 0;
            i = endOfLine + 1;
            continue;
          }
        }
      }
    }
    if (inFence) {
      const nextNl = text.indexOf("\n", i);
      if (nextNl === -1 || nextNl >= limit) {
        return false;
      }
      i = nextNl + 1;
      continue;
    }
    if (text[i] === "`" && (inlineBacktickLen > 0 || !isPrecededByEscape(text, i))) {
      let run = 0;
      while (i + run < limit && text[i + run] === "`") {
        run++;
      }
      if (inlineBacktickLen === 0) {
        inlineBacktickLen = run;
      } else if (run === inlineBacktickLen) {
        inlineBacktickLen = 0;
      }
      i += run;
      continue;
    }
    if (inlineBacktickLen > 0) {
      i++;
      continue;
    }

    if (text[i] === "\\" && !isPrecededByEscape(text, i)) {
      const next = text[i + 1];
      if (next === "(" && i + 2 <= limit) {
        inParenMath = true;
        i += 2;
        continue;
      }
      if (next === ")" && i + 2 <= limit) {
        inParenMath = false;
        i += 2;
        continue;
      }
      if (next === "[" && i + 2 <= limit) {
        inBracketMath = true;
        i += 2;
        continue;
      }
      if (next === "]" && i + 2 <= limit) {
        inBracketMath = false;
        i += 2;
        continue;
      }
      // Skip escaped character (e.g. \$)
      i += 2;
      continue;
    }

    if (text[i] === "$") {
      if (i + 1 < limit && text[i + 1] === "$") {
        inDoubleDollar = !inDoubleDollar;
        i += 2;
        continue;
      } else if (!inDoubleDollar) {
        inSingleDollar = !inSingleDollar;
        i += 1;
        continue;
      }
    }

    i++;
  }

  return inSingleDollar || inDoubleDollar || inParenMath || inBracketMath;
}

export const markdownScopes: ScopeProvider = (text, offset) => {
  const scopes: string[] = [];
  if (isInMarkdownCode(text, offset)) {
    scopes.push("code");
  }
  if (isInMarkdownMath(text, offset)) {
    scopes.push("math");
  }
  return scopes;
};
