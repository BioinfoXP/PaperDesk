export function normalizeText(value) {
  return String(value ?? "")
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n(?![a-z])/g, "\n")
    .replace(/\r\n/g, "\n");
}
export function legacyPanels(value) {
  const text = normalizeText(value),
    pattern = /(?:^|\n)\s*(?:子图\s*)?([A-Z])\s*[：:.)、]\s*/g;
  const matches = [...text.matchAll(pattern)];
  if (!matches.length) return [];
  return matches.map((m, i) => ({
    子图: m[1],
    已有解读: text
      .slice(m.index + m[0].length, matches[i + 1]?.index ?? text.length)
      .trim(),
  }));
}
export function formatCaption(value) {
  const raw = normalizeText(value).trim(),
    labelMatch = raw.match(
      /^((?:FIGURE|Figure|Fig\.?)\s*[S]?\d+)\s*[:.\n]?\s*/,
    );
  const label = labelMatch?.[1] || "",
    body = labelMatch ? raw.slice(labelMatch[0].length) : raw;
  const flow = (text) =>
    text
      .trim()
      .split(/\n\s*\n/)
      .map((p) =>
        p
          .replace(/-\s*\n\s*/g, "-")
          .replace(/\s*\n\s*/g, " ")
          .replace(/[ \t]+/g, " "),
      )
      .join("\n\n");
  const markers = [
    ...body.matchAll(/\(([A-Za-z](?:\s*[–—,-]\s*[A-Za-z])*)\)\s*/g),
  ];
  if (!markers.length) return { label, intro: flow(body), panels: [] };
  return {
    label,
    intro: flow(body.slice(0, markers[0].index)),
    panels: markers.map((m, i) => ({
      label: m[1],
      text: flow(
        body.slice(m.index + m[0].length, markers[i + 1]?.index ?? body.length),
      ),
    })),
  };
}
