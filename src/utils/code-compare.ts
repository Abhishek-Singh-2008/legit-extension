// ─── Solution Comparison ──────────────────────────────────────────────────────
// Decides how a newly accepted solution relates to one already in the repo:
//
//   identical      — same text (ignoring line endings / outer whitespace)
//   cosmetic       — only comments, whitespace or formatting changed
//   same-approach  — same algorithm, implementation tweaked (renamed variables,
//                    reordered statements, small improvements)
//   different      — a genuinely different approach
//
// Works on a token stream with comments removed, so it needs no parser per
// language. "same-approach" is a structural-similarity heuristic: identifiers
// are anonymised (so renames do not matter) and token 4-grams are compared as
// multisets (so reordering independent statements barely matters).

export type ChangeKind = "identical" | "cosmetic" | "same-approach" | "different";

/** Similarity at or above which two solutions count as the same approach. */
export const SAME_APPROACH_THRESHOLD = 0.6;

interface LangSyntax {
  line: string[]; // line comment starters
  block: Array<[string, string]>; // block comment delimiters
  /** Python-style: indentation is part of the program structure */
  indentSensitive?: boolean;
  /** Python-style docstrings ('''…''' / """…""") count as comments */
  docstrings?: boolean;
}

const C_LIKE: LangSyntax = { line: ["//"], block: [["/*", "*/"]] };

function syntaxFor(language: string): LangSyntax {
  const l = language.toLowerCase().replace(/[\s_-]+/g, "");
  if (l.startsWith("python") || l === "pandas" || l === "py") {
    return { line: ["#"], block: [], indentSensitive: true, docstrings: true };
  }
  if (["ruby", "rb", "bash", "shell", "sh", "r", "elixir", "ex", "julia", "nim"].includes(l)) {
    return { line: ["#"], block: [] };
  }
  if (l === "php") return { line: ["//", "#"], block: [["/*", "*/"]] };
  if (l.includes("sql") || l === "oracle") return { line: ["--"], block: [["/*", "*/"]] };
  if (l === "haskell") return { line: ["--"], block: [["{-", "-}"]] };
  if (l === "lua") return { line: ["--"], block: [["--[[", "]]"]] };
  if (l === "erlang" || l === "erl") return { line: ["%"], block: [] };
  if (l === "racket" || l === "rkt" || l === "clojure") return { line: [";"], block: [["#|", "|#"]] };
  if (l === "ocaml") return { line: [], block: [["(*", "*)"]] };
  return C_LIKE; // c, c++, java, js, ts, c#, go, rust, kotlin, swift, scala, dart…
}

type TokType = "id" | "num" | "str" | "op" | "indent";
interface Token {
  t: TokType;
  v: string;
}

const MULTI_OPS = [
  ">>>=", "<<=", ">>=", "**=", "//=", "...", "->", "=>", "::", "==", "!=", "<=", ">=",
  "&&", "||", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<", ">>", "**",
];

/** Tokenise source code, dropping comments and (non-structural) whitespace. */
export function tokenize(code: string, language: string): Token[] {
  const syn = syntaxFor(language);
  const src = code.replace(/\r\n?/g, "\n");
  const tokens: Token[] = [];
  const indentStack: number[] = [0];
  let i = 0;
  let atLineStart = true;
  let parenDepth = 0;

  const startsWith = (s: string) => src.startsWith(s, i);

  while (i < src.length) {
    // Indentation handling for indentation-sensitive languages
    if (atLineStart) {
      let j = i;
      let width = 0;
      while (j < src.length && (src[j] === " " || src[j] === "\t")) {
        width += src[j] === "\t" ? 4 : 1;
        j++;
      }
      const restOfLine = src.slice(j, src.indexOf("\n", j) === -1 ? src.length : src.indexOf("\n", j));
      const blank =
        restOfLine.trim() === "" || syn.line.some((c) => restOfLine.trimStart().startsWith(c));
      i = j;
      atLineStart = false;
      if (syn.indentSensitive && !blank && parenDepth === 0) {
        if (width > indentStack[indentStack.length - 1]) {
          indentStack.push(width);
          tokens.push({ t: "indent", v: "INDENT" });
        } else {
          while (indentStack.length > 1 && width < indentStack[indentStack.length - 1]) {
            indentStack.pop();
            tokens.push({ t: "indent", v: "DEDENT" });
          }
        }
        if (tokens.length > 0 && tokens[tokens.length - 1].v !== "INDENT") {
          tokens.push({ t: "indent", v: "NL" });
        }
      }
      continue;
    }

    const ch = src[i];

    if (ch === "\n") {
      atLineStart = true;
      i++;
      continue;
    }
    if (ch === " " || ch === "\t") {
      i++;
      continue;
    }

    // Block comments
    const block = syn.block.find(([open]) => startsWith(open));
    if (block) {
      const end = src.indexOf(block[1], i + block[0].length);
      i = end === -1 ? src.length : end + block[1].length;
      continue;
    }

    // Python docstrings / triple-quoted strings used as comments
    if (syn.docstrings && (startsWith('"""') || startsWith("'''"))) {
      const q = src.slice(i, i + 3);
      const end = src.indexOf(q, i + 3);
      const next = end === -1 ? src.length : end + 3;
      // A docstring is a statement on its own; a triple-quoted string inside an
      // expression is real data, so keep that one as a string token.
      const prevTok = tokens[tokens.length - 1];
      const standalone = !prevTok || prevTok.t === "indent";
      if (!standalone) tokens.push({ t: "str", v: src.slice(i, next) });
      i = next;
      continue;
    }

    // Line comments
    if (syn.line.some((c) => startsWith(c))) {
      const end = src.indexOf("\n", i);
      i = end === -1 ? src.length : end;
      continue;
    }

    // Strings / chars
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < src.length && src[j] !== ch) {
        if (src[j] === "\\") j++;
        else if (src[j] === "\n" && ch !== "`") break;
        j++;
      }
      tokens.push({ t: "str", v: src.slice(i, j + 1) });
      i = j + 1;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const m = /^(0x[0-9a-fA-F_]+|[0-9_]*\.?[0-9_]+(?:[eE][+-]?[0-9]+)?)[a-zA-Z]*/.exec(src.slice(i));
      const v = m ? m[0] : ch;
      tokens.push({ t: "num", v });
      i += v.length;
      continue;
    }

    // Identifiers / keywords
    if (/[A-Za-z_$@]/.test(ch)) {
      const m = /^[A-Za-z_$@][A-Za-z0-9_$]*/.exec(src.slice(i));
      const v = m ? m[0] : ch;
      tokens.push({ t: "id", v });
      i += v.length;
      continue;
    }

    // Operators / punctuation
    const op = MULTI_OPS.find((o) => startsWith(o)) ?? ch;
    if ("([{".includes(op)) parenDepth++;
    if (")]}".includes(op)) parenDepth = Math.max(0, parenDepth - 1);
    tokens.push({ t: "op", v: op });
    i += op.length;
  }

  // Trailing NL / DEDENT tokens carry no meaning
  while (tokens.length > 0 && (tokens[tokens.length - 1].v === "NL" || tokens[tokens.length - 1].v === "DEDENT")) {
    tokens.pop();
  }
  return tokens;
}

