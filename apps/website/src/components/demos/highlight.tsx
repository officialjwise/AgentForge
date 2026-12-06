import type { ReactNode } from "react";

/**
 * Minimal build-time syntax highlighter for the fixed TypeScript snippets used in concept
 * previews. It only needs to handle our own fixtures, not arbitrary code.
 */
const KEYWORDS = new Set([
  "import",
  "from",
  "export",
  "async",
  "await",
  "function",
  "return",
  "const",
  "let",
  "if",
  "throw",
  "new",
  "interface",
  "type",
  "describe",
  "it",
  "expect",
]);

const TOKEN =
  /(\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d+(?:_\d+)*\b)|([A-Za-z_$][\w$]*)|(\s+)|(.)/g;

export function highlightLine(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  let match: RegExpExecArray | null;
  let i = 0;
  TOKEN.lastIndex = 0;
  while ((match = TOKEN.exec(line)) !== null) {
    const [text, comment, str, num, ident] = match;
    const key = i++;
    if (comment)
      out.push(
        <span key={key} className="text-[var(--af-syntax-comment)] italic">
          {text}
        </span>,
      );
    else if (str)
      out.push(
        <span key={key} className="text-[var(--af-syntax-string)]">
          {text}
        </span>,
      );
    else if (num)
      out.push(
        <span key={key} className="text-[var(--af-syntax-number)]">
          {text}
        </span>,
      );
    else if (ident) {
      const next = line.slice(TOKEN.lastIndex).trimStart();
      if (KEYWORDS.has(ident))
        out.push(
          <span key={key} className="text-[var(--af-syntax-keyword)]">
            {text}
          </span>,
        );
      else if (next.startsWith("("))
        out.push(
          <span key={key} className="text-[var(--af-syntax-function)]">
            {text}
          </span>,
        );
      else if (/^[A-Z]/.test(ident))
        out.push(
          <span key={key} className="text-[var(--af-syntax-type)]">
            {text}
          </span>,
        );
      else out.push(text);
    } else out.push(text);
  }
  return out;
}
