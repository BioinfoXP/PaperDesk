// Lightweight academic inline formatting parser shared by ManuscriptEditor and Word export.
// Supports **bold**, *italic* (gene symbols, Latin phrases, P values), ^superscript^, and ~subscript~.

const INLINE_RE = /(\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*?\*|\*[^*\s]\*|\^[^^\s\n][^^\n]{0,24}?\^|~[^~\s\n][^~\n]{0,24}?~)/g;

export function parseInlineRuns(text) {
  const input = String(text || "");
  if (!input) return [];
  const runs = [];
  let last = 0;
  for (const match of input.matchAll(INLINE_RE)) {
    if (match.index > last) {
      runs.push({ text: input.slice(last, match.index) });
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      runs.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith("*") && token.endsWith("*") && token.length > 2) {
      runs.push({ text: token.slice(1, -1), italics: true });
    } else if (token.startsWith("^") && token.endsWith("^") && token.length > 2) {
      runs.push({ text: token.slice(1, -1), superScript: true });
    } else if (token.startsWith("~") && token.endsWith("~") && token.length > 2) {
      runs.push({ text: token.slice(1, -1), subScript: true });
    } else {
      runs.push({ text: token });
    }
    last = match.index + token.length;
  }
  if (last < input.length) {
    runs.push({ text: input.slice(last) });
  }
  return runs;
}

export function stripInlineMarkup(text) {
  return parseInlineRuns(text).map((r) => r.text).join("");
}