/**
 * Words that carry algorithmic meaning in any language: control flow, common
 * data structures and library calls. Everything else that looks like a plain
 * lowercase name is treated as a user-chosen variable and anonymised.
 */
const MEANINGFUL = new Set(
  (
    "if else elif for while do return break continue def class function fn func var let const " +
    "in of not and or is new this self true false null None True False nil lambda yield " +
    "switch case default try catch finally throw raise import from struct impl match loop where " +
    "int long double float char bool boolean string void auto static public private final val " +
    "len range enumerate zip sorted sort reversed reverse sum min max abs map filter reduce set " +
    "dict list tuple deque heapq heappush heappop heapify bisect collections Counter defaultdict " +
    "append pop push shift unshift insert remove add get put contains containsKey has keys values " +
    "items size length substring slice split join charAt indexOf find count lru_cache"
  ).split(/\s+/)
);

function anonymise(tok: Token, prev: Token | undefined): string {
  switch (tok.t) {
    case "num":
      return tok.v === "0" || tok.v === "1" ? tok.v : "NUM";
    case "str":
      return "STR";
    case "indent":
    case "op":
      return tok.v;
    case "id": {
      if (MEANINGFUL.has(tok.v)) return tok.v;
      // Member access / method names (.append, ->next, ::max) are API calls
      if (prev && (prev.v === "." || prev.v === "->" || prev.v === "::")) return tok.v;
      // Types / classes (HashMap, ListNode, TreeNode, PriorityQueue)
      if (/^[A-Z]/.test(tok.v)) return tok.v;
      return "ID";
    }
  }
}

/** Code with comments and formatting removed — equal for cosmetic-only edits. */
export function logicFingerprint(code: string, language: string): string {
  return tokenize(code, language)
    .map((t) => t.v)
    .join(" ");
}

function shingles(tokens: string[], n: number): Map<string, number> {
  const out = new Map<string, number>();
  if (tokens.length < n) {
    const k = tokens.join(" ");
    if (k) out.set(k, 1);
    return out;
  }
  for (let i = 0; i + n <= tokens.length; i++) {
    const k = tokens.slice(i, i + n).join(" ");
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

/** Structural similarity in [0, 1]; robust to renames, formatting and reordering. */
export function structuralSimilarity(a: string, b: string, language: string): number {
  const norm = (code: string) => {
    const toks = tokenize(code, language);
    return toks.map((t, i) => anonymise(t, toks[i - 1]));
  };
  const sa = shingles(norm(a), 4);
  const sb = shingles(norm(b), 4);
  let inter = 0;
  let total = 0;
  for (const [k, c] of sa) {
    inter += Math.min(c, sb.get(k) ?? 0);
    total += c;
  }
  for (const c of sb.values()) total += c;
  return total === 0 ? 1 : (2 * inter) / total;
}

/** Classify how `next` relates to `existing` (both in the same language). */
export function classifyChange(existing: string, next: string, language: string): ChangeKind {
  const norm = (s: string) => s.replace(/\r\n?/g, "\n").trim();
  if (norm(existing) === norm(next)) return "identical";
  if (logicFingerprint(existing, language) === logicFingerprint(next, language)) return "cosmetic";
  return structuralSimilarity(existing, next, language) >= SAME_APPROACH_THRESHOLD
    ? "same-approach"
    : "different";
}
