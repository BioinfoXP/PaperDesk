const { DOMParser } = require("@xmldom/xmldom");

const USER_AGENT = "PaperDesk/0.8 (local academic workspace; contact: xp294053@163.com)";

function cleanXmlText(s) {
  return String(s || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeDoi(raw) {
  return String(raw || "")
    .trim()
    .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "")
    .replace(/[.,;)\]]+$/, "")
    .toLowerCase();
}

async function fetchJson(url, fetcher = (...a) => fetch(...a)) {
  const res = await fetcher(url, {
    headers: { Accept: "application/json", "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(25000),
    redirect: "follow",
  });
  if (res.url && !/^https:\/\//i.test(res.url)) {
    await res.body?.cancel?.().catch(() => {});
    throw Error("元数据服务重定向到了非 HTTPS 地址");
  }
  if (!res.ok) throw Error(`元数据服务请求失败（HTTP ${res.status}）`);
  return res.json();
}

async function lookupMetadata({ doi = "", pmid = "", title = "" } = {}, fetcher = (...a) => fetch(...a)) {
  const cleanDoi = normalizeDoi(doi);
  const cleanPmid = String(pmid || "").trim().replace(/^PMID:\s*/i, "");
  if (cleanDoi && /^10\.\d{4,9}\/\S+$/.test(cleanDoi)) {
    const data = await fetchJson(
      "https://api.crossref.org/works/" + encodeURIComponent(cleanDoi),
      fetcher,
    );
    const m = data.message || {};
    const dates = [m["published-online"], m["published-print"], m.published]
      .map((d) => d?.["date-parts"]?.[0])
      .filter(Boolean);
    const year = dates[0]?.[0] ? String(dates[0][0]) : "";
    return {
      title: cleanXmlText(m.title?.[0]),
      authors: (m.author || [])
        .map((a) => [a.given, a.family].filter(Boolean).join(" "))
        .filter(Boolean)
        .join(", "),
      year,
      doi: String(m.DOI || cleanDoi).toLowerCase(),
      journal: cleanXmlText(m["container-title"]?.[0]),
      abstract: cleanXmlText(m.abstract),
      source: "Crossref",
    };
  }
  if (cleanPmid && /^\d{1,12}$/.test(cleanPmid)) {
    const res = await fetcher(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&retmode=xml&id=${cleanPmid}`,
      { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(25000), redirect: "error" },
    );
    if (!res.ok) throw Error(`PubMed 查询失败（HTTP ${res.status}）`);
    const xml = await res.text();
    if (/<!ENTITY/i.test(xml)) throw Error("PubMed 返回数据无效");
    const dom = new DOMParser().parseFromString(xml.replace(/<!DOCTYPE[^>]*>/g, ""), "text/xml");
    const node = dom.getElementsByTagName("PubmedArticle")[0];
    if (!node) throw Error("未在 PubMed 找到该 PMID");
    const get = (tag, root = node) => root.getElementsByTagName(tag)[0]?.textContent || "";
    const journal = node.getElementsByTagName("Journal")[0];
    const pubDate = journal?.getElementsByTagName("PubDate")[0];
    const foundDoi =
      Array.from(node.getElementsByTagName("ArticleId")).find((x) => x.getAttribute("IdType") === "doi")
        ?.textContent || "";
    return {
      title: cleanXmlText(get("ArticleTitle")),
      authors: Array.from(node.getElementsByTagName("Author"))
        .map((a) => [get("ForeName", a), get("LastName", a)].filter(Boolean).join(" "))
        .filter(Boolean)
        .join(", "),
      year: pubDate ? get("Year", pubDate) || get("MedlineDate", pubDate).slice(0, 4) : "",
      doi: normalizeDoi(foundDoi),
      journal: journal ? cleanXmlText(get("Title", journal)) : "",
      abstract: Array.from(node.getElementsByTagName("AbstractText"))
        .map((x) => cleanXmlText(x.textContent))
        .filter(Boolean)
        .join("\n"),
      pmid: cleanPmid,
      source: "PubMed",
    };
  }
  if (String(title || "").trim().length >= 6) {
    const data = await fetchJson(
      "https://api.crossref.org/works?rows=1&query.title=" + encodeURIComponent(String(title).trim()),
      fetcher,
    );
    const m = data.message?.items?.[0];
    if (!m) throw Error("未在 Crossref 找到匹配文献");
    const dates = [m["published-online"], m["published-print"], m.published]
      .map((d) => d?.["date-parts"]?.[0])
      .filter(Boolean);
    return {
      title: cleanXmlText(m.title?.[0]),
      authors: (m.author || [])
        .map((a) => [a.given, a.family].filter(Boolean).join(" "))
        .filter(Boolean)
        .join(", "),
      year: dates[0]?.[0] ? String(dates[0][0]) : "",
      doi: String(m.DOI || "").toLowerCase(),
      journal: cleanXmlText(m["container-title"]?.[0]),
      abstract: cleanXmlText(m.abstract),
      source: "Crossref",
    };
  }
  throw Error("请提供有效的 DOI、PMID 或至少 6 个字符的标题");
}

function unbrace(val) {
  let s = String(val || "").trim();
  if ((s.startsWith("{") && s.endsWith("}")) || (s.startsWith('"') && s.endsWith('"'))) {
    s = s.slice(1, -1);
  }
  return s.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}

function parseBibTeX(text) {
  const entries = [];
  const raw = String(text || "");
  const starts = [...raw.matchAll(/@[a-zA-Z]+\s*\{/g)];
  for (let idx = 0; idx < starts.length; idx++) {
    const start = starts[idx].index;
    const end = idx + 1 < starts.length ? starts[idx + 1].index : raw.length;
    const block = raw.slice(start, end);
    const firstComma = block.indexOf(",");
    if (firstComma < 0) continue;
    const body = block.slice(firstComma + 1);
    const fields = {};
    const fieldRe = /([a-zA-Z0-9_-]+)\s*=\s*(\{(?:[^{}]|\{[^{}]*\})*\}|"(?:[^"\\]|\\.)*"|[^,\r\n}]+)/g;
    for (const m of body.matchAll(fieldRe)) {
      fields[m[1].toLowerCase()] = unbrace(m[2]);
    }
    const doi = normalizeDoi(fields.doi || "");
    const title = fields.title || "";
    if (!title && !doi) continue;
    entries.push({
      title,
      authors: (fields.author || "").split(/\s+and\s+/i).map((a) => a.trim()).filter(Boolean).join(", "),
      year: (fields.year || "").slice(0, 4),
      doi,
      journal: fields.journal || fields.booktitle || "",
      volume: fields.volume || "",
      issue: fields.number || "",
      pages: fields.pages || "",
      abstract: fields.abstract || "",
    });
  }
  return entries;
}

function parseRIS(text) {
  const entries = [];
  let cur = null;
  const flush = () => {
    if (!cur) return;
    if (cur.title || cur.doi) {
      entries.push({
        title: cur.title,
        authors: cur.authors.join(", "),
        year: cur.year,
        doi: normalizeDoi(cur.doi),
        journal: cur.journal,
        volume: cur.volume,
        issue: cur.issue,
        pages: [cur.sp, cur.ep].filter(Boolean).join("-"),
        abstract: cur.abstract,
      });
    }
    cur = null;
  };
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9]{2})\s*-\s*(.*)$/);
    if (!m) continue;
    const [, tag, rawVal] = m;
    const val = rawVal.trim();
    if (tag === "TY") {
      flush();
      cur = { title: "", authors: [], year: "", doi: "", journal: "", volume: "", issue: "", sp: "", ep: "", abstract: "" };
    } else if (tag === "ER") {
      flush();
    } else if (cur) {
      if (["TI", "T1"].includes(tag) && !cur.title) cur.title = val;
      else if (["AU", "A1"].includes(tag)) cur.authors.push(val);
      else if (["PY", "Y1"].includes(tag) && !cur.year) cur.year = val.slice(0, 4);
      else if (tag === "DO" && !cur.doi) cur.doi = val;
      else if (["JO", "JF", "T2"].includes(tag) && !cur.journal) cur.journal = val;
      else if (tag === "VL" && !cur.volume) cur.volume = val;
      else if (tag === "IS" && !cur.issue) cur.issue = val;
      else if (tag === "SP" && !cur.sp) cur.sp = val;
      else if (tag === "EP" && !cur.ep) cur.ep = val;
      else if (["AB", "N2"].includes(tag) && !cur.abstract) cur.abstract = val;
    }
  }
  flush();
  return entries;
}

function parseBibliography(text, formatHint = "") {
  const raw = String(text || "").trim();
  if (!raw) return [];
  const hint = String(formatHint || "").toLowerCase();
  if (hint === "bib" || /@[a-zA-Z]+\s*\{/.test(raw)) {
    const bib = parseBibTeX(raw);
    if (bib.length) return bib;
  }
  if (hint === "ris" || /^TY\s*-/m.test(raw)) {
    const ris = parseRIS(raw);
    if (ris.length) return ris;
  }
  // Fallback: line-by-line DOI list
  const dois = [...new Set([...raw.matchAll(/10\.\d{4,9}\/[^\s<>"\],;]+/g)].map((m) => normalizeDoi(m[0])))];
  return dois.map((doi) => ({ title: "", authors: "", year: "", doi, journal: "", volume: "", issue: "", pages: "", abstract: "" }));
}

function bibKeyFor(doc, idx = 0) {
  const firstAuthor = String(doc.authors || "")
    .split(/[,，;；]|\sand\s/i)[0]
    .trim()
    .split(/\s+/)
    .at(-1) || "paper";
  const slug = firstAuthor.replace(/[^a-zA-Z0-9]/g, "").toLowerCase() || "paper";
  const year = String(doc.year || "").replace(/\D/g, "").slice(0, 4) || "nd";
  const titleWord =
    String(doc.title || "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .find((w) => w.length >= 4 && !["with", "from", "that", "this", "into", "using", "based", "study", "analysis"].includes(w)) ||
    `doc${idx + 1}`;
  return `${slug}${year}${titleWord}`;
}

function escapeBibValue(v) {
  return String(v || "").replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}

function formatBibTeX(docs) {
  const usedKeys = new Set();
  return (Array.isArray(docs) ? docs : [])
    .map((d, idx) => {
      let key = bibKeyFor(d, idx);
      let suffix = 2;
      while (usedKeys.has(key)) key = bibKeyFor(d, idx) + "_" + suffix++;
      usedKeys.add(key);
      const authors = String(d.authors || "")
        .split(/[,，;；]/)
        .map((a) => a.trim())
        .filter(Boolean)
        .join(" and ");
      const fields = [
        ["title", d.title],
        ["author", authors],
        ["journal", d.journal],
        ["year", d.year],
        ["doi", d.doi],
      ].filter(([, v]) => v && String(v).trim());
      return (
        `@article{${key},\n` +
        fields.map(([k, v]) => `  ${k} = {${escapeBibValue(v)}}`).join(",\n") +
        `\n}`
      );
    })
    .join("\n\n");
}

function formatRIS(docs) {
  return (Array.isArray(docs) ? docs : [])
    .map((d) => {
      const lines = ["TY  - JOUR"];
      if (d.title) lines.push(`TI  - ${String(d.title).replace(/\s+/g, " ").trim()}`);
      for (const a of String(d.authors || "")
        .split(/[,，;；]|\sand\s/i)
        .map((x) => x.trim())
        .filter(Boolean)) {
        lines.push(`AU  - ${a}`);
      }
      if (d.journal) lines.push(`JO  - ${String(d.journal).trim()}`);
      if (d.year) lines.push(`PY  - ${String(d.year).trim().slice(0, 4)}`);
      if (d.doi) lines.push(`DO  - ${normalizeDoi(d.doi)}`);
      for (const t of Array.isArray(d.tags) ? d.tags : []) {
        if (t && String(t).trim()) lines.push(`KW  - ${String(t).trim()}`);
      }
      lines.push("ER  - ");
      return lines.join("\r\n");
    })
    .join("\r\n\r\n");
}

function formatCitationText(docs) {
  return (Array.isArray(docs) ? docs : [])
    .map((d) => {
      const authorList = String(d.authors || "")
        .split(/[,，;；]|\sand\s/i)
        .map((x) => x.trim())
        .filter(Boolean);
      const authorStr =
        authorList.length > 3
          ? `${authorList[0]} et al.`
          : authorList.join(", ");
      const parts = [
        authorStr,
        d.year ? `(${d.year})` : "",
        d.title ? `${String(d.title).replace(/\.$/, "")}.` : "",
        d.journal ? `${d.journal}.` : "",
        d.doi ? `https://doi.org/${normalizeDoi(d.doi)}` : "",
      ].filter(Boolean);
      return parts.join(" ");
    })
    .join("\n");
}

module.exports = {
  lookupMetadata,
  parseBibTeX,
  parseRIS,
  parseBibliography,
  normalizeDoi,
  formatBibTeX,
  formatRIS,
  formatCitationText,
};
