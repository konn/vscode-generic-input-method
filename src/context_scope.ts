export interface ContextGuardConfig {
  /** Skip auto-triggering inside Markdown fenced code blocks and inline code spans. Default: true */
  skipInCode?: boolean;
  /** Skip auto-triggering inside math spans ($...$, $$...$$, \(...\), \[...\]). Default: false */
  skipInMath?: boolean;
  /** Only auto-trigger inside math spans / math environments. Default: false */
  onlyInMath?: boolean;
  /** Skip auto-triggering inside LaTeX comments (% ...). Default: true */
  skipInComments?: boolean;
  /** Skip auto-triggering when trigger is immediately preceded by an odd number of backslashes. Default: true */
  skipAfterEscape?: boolean;
}

const LATEX_MATH_ENVIRONMENTS = new Set([
  "math",
  "displaymath",
  "equation",
  "equation*",
  "align",
  "align*",
  "alignat",
  "alignat*",
  "gather",
  "gather*",
  "multline",
  "multline*",
  "flalign",
  "flalign*",
  "eqnarray",
  "eqnarray*",
  "split",
  "cases",
  "matrix",
  "pmatrix",
  "bmatrix",
  "vmatrix",
  "Bmatrix",
  "Vmatrix"
]);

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
 * Returns true if `offset` lies inside a LaTeX `%` line comment.
 */
export function isInLatexComment(text: string, offset: number): boolean {
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  for (let i = lineStart; i < offset; i++) {
    if (text[i] === "%" && !isPrecededByEscape(text, i)) {
      return true;
    }
  }
  return false;
}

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
 * `\[...\]`, or standard LaTeX math environments).
 */
export function isInMathScope(
  text: string,
  offset: number,
  languageId: string
): boolean {
  const isLatex =
    languageId === "latex" ||
    languageId === "tex" ||
    languageId === "plaintex" ||
    languageId === "doctex" ||
    languageId === "latex-expl3";
  const isMarkdown = languageId === "markdown";

  const limit = Math.min(offset, text.length);
  let i = 0;
  let inSingleDollar = false;
  let inDoubleDollar = false;
  let inParenMath = false;
  let inBracketMath = false;
  let mathEnvDepth = 0;

  // Markdown code tracking so `$` inside code blocks doesn't toggle math state
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let inlineBacktickLen = 0;

  while (i < limit) {
    if (isLatex && text[i] === "%" && !isPrecededByEscape(text, i)) {
      const nextNl = text.indexOf("\n", i);
      if (nextNl === -1 || nextNl >= limit) {
        break;
      }
      i = nextNl + 1;
      continue;
    }

    if (isMarkdown) {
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
      if (text.startsWith("\\begin{", i)) {
        const close = text.indexOf("}", i + 7);
        if (close !== -1 && close < limit) {
          const envName = text.slice(i + 7, close);
          if (LATEX_MATH_ENVIRONMENTS.has(envName)) {
            mathEnvDepth++;
          }
          i = close + 1;
          continue;
        }
      }
      if (text.startsWith("\\end{", i)) {
        const close = text.indexOf("}", i + 5);
        if (close !== -1 && close < limit) {
          const envName = text.slice(i + 5, close);
          if (LATEX_MATH_ENVIRONMENTS.has(envName) && mathEnvDepth > 0) {
            mathEnvDepth--;
          }
          i = close + 1;
          continue;
        }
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

  return (
    inSingleDollar ||
    inDoubleDollar ||
    inParenMath ||
    inBracketMath ||
    mathEnvDepth > 0
  );
}

/**
 * Evaluates whether auto-triggering should activate for a trigger character
 * located at `triggerOffset` in `text`.
 */
export function shouldAutoTrigger(
  text: string,
  triggerOffset: number,
  languageId: string,
  guard?: ContextGuardConfig
): boolean {
  const skipAfterEscape = guard?.skipAfterEscape ?? true;
  if (skipAfterEscape && isPrecededByEscape(text, triggerOffset)) {
    return false;
  }

  const isMarkdown = languageId === "markdown";
  const isLatex =
    languageId === "latex" ||
    languageId === "tex" ||
    languageId === "plaintex" ||
    languageId === "doctex" ||
    languageId === "latex-expl3";

  if (isMarkdown) {
    const skipInCode = guard?.skipInCode ?? true;
    if (skipInCode && isInMarkdownCode(text, triggerOffset)) {
      return false;
    }
  }

  if (isLatex) {
    const skipInComments = guard?.skipInComments ?? true;
    if (skipInComments && isInLatexComment(text, triggerOffset)) {
      return false;
    }
  }

  if (guard?.skipInMath && isInMathScope(text, triggerOffset, languageId)) {
    return false;
  }

  if (guard?.onlyInMath && !isInMathScope(text, triggerOffset, languageId)) {
    return false;
  }

  return true;
}
