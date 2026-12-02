// Builds QueryLens_Project_Presentation.pptx: exactly 14 slides (1 introduction, 12 content, 1 thank you), editable, speaker notes on every slide.
// Tooling only (not part of the application). Needs pptxgenjs installed outside the project:  npm install -g pptxgenjs
// Run from this folder:  NODE_PATH="$(npm root -g)" node build_deck.js
// Every technical statement comes from the repository: backend/app/optimizers/*.py, backend/app/services/*.py, docs/*.md, README.md.
// SQL before/after examples were produced by running the real rewrite rules (see SOURCES.md). Screenshots in images/ are real captures of
// the running application; images/crops/ holds plain pixel crops of them. Nothing is invented.
const path = require("path");
const fs = require("fs");
const pptxgen = require("pptxgenjs");

// ------------------------------------------------------------------------------------------------ design system
const FONT = "Calibri";
const MONO = "Consolas";
// Blue = SQL analysis. Purple = optimization. Green = verification. Orange/red = warnings and regressions. Slate = metadata and storage.
const P = {
  ink: "0B1B34", text: "1F2937", muted: "5B6B82", line: "D5DCE6", soft: "F4F6FA", white: "FFFFFF", bg: "FAFBFD",
  blue: "1D5FD1", purple: "6D3FC8", green: "12805C", orange: "C2410C", red: "B42318", slate: "475569",
  code: "F1F4F9", onDark: "C7D2E6", orangeBar: "EB6834",
};
const TONE = { blue: P.blue, purple: P.purple, green: P.green, orange: P.orange, red: P.red, slate: P.slate };

const img = (f) => path.join(__dirname, "images", f);
const pngSize = (p) => { const b = fs.readFileSync(p); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; };
const fit = (p, maxW, maxH) => { const s = pngSize(p); const r = Math.min(maxW / s.w, maxH / s.h); return { w: s.w * r, h: s.h * r }; };

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 in
pres.theme = { headFontFace: FONT, bodyFontFace: FONT };
pres.title = "QueryLens: SQL Query Performance Analyzer and Optimization System";
pres.subject = "B.Tech DBMS project presentation";
pres.author = "V Sriyans, Ch Mohith, B Ranjith";
pres.company = "";
const SH = pres.ShapeType;
const TOTAL = 14;
const L = 0.6, W = 12.13;

pres.defineSlideMaster({
  title: "TITLE_DARK", background: { color: P.ink },
  objects: [{ placeholder: { options: { name: "title", type: "title", x: 0.7, y: 0.75, w: 8.2, h: 1.1, fontFace: FONT, fontSize: 56, bold: true, color: P.white, align: "left", valign: "middle", margin: 0 }, text: "" } }],
});
pres.defineSlideMaster({
  title: "CONTENT", background: { color: P.bg },
  objects: [
    { placeholder: { options: { name: "title", type: "title", x: L, y: 0.5, w: W, h: 0.58, fontFace: FONT, fontSize: 28, bold: true, color: P.ink, align: "left", valign: "middle", margin: 0 }, text: "" } },
    { line: { x: L, y: 7.05, w: W, h: 0, line: { color: P.line, width: 0.75 } } },
    { text: { text: "QueryLens  ·  SQL Query Performance Analyzer and Optimization System  ·  B.Tech DBMS project", options: { x: L, y: 7.1, w: 10.5, h: 0.28, fontFace: FONT, fontSize: 10, color: P.muted, margin: 0 } } },
  ],
  slideNumber: { x: 12.0, y: 7.1, w: 0.73, h: 0.28, fontFace: FONT, fontSize: 10, color: P.muted, align: "right" },
});

// ------------------------------------------------------------------------------------------------ helpers
let slideNo = 0;
// Run helper: size is the font size in points.
const T = (text, o = {}) => { const { size, ...rest } = o; return { text, options: size ? { ...rest, fontSize: size } : rest }; };

function page(title, label, tone) {
  const s = pres.addSlide({ masterName: "CONTENT" });
  slideNo += 1;
  s.addText(label, { x: L, y: 0.24, w: 9, h: 0.24, fontFace: FONT, fontSize: 10.5, bold: true, color: TONE[tone], margin: 0, charSpacing: 2 });
  s.addText(title, { placeholder: "title" });
  s.addShape(SH.line, { x: L, y: 1.13, w: W, h: 0, line: { color: TONE[tone], width: 2 } });
  return s;
}
function h2(s, text, x, y, w, color = P.ink, size = 15) {
  s.addText(text, { x, y, w, h: 0.3, fontFace: FONT, fontSize: size, bold: true, color, margin: 0, valign: "middle" });
  s.addShape(SH.line, { x, y: y + 0.33, w, h: 0, line: { color: P.line, width: 0.75 } });
}
function para(s, content, x, y, w, h, o = {}) {
  s.addText(content, { x, y, w, h, fontFace: FONT, fontSize: o.size ?? 12, color: o.color ?? P.text, valign: o.valign ?? "top", margin: [1, 1, 1, 1], paraSpaceAfter: o.space ?? 0, objectName: o.name ?? "Paragraph" });
}
function numbered(s, items, x, y, w, h, o = {}) {
  const sz = o.size ?? 12, sp = o.space ?? 6, runs = [];
  items.forEach((it, i) => {
    const last = i === items.length - 1;
    runs.push(T(`${i + 1}  `, { bold: true, size: sz, color: o.numColor ?? P.blue, paraSpaceAfter: sp }));
    runs.push(T(it[0] + ". ", { bold: true, size: sz, color: P.ink, paraSpaceAfter: sp }));
    runs.push(T(it[1], { size: sz, color: P.text, breakLine: !last, paraSpaceAfter: sp }));
  });
  s.addText(runs, { x, y, w, h, fontFace: FONT, valign: "top", margin: [1, 1, 1, 1], objectName: o.name ?? "Numbered list" });
}
function bullets(s, items, x, y, w, h, o = {}) {
  const sz = o.size ?? 12, sp = o.space ?? 4, runs = [];
  items.forEach((it, i) => {
    const last = i === items.length - 1;
    if (typeof it === "string") runs.push(T(it, { bullet: { indent: 13 }, size: sz, color: P.text, breakLine: !last, paraSpaceAfter: sp }));
    else { runs.push(T(it[0] + " ", { bullet: { indent: 13 }, size: sz, bold: true, color: it[2] ?? P.ink, paraSpaceAfter: sp })); runs.push(T(it[1], { size: sz, color: P.text, breakLine: !last, paraSpaceAfter: sp })); }
  });
  s.addText(runs, { x, y, w, h, fontFace: FONT, valign: "top", margin: [1, 1, 1, 1], objectName: o.name ?? "Bullets" });
}
function arrow(s, x1, y1, x2, y2, color = P.slate, width = 1.75) {
  s.addShape(SH.line, { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1) || 0.001, h: Math.abs(y2 - y1) || 0.001, flipH: x2 < x1, flipV: y2 < y1, line: { color, width, endArrowType: "triangle" }, objectName: "Arrow" });
}
function dot(s, x, y, d, label, color, size = 11) {
  s.addShape(SH.ellipse, { x, y, w: d, h: d, fill: { color }, line: { color, width: 0 }, objectName: "Marker" });
  s.addText(String(label), { x, y, w: d, h: d, fontFace: FONT, fontSize: size, bold: true, color: P.white, align: "center", valign: "middle", margin: 0 });
}
function picture(s, file, x, y, maxW, maxH, alt) {
  const p = img(file); const d = fit(p, maxW, maxH);
  s.addImage({ path: p, x, y, w: d.w, h: d.h, altText: alt });
  s.addShape(SH.rect, { x, y, w: d.w, h: d.h, line: { color: "B8C2D1", width: 0.75 }, objectName: "Screenshot frame" });
  return d;
}
function caption(s, text, x, y, w, h = 0.26) {
  s.addText(text, { x, y, w, h, fontFace: FONT, fontSize: 10.5, italic: true, color: P.muted, margin: 0, valign: "top", objectName: "Caption" });
}
// A horizontal workflow: numbered markers joined by arrows, name and detail under each.
// items = [[name, detail, color], ...]; phases (optional) = [[label, from, to, color], ...] drawn above the markers.
function hflow(s, items, x, y, w, o = {}) {
  const n = items.length, cw = w / n, d = o.d ?? 0.38, ty = y + d + 0.1;
  if (o.phases) o.phases.forEach((ph) => {
    const x1 = x + ph[1] * cw, x2 = x + (ph[2] + 1) * cw - 0.12;
    s.addText(ph[0], { x: x1, y: y - 0.34, w: x2 - x1, h: 0.26, fontFace: FONT, fontSize: 10.5, bold: true, color: ph[3], margin: 0, charSpacing: 2 });
    s.addShape(SH.line, { x: x1, y: y - 0.06, w: x2 - x1, h: 0, line: { color: ph[3], width: 2.5 } });
  });
  items.forEach((it, i) => {
    const cx = x + i * cw;
    dot(s, cx, y, d, i + 1, it[2], o.dsize ?? 12);
    if (i < n - 1) arrow(s, cx + d + 0.04, y + d / 2, cx + cw - 0.04, y + d / 2, P.slate, 1.5);
    s.addText([T(it[0], { bold: true, size: o.nsize ?? 11.5, color: P.ink, breakLine: true, paraSpaceAfter: 2 }), T(it[1], { size: o.dsize2 ?? 11, color: P.muted })], { x: cx, y: ty, w: cw - 0.1, h: o.h ?? 1, fontFace: FONT, valign: "top", margin: [1, 1, 1, 1] });
  });
}

// SQL runs. {{bad:...}} marks the fragment a rule removes, {{good:...}} the fragment it produces; keywords are bold.
const KW = /\b(SELECT|FROM|WHERE|JOIN|ON|GROUP BY|HAVING|ORDER BY|AND|OR|IN|AS|LIMIT|NOT|LIKE|UNION|ALL|CREATE INDEX|DROP INDEX|OFFSET|LEFT|IS|NULL|EXISTS|DESC|ASC|BY|CREATE|INDEX|ALGORITHM|LOCK)\b/;
function sqlRuns(src, size) {
  const runs = [];
  const newline = () => { if (!runs.length) runs.push(T(" ", { fontFace: MONO, size })); runs[runs.length - 1].options.breakLine = true; };
  src.split(/(\{\{(?:bad|good):[\s\S]*?\}\})/).forEach((part) => {
    if (!part) return;
    const m = part.match(/^\{\{(bad|good):([\s\S]*)\}\}$/);
    const color = m ? (m[1] === "bad" ? P.red : P.green) : P.text;
    const txt = m ? m[2] : part;
    txt.split("\n").forEach((line, li) => {
      if (li > 0) newline();
      line.split(KW).forEach((tok, i) => {
        if (!tok) return;
        const kw = i % 2 === 1;
        runs.push(T(tok, { fontFace: MONO, size, color: m ? color : (kw ? P.ink : P.text), bold: !!m || kw }));
      });
    });
  });
  return runs;
}
function code(s, x, y, w, h, src, o = {}) {
  const edge = o.edge ?? P.slate;
  s.addShape(SH.rect, { x, y, w, h, fill: { color: P.code }, line: { color: P.code, width: 0 }, objectName: `Code ${o.tag ?? ""}` });
  s.addShape(SH.rect, { x, y, w: 0.05, h, fill: { color: edge }, line: { color: edge, width: 0 }, objectName: "Code edge" });
  if (o.tag) s.addText(o.tag, { x: x + 0.13, y: y + 0.02, w: w - 0.2, h: 0.19, fontFace: FONT, fontSize: 9, bold: true, color: edge, margin: 0, charSpacing: 1, valign: "middle" });
  s.addText(sqlRuns(src, o.size ?? 10), { x: x + 0.13, y: y + (o.tag ? 0.21 : 0.04), w: w - 0.18, h: h - (o.tag ? 0.24 : 0.08), fontFace: MONO, valign: "top", margin: [1, 1, 1, 1], paraSpaceAfter: 0, objectName: "SQL text" });
}

// Tables: only horizontal hairlines, a dark header row.
const rule = { type: "solid", pt: 0.5, color: P.line };
const none = { type: "none" };
const BORD = [rule, none, rule, none];
const th = (t, color = P.white, fill = P.ink) => ({ text: t, options: { bold: true, color, fill: { color: fill }, fontFace: FONT, fontSize: 11.5, border: [none, none, none, none], valign: "middle" } });
let TD_SIZE = 11;
const td = (content, o = {}) => ({ text: content, options: { fontFace: FONT, fontSize: o.size ?? TD_SIZE, color: o.color ?? P.text, bold: !!o.bold, fill: o.fill ? { color: o.fill } : undefined, border: BORD, valign: o.valign ?? "top", colspan: o.colspan } });
function table(s, rows, o) {
  s.addTable(rows, { x: o.x, y: o.y, w: o.w, colW: o.colW, margin: o.margin ?? [3, 6, 3, 6], rowH: o.rowH, fontFace: FONT, objectName: o.name ?? "Table", autoPage: false });
}

// One rewrite rule block (slide 6): title, side-by-side SQL, three labelled lines.
function ruleBlock(s, x, y, w, h, r) {
  s.addText([T(`${r.num}  `, { bold: true, size: 16, color: P.purple }), T(r.title, { bold: true, size: 13.5, color: P.ink })], { x, y, w: w * 0.64, h: 0.3, fontFace: FONT, valign: "middle", margin: 0 });
  s.addText(r.code, { x: x + w * 0.5, y, w: w * 0.5, h: 0.3, fontFace: MONO, fontSize: 9.5, color: P.muted, align: "right", valign: "middle", margin: 0 });
  s.addShape(SH.line, { x, y: y + 0.32, w, h: 0, line: { color: P.purple, width: 1 } });
  const cy = y + 0.4;
  const lw = (w - 0.1) * (r.split ?? 0.47), rw = (w - 0.1) - lw;
  code(s, x, cy, lw, r.codeH, r.before, { tag: "ORIGINAL SQL", edge: P.red, size: r.size ?? 10 });
  code(s, x + lw + 0.1, cy, rw, r.codeH, r.after, { tag: "OPTIMIZED SQL", edge: P.green, size: r.size ?? 10 });
  const ty = cy + r.codeH + 0.06;
  const lead = (t, c) => T(t + "  ", { bold: true, size: 9.5, color: c, charSpacing: 0.5 });
  const fs = r.tsize ?? 10.5;
  s.addText([
    lead("FIRES WHEN", P.purple), T(r.fires, { size: fs, color: P.text, breakLine: true, paraSpaceAfter: 2 }),
    lead("WHY IT HELPS", P.green), T(r.why, { size: fs, color: P.text, breakLine: true, paraSpaceAfter: 2 }),
    lead("NOT APPLIED", P.orange), T(r.limits, { size: fs, color: P.text }),
  ], { x, y: ty, w, h: y + h - ty, fontFace: FONT, valign: "top", margin: [1, 1, 1, 1], objectName: `Rule text ${r.num}` });
}

// ================================================================================================ 1 Introduction
let s = pres.addSlide({ masterName: "TITLE_DARK" });
slideNo += 1;
s.addShape(SH.rect, { x: 0, y: 4.35, w: 13.333, h: 3.15, fill: { color: P.soft }, line: { color: P.soft, width: 0 } });
s.addShape(SH.rect, { x: 0, y: 4.35, w: 13.333, h: 0.06, fill: { color: P.blue }, line: { color: P.blue, width: 0 } });
s.addText("QueryLens", { placeholder: "title" });
s.addText("B.TECH DBMS PROJECT", { x: 0.7, y: 0.4, w: 6, h: 0.3, fontFace: FONT, fontSize: 13, bold: true, color: "8FB3F2", margin: 0, charSpacing: 4 });
s.addText("SQL Query Performance Analyzer and Optimization System", { x: 0.7, y: 1.95, w: 8.3, h: 0.5, fontFace: FONT, fontSize: 24, color: P.onDark, margin: 0 });
s.addText("A web application for MySQL that helps a developer understand why a SELECT query is slow and whether a proposed change really helps. It explains the execution plan, applies predefined and readable rules to suggest SQL rewrites and indexes, checks that a rewrite returns the same rows, and measures the outcome with real executions. It contains no AI or machine-learning component.",
  { x: 0.7, y: 2.6, w: 8.2, h: 1.6, fontFace: FONT, fontSize: 14.5, color: P.white, valign: "top", margin: 0 });
s.addShape(SH.line, { x: 9.55, y: 0.5, w: 0, h: 3.6, line: { color: "334A6E", width: 1 } });
s.addText("PROJECT TEAM", { x: 9.9, y: 0.45, w: 3, h: 0.28, fontFace: FONT, fontSize: 11, bold: true, color: "8FB3F2", margin: 0, charSpacing: 3 });
[["V Sriyans", "124AD0046"], ["Ch Mohith", "124AD0028"], ["B Ranjith", "124AD0037"]].forEach((m, i) => {
  const y = 1.0 + i * 1.05;
  s.addText(m[0], { x: 9.9, y, w: 3.2, h: 0.45, fontFace: FONT, fontSize: 22, bold: true, color: P.white, valign: "middle", margin: 0 });
  s.addText(m[1], { x: 9.9, y: y + 0.47, w: 3.2, h: 0.32, fontFace: MONO, fontSize: 15, color: "8FB3F2", valign: "middle", margin: 0 });
  if (i < 2) s.addShape(SH.line, { x: 9.9, y: y + 0.93, w: 2.9, h: 0, line: { color: "334A6E", width: 0.75 } });
});
{
  const d = picture(s, "shot_dashboard_graphs.png", 0.7, 4.7, 5.9, 2.1, "QueryLens Dashboard graphs: benchmarked rewrite times and saved queries by index usage");
  caption(s, "Real screenshot: the Dashboard of the finished application.", 0.7, 4.7 + d.h + 0.07, 5.9);
}
[["ANALYZE", P.blue, "how MySQL executes a query, explained in plain English."], ["OPTIMIZE", P.purple, "suggested rewrites and indexes from explicit, readable rules."], ["VALIDATE", P.green, "same rows checked, then measured honestly."]].forEach((r, i) => {
  s.addShape(SH.rect, { x: 7.1, y: 4.72 + i * 0.72, w: 0.07, h: 0.5, fill: { color: r[1] }, line: { color: r[1], width: 0 } });
  s.addText([T(r[0], { bold: true, color: r[1], size: 15, charSpacing: 2, breakLine: true }), T(r[2], { color: P.text, size: 13 })], { x: 7.35, y: 4.68 + i * 0.72, w: 5.4, h: 0.62, fontFace: FONT, valign: "top", margin: 0 });
});
s.addNotes("Introduce the project and the team: V Sriyans, Ch Mohith and B Ranjith. QueryLens is a web application for MySQL. A developer gives it a SELECT query. It analyzes the query by showing how MySQL plans to run it. It optimizes by suggesting rewrites and indexes using explicit, predefined rules, with no AI, no language model and no external service. And it validates: it checks that a rewrite returns the same rows and measures it with repeated runs, and it reports a slower result as slower. The screenshot is a real capture of the finished application's Dashboard, which is built from the history QueryLens saves in its own metadata database. Analyze, optimize, validate: those three words structure the rest of the talk.");

// ================================================================================================ 2 Problem and objectives
s = page("Problem statement and project objectives", "02  PROBLEM AND OBJECTIVES", "slate");
h2(s, "The problems", L, 1.28, 6.3);
numbered(s, [
  ["Slow SQL queries", "A query that answers instantly on a few hundred rows can take seconds on 500,000."],
  ["Full table scans", "Without a usable access path MySQL reads every row and discards the ones that do not match."],
  ["Missing indexes", "A filter or join column without a suitable index forces that scan."],
  ["Inefficient SQL expressions", "A function or arithmetic around a filtered column, such as YEAR(d), LOWER(c) or salary + 1000, is computed per row and blocks normal index use."],
  ["Plans are hard to read", "EXPLAIN mixes cost units, estimated rows, access types and operators."],
  ["No proof that a fix helps", "A suggested change may be slower, equal, or even return different rows."],
], L, 1.75, 6.3, 3.3, { size: 12.5, space: 6, numColor: P.slate });
h2(s, "Why a rewrite is not automatically an optimization", L, 5.2, 6.3, P.red);
para(s, [T("A rewrite can be logically correct and still slower: the optimizer may already plan the original well, the new form can add a derived table or a join, and timings depend on data, caches and statistics. ", { size: 12.5 }),
  T("Our recorded benchmark of a correlated-subquery rewrite: 30.8 ms for the original, 156 ms for the rewrite. SLOWER.", { size: 12.5, bold: true, color: P.red })], L, 5.62, 6.3, 1.3);
h2(s, "Full table scan versus index lookup", 7.4, 1.28, 5.33);
function grid(x, y, hit, hitColor, baseColor, baseLine) {
  for (let r = 0; r < 5; r++) for (let c = 0; c < 10; c++) {
    s.addShape(SH.rect, { x: x + c * 0.265, y: y + r * 0.235, w: 0.235, h: 0.2, fill: { color: hit(r, c) ? hitColor : baseColor }, line: { color: baseLine, width: 0.5 } });
  }
}
[[7.4, "Full table scan", P.red, "reads every row", () => true, "F2A8A0", "F2A8A0", "D97B71"], [10.2, "Index lookup", P.green, "reads only matches", (r, c) => (r === 1 && c === 3) || (r === 3 && c === 7), P.green, "E5E9F0", "CBD3DF"]].forEach((g) => {
  s.addText([T(g[1], { bold: true, size: 13.5, color: g[2] }), T("  " + g[3], { size: 11, color: P.muted })], { x: g[0], y: 1.72, w: 2.75, h: 0.3, fontFace: FONT, margin: 0, valign: "middle" });
  grid(g[0], 2.1, g[4], g[5], g[6], g[7]);
});
caption(s, "Illustration, not measured data. Each square is one table row.", 7.4, 3.34, 5.33);
h2(s, "ANALYZE → OPTIMIZE → VALIDATE", 7.4, 3.72, 5.33);
s.addShape(SH.line, { x: 7.57, y: 4.35, w: 0, h: 1.85, line: { color: P.line, width: 1.5 } });
[["ANALYZE", P.blue, "Validates the SELECT, runs EXPLAIN or EXPLAIN ANALYZE and explains the plan in plain English.", "Pages: Database Connection, SQL Query Editor, Query Analysis, Execution Plan"],
 ["OPTIMIZE", P.purple, "Applies 8 rewrite rules, 9 advisories and 5 index rules to the query and the real plan. Nothing changes until you approve.", "Page: Recommendations"],
 ["VALIDATE", P.green, "Checks a rewrite returns the same rows, then measures it; the Index Simulator builds, measures and drops an approved index.", "Pages: Performance Comparison, Index Simulator"]].forEach((st, i) => {
  const y = 4.2 + i * 0.86;
  dot(s, 7.4, y + 0.02, 0.34, i + 1, st[1], 12);
  s.addText([T(st[0] + "  ", { bold: true, size: 12.5, color: st[1], charSpacing: 1 }), T(st[2], { size: 11, color: P.text, breakLine: true }), T(st[3], { size: 10, italic: true, color: P.muted })], { x: 7.92, y, w: 4.81, h: 0.84, fontFace: FONT, valign: "top", margin: [1, 1, 1, 1] });
});
para(s, [T("Supporting pages: ", { bold: true, size: 10.5, color: P.slate }), T("Query History, Slow Queries, Dashboard, System Status.", { size: 10.5 })], 7.4, 6.68, 5.33, 0.3);
s.addNotes("The problems, in order. Slow queries: the same query can be instant on a small table and slow on 500,000 rows. Full table scans: MySQL reads every row, shown as access type ALL. Missing indexes force those scans. Inefficient expressions, such as a function or arithmetic on a filtered column, are computed for every row and stop an index being used. Execution plans are hard for beginners to read. And finally the uncertainty: a suggested change may be slower or even wrong. The red heading is the key idea: a rewrite is not automatically an optimization. Our own recorded benchmark of a correlated-subquery rewrite measured 30.8 milliseconds for the original and 156 for the rewrite, so it was slower. On the right, the picture shows a full table scan reading every row against an index lookup reading only the matching rows; it is an illustration, not measured data. Below it, the three stages: analyze explains the plan, optimize applies fixed rules, validate checks equivalence and measures. The project has 11 pages: four analysis pages, Recommendations, Performance Comparison and the Index Simulator, and four supporting pages.");

// ================================================================================================ 3 Architecture and stack
s = page("System architecture and technology stack", "03  ARCHITECTURE", "slate");
const AX = L, AW = 5.55;
function layer(y, h, title, sub, color) {
  s.addShape(SH.rect, { x: AX, y, w: AW, h, fill: { color: P.white }, line: { color, width: 1.25 }, objectName: `Layer ${title}` });
  s.addShape(SH.rect, { x: AX, y, w: 0.07, h, fill: { color }, line: { color, width: 0 } });
  s.addText([T(title, { bold: true, size: 14, color: P.ink, breakLine: true }), T(sub, { size: 11, color: P.muted })], { x: AX + 0.2, y, w: AW - 0.3, h, fontFace: FONT, valign: "middle", margin: 0 });
}
layer(1.35, 0.62, "React frontend (browser)", "11 pages · SQL editor · plan diagram · charts", P.slate);
arrow(s, AX + AW / 2, 1.97, AX + AW / 2, 2.2);
layer(2.2, 0.62, "FastAPI backend", "REST API under /api · connection sessions · services", P.slate);
arrow(s, AX + AW / 2, 2.82, AX + AW / 2, 3.05);
layer(3.05, 0.62, "SQLGlot parser and validator", "syntax tree · exactly one read-only SELECT passes", P.blue);
arrow(s, AX + AW / 2, 3.67, AX + AW / 2, 3.9);
s.addShape(SH.rect, { x: AX, y: 3.9, w: AW, h: 1.5, fill: { color: P.white }, line: { color: P.ink, width: 1.25 }, objectName: "Layer engines" });
s.addShape(SH.rect, { x: AX, y: 3.9, w: 0.07, h: 1.5, fill: { color: P.ink }, line: { color: P.ink, width: 0 } });
s.addText("Analysis and optimization engines", { x: AX + 0.2, y: 3.93, w: AW - 0.3, h: 0.3, fontFace: FONT, fontSize: 14, bold: true, color: P.ink, margin: 0, valign: "middle" });
s.addText([
  T("Query execution", { color: P.blue, bold: true }), T("  ·  "), T("Query analysis", { color: P.blue, bold: true }), T("  ·  "), T("Rewrite optimization", { color: P.purple, bold: true, breakLine: true }),
  T("Index recommendation", { color: P.purple, bold: true }), T("  ·  "), T("Equivalence checking", { color: P.green, bold: true, breakLine: true }),
  T("Performance benchmarking", { color: P.green, bold: true }), T("  ·  "), T("Metadata storage", { color: P.slate, bold: true, breakLine: true }),
  T("Index Simulator (the only code that runs DDL)", { color: P.red, bold: true }),
], { x: AX + 0.2, y: 4.25, w: AW - 0.3, h: 1.1, fontFace: FONT, fontSize: 11.5, color: P.text, valign: "top", margin: 0, paraSpaceAfter: 2 });
arrow(s, AX + 1.4, 5.4, AX + 1.4, 5.72);
arrow(s, AX + AW - 1.4, 5.4, AX + AW - 1.4, 5.72);
s.addText("MySQL 8", { x: AX + AW / 2 - 0.6, y: 5.42, w: 1.2, h: 0.26, fontFace: FONT, fontSize: 11, bold: true, color: P.muted, align: "center", margin: 0 });
[[AX, "querylens_demo", "analyzed data", P.orange], [AX + AW - 2.55, "querylens_meta", "history, results", P.slate]].forEach((d) => {
  s.addShape(SH.can, { x: d[0] + 0.15, y: 5.72, w: 2.25, h: 1.18, fill: { color: P.white }, line: { color: d[3], width: 1.5 }, objectName: `Database ${d[1]}` });
  s.addText([T(d[1], { bold: true, size: 13, color: P.ink, breakLine: true }), T(d[2], { size: 10.5, color: P.muted })], { x: d[0] + 0.15, y: 6.05, w: 2.25, h: 0.8, fontFace: FONT, align: "center", valign: "middle", margin: 0 });
});
TD_SIZE = 11;
table(s, [
  [th("Component"), th("Technology"), th("Responsibility")],
  [td("React frontend", { bold: true }), td("React 18, Vite, React Router, CodeMirror, React Flow, Recharts"), td("The 11 pages; SQL editor (CodeMirror); plan diagram (React Flow); charts (Recharts); plain CSS.")],
  [td("FastAPI backend", { bold: true }), td("Python 3.12, FastAPI, SQLAlchemy, PyMySQL, Pydantic"), td("REST API. Keeps each connection in server memory; the browser gets only an opaque token. The password is never stored or returned.")],
  [td("Parser and validator", { bold: true }), td("SQLGlot"), td("Builds the syntax tree. Allows one read-only SELECT: no INTO, locking clauses, executable comments or functions such as SLEEP.")],
  [td("Engines", { bold: true }), td("Predefined Python rules"), td("Plan analysis, 8 rewrite rules, 9 advisories, 5 index rules, equivalence check, benchmark, Index Simulator.")],
  [td("querylens_demo", { bold: true }), td("MySQL 8 (8.0.18+ for EXPLAIN ANALYZE)"), td("The data analyzed. Account querylens_dev: SELECT and INDEX only. Queries run read-only, 10 s limit, 1,000-row cap.")],
  [td("querylens_meta", { bold: true }), td("MySQL 8"), td("QueryLens's own history, recommendations, benchmark results and settings (account querylens_app).")],
], { x: 6.45, y: 1.35, w: 6.28, colW: [1.35, 1.75, 3.18] });
s.addShape(SH.rect, { x: 6.45, y: 6.1, w: 0.06, h: 0.8, fill: { color: P.purple }, line: { color: P.purple, width: 0 } });
para(s, [T("Rule-based optimization, not AI. ", { bold: true, color: P.purple, size: 13 }), T("There is no LLM, external AI API or machine-learning model. Every rewrite, warning and index recommendation comes from predefined Python rules.", { size: 12.5 })], 6.65, 6.1, 6.08, 0.8, { valign: "middle" });
s.addNotes("The diagram on the left is the data flow. The React frontend talks to the FastAPI backend under /api. Every query goes through the SQLGlot parser and validator, which builds a syntax tree and allows exactly one read-only SELECT. The analysis and optimization engines do the work, and they talk to MySQL 8. There are two databases, shown as cylinders: querylens_demo is the data being analyzed, read through an account with SELECT and INDEX only; querylens_meta holds QueryLens's own history, recommendations, benchmark results and settings, through a separate account. The Index Simulator is the only code that issues DDL. The table on the right gives each component's technology and responsibility: React 18, Vite, React Router, CodeMirror, React Flow and Recharts in the frontend; Python 3.12, FastAPI, SQLAlchemy, PyMySQL and Pydantic in the backend; SQLGlot for parsing; MySQL 8. The purple statement is the important one: there is no AI. Every suggestion comes from predefined Python rules. Source: docs/architecture.md.");

// ================================================================================================ 4 Workflow and SQL analysis
s = page("User workflow and SQL analysis", "04  WORKFLOW  ·  SQL ANALYSIS", "blue");
hflow(s, [["Connect", "host, user, password; session in memory", P.blue], ["Enter SELECT", "validated, run read-only", P.blue], ["Analyze", "EXPLAIN or EXPLAIN ANALYZE", P.blue], ["View plan", "diagram with real numbers", P.blue], ["Recommend", "rewrites, warnings, indexes", P.purple], ["Approve or reject", "only the decision is recorded", P.purple], ["Check equivalence", "same rows?", P.green], ["Benchmark / simulate", "timed runs, verdict", P.green], ["History, dashboard", "saved results", P.slate]],
  L, 1.7, W, { h: 1.05, d: 0.36, nsize: 11.5, dsize2: 10.5, phases: [["ANALYZE", 0, 3, P.blue], ["OPTIMIZE", 4, 5, P.purple], ["VALIDATE", 6, 7, P.green], ["REVIEW", 8, 8, P.slate]] });
h2(s, "EXPLAIN versus EXPLAIN ANALYZE", L, 3.05, 5.9);
table(s, [
  [th(""), th("EXPLAIN", P.white, P.blue), th("EXPLAIN ANALYZE", P.white, P.green)],
  [td("Runs the query?", { bold: true }), td("No. The page says: estimate only."), td("Yes, once: read-only, 10 s limit. Asks to confirm above 200,000 estimated rows.")],
  [td("Returns", { bold: true }), td("Planned operators with estimated cost and rows."), td("The same tree plus measured time and rows per operator.")],
  [td("Reliability", { bold: true }), td("A guess from table statistics; can be far off."), td("A real measurement of one run; caches and load affect it.")],
], { x: L, y: 3.47, w: 5.9, colW: [1.25, 2.1, 2.55] });
h2(s, "Estimated versus actual", L, 5.4, 5.9);
para(s, "Estimated cost and rows are the optimizer's prediction. Cost is a relative score in units, never seconds. Actual time (ms) and actual rows exist only after EXPLAIN ANALYZE. A large gap between estimated and actual rows means the statistics misled the optimizer.", L, 5.82, 5.9, 1.1, { size: 12 });
h2(s, "Example execution plan (illustrative)", 6.95, 3.05, 5.78);
code(s, 6.95, 3.47, 5.78, 1.25, "-> {{bad:Filter: (employees.department_id = 10)}}  (cost=20,000 rows=20,000)\n     (actual time=.. rows=10,000 loops=1)        <- ANALYZE only\n   -> {{bad:Table scan on employees}}  (cost=20,000 rows=200,000)\n        (actual time=.. rows=200,000 loops=1)    <- ANALYZE only", { tag: "EXPLAIN FORMAT=TREE", edge: P.blue, size: 10 });
caption(s, "Numbers are examples, not a recorded result. Read bottom-up: all 200,000 rows are scanned, then filtered.", 6.95, 4.76, 5.78, 0.4);
table(s, [
  [th("Term"), th("Meaning")],
  [td("Full table scan", { bold: true, color: P.red }), td("access type ALL: every row of the table is read")],
  [td("Index lookup", { bold: true, color: P.green }), td("access type ref, eq_ref or const: jumps to the matching rows")],
  [td("Filesort", { bold: true, color: P.orange }), td("an extra sort pass because no index delivers the order")],
  [td("Temporary table", { bold: true, color: P.orange }), td("an internal table MySQL builds for GROUP BY, DISTINCT or UNION")],
], { x: 6.95, y: 5.25, w: 5.78, colW: [1.7, 4.08] });
s.addNotes("The row along the top is the real path through the application, grouped by stage. Analyze: connect to MySQL, enter a SELECT, analyze it, view the plan as a diagram. Optimize: get recommendations and approve or reject them; approving only records a decision. Validate: check equivalence, then benchmark a rewrite or simulate an index. Review: the saved history and dashboard. Below, the comparison table explains EXPLAIN versus EXPLAIN ANALYZE: EXPLAIN does not run the query and gives estimates from table statistics; EXPLAIN ANALYZE runs it once, read-only with a ten second limit, and adds actual time and rows, and QueryLens asks for confirmation above 200,000 estimated rows. Estimated cost is never seconds. The example plan is an illustration of the format: read it from the bottom, a table scan of 200,000 rows followed by a filter, which is a full table scan. The small table defines full table scan, index lookup, filesort and temporary table. Sources: docs/user-guide.md and plan_analyzer.py.");

// ================================================================================================ 5 Rewrite rules 1-4 (banded rows)
s = page("Rule-based SQL optimization: rewrite rules 1 to 4", "05  OPTIMIZATION  ·  REWRITE RULES", "purple");
para(s, [T("Pipeline  ", { bold: true, color: P.purple, size: 12 }), T("SQLGlot parsing → rule matching → safety checks → rewrite on a copy → MySQL EXPLAIN validation.  Fixed Python rules, not AI.", { size: 12, color: P.muted })], L, 1.2, W, 0.32);
const BANDS = [
  { n: 1, name: "SELECT * → explicit columns", code: "REWRITE_SELECT_STAR",
    before: "SELECT {{bad:*}} FROM students\nWHERE gpa > 9",
    after: "SELECT {{good:student_id, name, email,\n  department_id, enrollment_year,\n  gpa, city}} FROM students WHERE gpa > 9",
    fires: "A plain SELECT (not UNION) whose FROM tables are real tables with known columns, and whose select list contains * or t.*.",
    why: "Expanding * alone returns the same result and is not faster. It is the starting point: dropping the columns you do not need reduces the data read and sent, and can allow a covering index.",
    limits: "Derived tables, UNION, tables whose columns are unknown." },
  { n: 2, name: "YEAR(column) → date range", code: "REWRITE_YEAR",
    before: "SELECT employee_id FROM employees\nWHERE {{bad:YEAR(joining_date) = 2022}}",
    after: "SELECT employee_id FROM employees\nWHERE {{good:joining_date >= '2022-01-01'\n  AND joining_date < '2023-01-01'}}",
    fires: "A top-level AND condition YEAR(col) op year (=, <>, <, <=, >, >=); col is DATE, DATETIME or TIMESTAMP; a 4-digit year (1000 to 9998).",
    why: "YEAR(col) is computed for every row, so an index on col cannot be used. The range on the bare column means the same and lets an index be used.",
    limits: "Non-date columns, conditions inside an OR. It only helps if col is indexed." },
  { n: 3, name: "DATE(column) → one-day range", code: "REWRITE_DATE",
    before: "SELECT order_id FROM orders\nWHERE {{bad:DATE(order_date) = '2024-03-15'}}",
    after: "SELECT order_id FROM orders\nWHERE {{good:order_date >= '2024-03-15'\n  AND order_date < '2024-03-16'}}",
    fires: "DATE(col) op 'YYYY-MM-DD'; col is DATE, DATETIME or TIMESTAMP; the literal is a valid calendar date.",
    why: "Applying DATE() to the filtered column prevents normal index use. The range [day, next day) leaves the column unmodified.",
    limits: "Other date formats such as '15-03-2024', non-date columns, conditions inside an OR." },
  { n: 4, name: "Arithmetic on column → constant side", code: "REWRITE_ARITHMETIC",
    before: "SELECT employee_id FROM employees\nWHERE {{bad:salary + 1000 > 50000}}",
    after: "SELECT employee_id FROM employees\nWHERE {{good:salary > 49000}}",
    fires: "col + k, col - k or k + col compared with a number; col is an INT-family or DECIMAL column; both constants numeric.",
    why: "Arithmetic on the column is computed per row and blocks the index. Moving the constant leaves the column unmodified so an index can be used.",
    limits: "Multiplication, division, k - col, FLOAT or DOUBLE columns (the move must be exact), conditions inside an OR." },
];
BANDS.forEach((b, i) => {
  const y = 1.62 + i * 1.34;
  s.addShape(SH.line, { x: L, y, w: W, h: 0, line: { color: P.purple, width: 1 } });
  s.addText([T(String(b.n), { bold: true, size: 28, color: P.purple, breakLine: true }), T(b.name, { bold: true, size: 12.5, color: P.ink, breakLine: true }), T(b.code, { fontFace: MONO, size: 9.5, color: P.muted })], { x: L, y: y + 0.05, w: 2.05, h: 1.24, fontFace: FONT, valign: "top", margin: [1, 1, 1, 1] });
  code(s, 2.75, y + 0.08, 3.7, 0.5, b.before, { edge: P.red, size: 10 });
  code(s, 2.75, y + 0.62, 3.7, 0.68, b.after, { edge: P.green, size: 10 });
  const lead = (t, c) => T(t + "  ", { bold: true, size: 9.5, color: c, charSpacing: 0.5 });
  s.addText([lead("FIRES WHEN", P.purple), T(b.fires, { size: 10.5, color: P.text, breakLine: true, paraSpaceAfter: 1 }), lead("WHY IT HELPS", P.green), T(b.why, { size: 10.5, color: P.text, breakLine: true, paraSpaceAfter: 1 }), lead("NOT APPLIED", P.orange), T(b.limits, { size: 10.5, color: P.text })],
    { x: 6.65, y: y + 0.06, w: 6.08, h: 1.25, fontFace: FONT, valign: "top", margin: [1, 1, 1, 1], objectName: `Rule text ${b.n}` });
});
s.addNotes("Rules one to four. All SQL on this slide was produced by running the real rules. Rule 1 expands SELECT star into the table's own columns in the same order. Be honest about it: the expanded query returns exactly the same result and is not faster by itself. Its value is that the developer can now delete columns that are not needed, which reduces the data read and sent and can allow a covering index. Rule 2 rewrites YEAR of a date column into a range on the bare column. YEAR of the column has to be computed for every row, so an index on the column cannot be used. It needs a DATE, DATETIME or TIMESTAMP column and a top-level AND condition, so it ignores conditions inside an OR. Rule 3 does the same for DATE of a column compared with a calendar date, giving a one-day range. Rule 4 moves a constant across the comparison: salary plus 1000 greater than 50000 becomes salary greater than 49000, only for INT-family and DECIMAL columns, because the move must be exact. In every case the benefit depends on an index existing, which is why the benchmark, not the rule, decides whether it really helped. Source: rewrite_rules.py.");

// ================================================================================================ 6 Rewrite rules 5-8 (two columns)
const R2 = [
  { num: 5, code: "REWRITE_CASE", title: "LOWER()/UPPER() removal", codeH: 0.88,
    before: "SELECT employee_id FROM employees\nWHERE {{bad:LOWER(email) =\n  'emp1500@querylens.test'}}",
    after: "SELECT employee_id FROM employees\nWHERE {{good:email =\n  'emp1500@querylens.test'}}",
    fires: "LOWER(col) or UPPER(col) compared with = or <> to a text literal already in that case; the column's collation ends in _ci (case-insensitive).",
    why: "The collation already ignores case, so the plain comparison returns the same rows, and an index on col (here the unique index on email) can be used.",
    limits: "Case-sensitive or binary collations; a literal in the other case (it could never match)." },
  { num: 6, code: "REWRITE_OR_TO_IN", title: "OR on one column → IN", codeH: 0.88,
    before: "SELECT employee_id FROM employees\nWHERE {{bad:department_id = 10\n  OR department_id = 20\n  OR department_id = 30}}",
    after: "SELECT employee_id FROM employees\nWHERE {{good:department_id\n  IN (10, 20, 30)}}",
    fires: "A top-level condition made only of col = literal terms joined by OR, all on the same column, 2 or more terms, literals all numbers or all strings.",
    why: "One IN list replaces a chain of OR branches; duplicate values are removed.",
    limits: "Different columns, non-equality terms, mixed literal kinds. The gain may be small." },
  { num: 7, code: "REWRITE_HAVING_TO_WHERE", title: "Eligible HAVING → WHERE", codeH: 1.4, split: 0.5, size: 10, tsize: 10.5,
    before: "SELECT department_id,\n  COUNT(*) AS n\nFROM employees\nGROUP BY department_id\nHAVING {{bad:department_id > 5}}\n  AND COUNT(*) > 100",
    after: "SELECT department_id,\n  COUNT(*) AS n\nFROM employees\n{{good:WHERE department_id > 5}}\nGROUP BY department_id\nHAVING COUNT(*) > 100",
    fires: "GROUP BY on plain columns (no ROLLUP, CUBE or GROUPING SETS) and HAVING terms that use only those columns: no aggregate, window function or subquery.",
    why: "WHERE filters before grouping, so fewer rows are grouped and an index can serve the filter.",
    limits: "Aggregate conditions such as COUNT(*) > 100 stay in HAVING; grouping by an expression, ROLLUP, CUBE." },
  { num: 8, code: "REWRITE_CORRELATED_SUBQUERY", title: "Correlated aggregate subquery → JOIN", codeH: 1.4, split: 0.44, size: 9.5, tsize: 10.5,
    before: "SELECT e.employee_id, e.salary\nFROM employees e\nWHERE e.salary > {{bad:(SELECT\n  AVG(salary) FROM employees\n  WHERE department_id =\n    e.department_id)}}",
    after: "SELECT e.employee_id, e.salary\nFROM employees AS e\n{{good:JOIN (SELECT department_id AS ql_key1,\n      AVG(salary) AS ql_val FROM employees\n      GROUP BY department_id) AS ql_agg1\n  ON ql_agg1.ql_key1 = e.department_id}}\nWHERE e.salary > {{good:ql_agg1.ql_val}}",
    fires: "A WHERE comparison with a one-table subquery of AVG, MAX, MIN or SUM (no DISTINCT), correlated only through column equalities; no GROUP BY, HAVING, LIMIT, ORDER BY or JOIN inside.",
    why: "The subquery is re-evaluated for every outer row. The grouped table computes the aggregate once per group and a join compares each row with it.",
    limits: "COUNT, non-equality correlation, multi-table subqueries. Correct is not faster: our recorded benchmark of this rule was SLOWER (slide 10)." },
];
s = page("Rule-based SQL optimization: rewrite rules 5 to 8", "06  OPTIMIZATION  ·  REWRITE RULES", "purple");
para(s, [T("Pipeline  ", { bold: true, color: P.purple, size: 12 }), T("SQLGlot parsing → rule matching → safety checks → rewrite → MySQL EXPLAIN validation.  ", { size: 12, color: P.muted }), T("Rejected rewrites are never shown. Rules, not AI.", { size: 12, bold: true, color: P.red })], L, 1.2, W, 0.32);
ruleBlock(s, L, 1.6, 5.95, 2.3, R2[0]);
ruleBlock(s, 6.78, 1.6, 5.95, 2.3, R2[1]);
s.addShape(SH.line, { x: 6.69, y: 1.7, w: 0, h: 5.15, line: { color: P.line, width: 0.75 } });
ruleBlock(s, L, 3.98, 5.95, 2.92, R2[2]);
ruleBlock(s, 6.78, 3.98, 5.95, 2.92, R2[3]);
s.addNotes("Rules five to eight, and the safety pipeline. SQLGlot parses the query into a syntax tree, a rule matches its pattern, the rule's own safety checks run with the real column types and collations, the rewrite is applied to a copy, and MySQL has to accept it with EXPLAIN, which does not run it. A rewrite that MySQL rejects is never shown to the user. Rule 5 removes LOWER or UPPER around a column only when the column's collation is case-insensitive, meaning it ends in underscore ci, and the literal is already in that case; otherwise the rewrite would change the result. Rule 6 combines OR conditions on one column into IN; it needs two or more equality terms with literals of the same kind, and the gain can be small. Rule 7 moves a HAVING condition into WHERE when it uses only GROUP BY columns and no aggregate, window function or subquery; aggregate conditions must stay in HAVING. Rule 8 is the most complex: a correlated AVG, MAX, MIN or SUM subquery, correlated only through equalities, becomes a join to a derived table that computes the aggregate once per group. When no inner rows match both forms give NULL, so the outer row is dropped either way; COUNT is not handled. Now the honest part: this is the rule our one recorded benchmark measured, and it came out slower. Source: rewrite_rules.py.");

// ================================================================================================ 7 Index recommendation engine
s = page("Rule-Based Index Recommendation Engine", "07  OPTIMIZATION  ·  INDEXES", "purple");
h2(s, "Recommendation process", L, 1.28, 6.05);
const proc = [
  ["Parse SQL", "SQLGlot tree; each SELECT or subquery is its own scope", 0.34],
  ["WHERE conditions", "equality (=, IN, IS NULL) and range (<, >, BETWEEN, LIKE 'abc%')", 0.34],
  ["JOIN conditions", "column = column links between two tables", 0.34],
  ["GROUP BY columns", "candidates that could avoid a temporary table", 0.34],
  ["ORDER BY columns", "considered only when the query has a LIMIT", 0.34],
  ["Measure selectivity", "read-only COUNT queries: row count, distinct values, rows matched by the query's filters (estimates above 3,000,000 rows)", 0.56],
  ["Inspect existing indexes", "read from the database metadata", 0.34],
  ["Eliminate redundancy", "skip when an index already starts with the same columns", 0.34],
  ["Evaluate size and selectivity", "apply the skip conditions below", 0.34],
  ["Generate", "columns, reasons, estimated benefit, drawbacks, CREATE INDEX text", 0.34],
];
let py = 1.8;
s.addShape(SH.line, { x: L + 0.14, y: 1.9, w: 0, h: 3.45, line: { color: P.line, width: 1.5 } });
proc.forEach((p, i) => {
  dot(s, L, py, 0.28, i + 1, P.purple, 10);
  s.addText([T(p[0] + ".  ", { bold: true, size: 11.5, color: P.ink }), T(p[1], { size: 11.5, color: P.text })], { x: L + 0.42, y: py - 0.02, w: 5.6, h: p[2], fontFace: FONT, valign: "top", margin: [1, 1, 1, 1] });
  py += p[2] + 0.0;
});
h2(s, "Skipped, with a stated reason", L, 5.45, 6.05, P.orange);
bullets(s, [["Fewer than 1,000 rows:", "a scan is cheap, so an index only adds write cost."], ["Equivalent or covering index exists:", "same leading columns."], ["Filter matches more than 20% of rows:", "random lookups cost more than a scan."], ["ORDER BY without LIMIT:", "MySQL must read every row anyway."], ["Conditions no index can serve:", "a function or expression on the column."]], L, 5.85, 6.05, 1.15, { size: 11, space: 1 });
h2(s, "Five rule categories", 7.0, 1.28, 5.73);
table(s, [
  [th("Category"), th("Chosen when")],
  [td("INDEX_FILTER", { bold: true, color: P.purple }), td("One equality or range filter column of a table.")],
  [td("INDEX_JOIN", { bold: true, color: P.purple }), td("One join-key column, only for a table the plan scans repeatedly (inner side of a join).")],
  [td("INDEX_GROUP", { bold: true, color: P.purple }), td("One GROUP BY column, when the plan shows a temporary table or sort.")],
  [td("INDEX_ORDER", { bold: true, color: P.purple }), td("One ORDER BY column, when the query has a LIMIT.")],
  [td("INDEX_COMPOSITE", { bold: true, color: P.purple }), td("2 to 4 columns combining the roles above.")],
], { x: 7.0, y: 1.72, w: 5.73, colW: [1.7, 4.03] });
h2(s, "Column order, benefit and drawbacks", 7.0, 3.82, 5.73);
const lab = (t, c) => T(t + "  ", { bold: true, size: 11, color: c });
para(s, [lab("Order", P.purple), T("equality and join-key columns first, most selective first; then at most one range column; if none, the GROUP BY columns, or the ORDER BY columns when there is a LIMIT. At most 4 columns.", { size: 11, breakLine: true }),
  lab("Benefit (estimate)", P.green), T("rows examined now versus with the index, from the measured selectivity: high at 1% of rows or less, medium at 10% or less, otherwise low.", { size: 11, breakLine: true }),
  lab("Drawbacks", P.orange), T("extra storage; write overhead on every INSERT and DELETE and on UPDATEs of the key columns; a composite index helps only its leftmost columns. It may not help: the optimizer can still scan, and statistics can be stale.", { size: 11 })], 7.0, 4.24, 5.73, 1.7, { space: 4 });
code(s, 7.0, 5.95, 5.73, 0.58, "CREATE INDEX idx_employees_department_id ON employees (department_id);", { tag: "ACTUAL RECOMMENDATION SAVED BY QUERYLENS", edge: P.purple, size: 10 });
para(s, [T("Recommendation ≠ index creation. ", { bold: true, color: P.red, size: 11 }), T("Approving only records the decision; the Index Simulator creates the index after explicit confirmation.", { size: 11 })], 7.0, 6.56, 5.73, 0.44);
s.addNotes("This is the index recommendation logic, from index_candidates.py, index_stats.py and index_recommender.py. Steps one to five turn the query into what each table is asked to do: equality and range conditions, join columns, GROUP BY and ORDER BY columns. Step six measures real selectivity with read-only COUNT queries, one scan per table: the exact row count, the distinct values of each candidate column and how many rows the query's own filters match; above three million rows it falls back to estimates. Step seven reads the existing indexes and step eight drops a candidate when an existing index already starts with the same columns. Step nine applies the skip conditions: fewer than 1,000 rows, an equivalent or covering index, a filter matching more than 20 percent of the rows, an ORDER BY without a LIMIT, and conditions no index can serve. The table lists the five rule categories. Column order: equality columns first, most selective first, then one range column, then GROUP BY or ORDER BY columns, up to four. The benefit is an estimate, high, medium or low from the share of rows matched. Drawbacks: storage and write overhead on INSERT, UPDATE and DELETE. A recommendation may not help, because the optimizer can still scan and statistics can be stale. The CREATE INDEX shown was really recommended for employees.department_id, with 20 distinct values and about 10,000 rows each. A recommendation does not create an index.");

// ================================================================================================ 8 Advisory detection engine
s = page("Advisory detection engine: nine rules", "08  WARNINGS  ·  ADVISORIES", "orange");
TD_SIZE = 11;
const grp = (t) => [td(t, { bold: true, color: P.white, fill: P.orange, colspan: 3, size: 11 })];
const SEV = { high: P.red, medium: P.orange, low: P.slate };
const adv = (name, code, sev, cond, impact) => [td([T(name, { bold: true, color: P.ink, breakLine: true }), T(sev.toUpperCase() + "  ", { bold: true, size: 9.5, color: SEV[sev] }), T(code, { fontFace: MONO, size: 9, color: P.muted })], {}), td(cond), td(impact)];
table(s, [
  [th("Advisory"), th("Detection condition"), th("Performance impact and suggested action")],
  grp("QUERY SHAPE"),
  adv("1  Leading wildcard in LIKE", "ADVICE_LEADING_WILDCARD", "medium", "LIKE on a column whose string pattern starts with % or _.", "A B-tree index needs the start of the value, so every row is checked. Consider FULLTEXT (MATCH ... AGAINST), a reversed-column copy for suffix search, or a prefix pattern 'abc%'."),
  adv("2  NOT IN with a subquery", "ADVICE_NOT_IN_SUBQUERY", "medium", "NOT applied to an IN whose right side is a subquery.", "One NULL in the subquery makes the result empty, and it is often slower. Prefer NOT EXISTS or LEFT JOIN ... IS NULL. Not rewritten automatically: the forms differ when NULLs exist."),
  adv("3  UNION without ALL", "ADVICE_UNION_DISTINCT", "low", "A UNION that removes duplicates (no ALL).", "MySQL must sort or hash the rows to deduplicate. UNION ALL is cheaper if the branches can never overlap; that depends on the data, so it is advice only."),
  adv("4  Large OFFSET", "ADVICE_LARGE_OFFSET", "medium", "An OFFSET (or LIMIT ... OFFSET) of 10,000 or more.", "Skipped rows are read and discarded, so deep pages get slower. Use keyset pagination: WHERE id > last_seen ORDER BY id LIMIT n."),
  grp("JOIN ISSUES"),
  adv("5  Missing JOIN condition", "ADVICE_CARTESIAN_JOIN", "high", "A table in a multi-table SELECT has no column = column equality linking it to another table (in ON, WHERE or USING).", "A cross product: every row is paired with every row, a huge intermediate result. Add the missing join condition if it was not intended."),
  adv("6  Function in JOIN condition", "ADVICE_JOIN_EXPRESSION", "medium", "A function is applied to a column inside JOIN ... ON.", "An index on that column cannot be used to match rows. Compare the bare columns, or store the value in an indexed column."),
  adv("7  JOIN columns of different types", "ADVICE_JOIN_TYPE_MISMATCH", "high", "An ON equality compares columns of different type families (text, number, date).", "MySQL converts one side for every row, which usually prevents index use. Make both columns the same type."),
  grp("EXECUTION PLAN ISSUES  (read the real EXPLAIN plan)"),
  adv("8  JOIN without a usable index", "ADVICE_JOIN_NEEDS_INDEX", "high", "The plan joins a table using a join buffer.", "No index serves the join column, so rows are matched by repeated scanning. See the index recommendations."),
  adv("9  Full table scan to apply a filter", "ADVICE_SCAN_NEEDS_INDEX", "medium", "The plan shows access type ALL for about 10,000 or more rows (rows x loops), with a filter condition.", "MySQL reads many rows and discards most of them. If the filter is selective, an index may help; see the index recommendations."),
], { x: L, y: 1.28, w: W, colW: [2.85, 3.65, 5.63], margin: [2, 6, 2, 6] });
para(s, [T("Advisories warn; they do not rewrite. ", { bold: true, color: P.orange, size: 12 }), T("None of the nine changes the SQL. They explain a risk and tell the developer what to investigate.", { size: 12 })], L, 6.62, W, 0.36);
s.addNotes("There are nine advisory rules in advisories.py. An advisory is a warning with no safe automatic rewrite; it never changes the query, which is the difference from the eight rewrite rules. Query shape: a LIKE pattern that starts with a wildcard cannot use a B-tree index; NOT IN with a subquery returns nothing if the subquery produces one NULL, so NOT EXISTS is usually the fix, but QueryLens does not rewrite it because the two forms differ when NULLs are present; UNION without ALL sorts or hashes to remove duplicates; and an OFFSET of 10,000 or more reads and discards every skipped row. Join issues: a table with no join condition produces a cross product; a function in a join condition stops an index being used; and joining columns of different types makes MySQL convert one side for every row. Execution plan issues read the real EXPLAIN output: a join that uses a join buffer, meaning no usable index, and a full scan of about 10,000 rows or more with a filter. The severity shown under each name, high, medium or low, is the one assigned in the code.");

// ================================================================================================ 9 Equivalence checking
s = page("Query equivalence checking", "09  VERIFICATION", "green");
hflow(s, [["Execute original", "read-only, 10-second limit, at most 20,000 rows", P.green], ["Execute rewrite", "under the same limits", P.green], ["Compare column names", "they must match (case ignored)", P.green], ["Compare rows", "as a multiset: same rows, any order", P.green], ["Consider ORDER BY", "order compared and reported; a different order is noted, not a mismatch", P.green]],
  L, 1.4, W, { h: 1.05, d: 0.4, nsize: 12.5, dsize2: 11.5 });
h2(s, "Three outcomes", L, 3.05, W, P.green);
[["VERIFIED", P.green, "Same columns and same rows on the current data.", "Reported as identical results as of that time. The rewrite can be approved and benchmarked."],
 ["MISMATCH", P.red, "Different columns or different rows.", "The answer shows example rows that differ. The rewrite is not verified."],
 ["INCONCLUSIVE", P.orange, "A query hit the 10-second limit, or a result has more than 20,000 rows.", "Nothing is marked verified or approved. The time limit is never raised; use a stricter filter."]].forEach((o, i) => {
  const x = L + i * 4.1;
  s.addShape(SH.rect, { x, y: 3.5, w: 3.95, h: 0.06, fill: { color: o[1] }, line: { color: o[1], width: 0 } });
  s.addText([T(o[0], { bold: true, size: 15, color: o[1], breakLine: true, paraSpaceAfter: 3 }), T(o[2], { bold: true, size: 11.5, color: P.ink, breakLine: true, paraSpaceAfter: 3 }), T(o[3], { size: 11.5, color: P.text })], { x, y: 3.62, w: 3.95, h: 1.4, fontFace: FONT, valign: "top", margin: [1, 1, 1, 1] });
});
h2(s, "Why this is not a mathematical proof", L, 5.1, 6.0, P.red);
para(s, "Both queries are compared on the data in the tables right now. Agreement here does not show they agree for every possible database state, such as other values, NULL patterns or ties in a sort. QueryLens says \"identical results on the data as of that time\", never \"proven\".", L, 5.5, 6.0, 1.1, { size: 11.5 });
h2(s, "Why it matters", 6.9, 5.1, 5.83, P.green);
para(s, "A faster query that returns different rows is not an optimization. Equivalence is checked first, and the benchmark is offered only for a rewrite that is approved and verified.", 6.9, 5.5, 5.83, 0.8, { size: 11.5 });
const eq = picture(s, "shot_rewrite_card.png", 6.9, 6.2, 5.83, 0.6, "A saved rewrite marked Approved and Same results verified");
caption(s, "Real screenshot: the correlated-subquery rewrite, \"Approved\" and \"Same results verified\".", 6.9, 6.2 + eq.h + 0.03, 5.83, 0.22);
s.addNotes("Before measuring anything QueryLens checks that the rewrite returns the same rows, because a faster query that gives different answers is not an optimization. The user presses Check equivalence and confirms. QueryLens executes the original query and the rewritten query, both read-only, with the ten second limit and at most 20,000 rows each. The column names must match. The rows are compared as a multiset. If the query has an ORDER BY, the row order is also compared and reported, but a different order is not a mismatch because it is only expected when the sort has ties. The three outcomes follow. Verified means the same columns and rows on the current data. Mismatch means different columns or rows, with examples. Inconclusive means a timeout or more than 20,000 rows, so nothing is marked verified and the time limit is deliberately not raised. The red heading is the limitation: this is a check on the current data, not a mathematical proof for every possible database state. The screenshot is real: the saved correlated-subquery rewrite, Approved and Same results verified. Source: optimization_service.py.");

// ================================================================================================ 10 Performance benchmarking
s = page("Performance benchmarking", "10  VERIFICATION  ·  MEASUREMENT", "green");
s.addText([T("30.8 ms", { size: 38, bold: true, color: P.blue }), T("   original      ", { size: 14, color: P.muted }), T("156 ms", { size: 38, bold: true, color: P.orangeBar }), T("   rewrite      ", { size: 14, color: P.muted }), T("SLOWER", { size: 38, bold: true, color: P.red })], { x: L, y: 1.28, w: 9.5, h: 0.75, fontFace: FONT, valign: "middle", margin: 0 });
para(s, [T("Recorded in the application: correlated-subquery rewrite, average of 5 measured runs each, about 407.6% slower. Kept as recorded, not replaced by a better example.", { size: 11.5, color: P.muted })], L, 2.07, W, 0.3);
s.addShape(SH.line, { x: L, y: 2.45, w: W, h: 0, line: { color: P.red, width: 1.5 } });
s.addChart(pres.charts.BAR, [
  { name: "Original query", labels: ["Original query", "Rewritten query"], values: [30.8, 0] },
  { name: "Rewritten query", labels: ["Original query", "Rewritten query"], values: [0, 156] },
], {
  x: L, y: 2.6, w: 5.9, h: 3.2, barDir: "col", barGrouping: "stacked", chartColors: [P.blue, P.orangeBar], barGapWidthPct: 55,
  showValue: true, dataLabelFormatCode: 'General" ms";;', dataLabelFontSize: 14, dataLabelFontBold: true, dataLabelColor: P.ink, dataLabelPosition: "inEnd",
  catAxisLabelFontSize: 12.5, catAxisLabelColor: P.text, valAxisLabelFontSize: 10.5, valAxisLabelColor: P.muted, valAxisMaxVal: 180, valAxisMinVal: 0, valAxisMajorUnit: 30,
  valGridLine: { color: "E2E8F0", size: 0.5 }, catGridLine: { style: "none" }, showLegend: false,
  showValAxisTitle: true, valAxisTitle: "Average time of 5 measured runs (ms)", valAxisTitleFontSize: 10.5, valAxisTitleColor: P.muted,
});
h2(s, "Why a correct rewrite can be slower", L, 5.88, 5.9, P.orange, 13.5);
para(s, "MySQL has to build and join a grouped derived table, which can cost more than re-evaluating the subquery when the optimizer already handles the original well. A rule being correct says nothing about speed: only measurement does.", L, 6.27, 5.9, 0.75, { size: 11 });
h2(s, "Methodology", 6.85, 2.6, 5.88, P.green, 13.5);
numbered(s, [["Warm-up", "one run of each query is discarded."], ["Measured runs", "3 to 20 (default 5), alternating original and rewrite so caching helps both equally."], ["Time limit", "the benchmark stops after 60 seconds."], ["Timing", "wall-clock milliseconds, including fetching every row."]], 6.85, 3.0, 5.88, 1.5, { size: 11.5, space: 3, numColor: P.green });
h2(s, "Verdict rules", 6.85, 4.3, 5.88, P.green, 13.5);
table(s, [
  [th("Verdict"), th("Condition")],
  [td("Faster / Slower", { bold: true, color: P.green }), td("Difference of the averages exceeds 2.5 standard errors AND is at least 5% of the original average.")],
  [td("No clear difference", { bold: true, color: P.orange }), td("The thresholds are not both satisfied. Never reported as an improvement.")],
  [td("Not enough data", { bold: true, color: P.slate }), td("Too few usable measurements to judge.")],
], { x: 6.85, y: 4.7, w: 5.88, colW: [1.7, 4.18], margin: [2, 6, 2, 6] });
const bp = picture(s, "crops/bench_runs.png", 6.85, 6.07, 1.7, 0.93, "Time of each measured run");
para(s, [T("Real per-run chart: ", { bold: true, size: 10.5, color: P.ink }), T("every measured run of the rewrite is slower than every run of the original.", { size: 10.5 })], 8.7, 6.15, 4.03, 0.8, { size: 10.5 });
s.addNotes("This is the most important slide for honesty. The headline is the recorded result: for the correlated-subquery rewrite the original query averaged 30.8 milliseconds and the rewritten query averaged 156 milliseconds over 5 measured runs, and the verdict is Slower, about 407.6 percent slower by the application's own calculation. The chart plots only those two recorded averages. Methodology: one warm-up run of each query is discarded; then three to twenty measured runs, five by default, alternating between the original and the rewrite so caching and other load affect both equally; the benchmark stops after 60 seconds; and times are wall-clock milliseconds including fetching every row. The verdict compares the two averages with their standard error. It says Faster or Slower only if the difference exceeds 2.5 standard errors and is at least 5 percent of the original average. Otherwise the result is No clear difference, or Not enough data if there are too few usable runs. Those thresholds are design choices of this project. The small screenshot is the application's own per-run chart: every measured run of the rewrite is above the original. We did not replace this with a better-looking example. A correct rewrite can still be slower, and only measurement shows it. Sources: benchmark_service.py, benchmark_stats.py.");

// ================================================================================================ 11 Index Impact Simulator
s = page("Index Impact Simulator", "11  VERIFICATION  ·  INDEX SIMULATOR", "green");
para(s, [T("● ", { size: 11, color: P.orange }), T("gates before any change   ", { size: 11, color: P.muted }), T("● ", { size: 11, color: P.red }), T("the only DDL   ", { size: 11, color: P.muted }), T("● ", { size: 11, color: P.green }), T("measure and decide   ", { size: 11, color: P.muted }), T("● ", { size: 11, color: P.slate }), T("optional", { size: 11, color: P.muted })], L, 1.22, 8.05, 0.28);
TD_SIZE = 10.5;
const stp = (n, color) => td(String(n), { bold: true, color, size: 12 });
table(s, [
  [th("#"), th("Step"), th("What QueryLens does"), th("Safety gate")],
  [stp(1, P.orange), td("Approved recommendation check", { bold: true }), td("Only a recommendation with status APPROVED is accepted."), td("Not approved: refused, no DDL.")],
  [stp(2, P.orange), td("Existing index check", { bold: true }), td("The table and columns exist, the name is free, no index already starts with the same columns."), td("Any conflict: refused.")],
  [stp(3, P.orange), td("Table-size restriction", { bold: true }), td("InnoDB only, at most 5,000,000 estimated rows and 16 index columns."), td("Larger: refused.")],
  [stp(4, P.orange), td("Baseline measurement", { bold: true }), td("Runs the query several times first and records the plan and results."), td("If it fails, no index is created.")],
  [stp(5, P.orange), td("User confirmation", { bold: true }), td("A dialog shows the exact CREATE INDEX statement; the request must carry the confirmation."), td("No confirmation, no DDL.")],
  [stp(6, P.red), td("CREATE INDEX", { bold: true }), td("Built on the server from the stored recommendation, on a dedicated short-lived connection."), td("Online only (see right).")],
  [stp(7, P.green), td("Post-index measurement", { bold: true }), td("Same query and runs; the plan after the index is recorded."), td("If it fails, the index stays and the user is told.")],
  [stp(8, P.green), td("Same-result verification", { bold: true }), td("Compares row counts and results before and after (up to 20,000 rows)."), td("Different: no speed claim.")],
  [stp(9, P.green), td("Performance verdict", { bold: true }), td("Same statistical rules as the benchmark."), td("Faster, slower, no clear difference or not enough data.")],
  [stp(10, P.slate), td("Optional DROP INDEX", { bold: true }), td("After its own confirmation; only for an index QueryLens created, with the same columns."), td("Never automatic.")],
], { x: L, y: 1.55, w: 8.05, colW: [0.42, 1.95, 3.68, 2.0], margin: [2, 5, 2, 5] });
TD_SIZE = 11;
const sim = picture(s, "crops/idx_reco_bottom.png", L, 6.2, 5.0, 0.62, "A saved index recommendation: CREATE INDEX statement and the text Not simulated yet");
para(s, [T("Real screenshot (cropped): ", { bold: true, size: 10.5, color: P.ink }), T("saved recommendation, status Proposed, not simulated yet.", { size: 10.5 })], 5.75, 6.2, 2.9, 0.62, { size: 10.5 });
h2(s, "Online-only statements", 8.95, 1.28, 3.78, P.green, 14);
code(s, 8.95, 1.72, 3.78, 1.0, "CREATE INDEX `idx_name` ON `t` (`c1`, `c2`)\n  ALGORITHM=INPLACE LOCK=NONE\nDROP INDEX `idx_name` ON `t`\n  ALGORITHM=INPLACE LOCK=NONE", { tag: "THE ONLY TWO STATEMENT SHAPES", edge: P.green, size: 9.5 });
para(s, "INPLACE with LOCK=NONE builds the index online. If MySQL cannot do that without blocking writes, it refuses and nothing changes.", 8.95, 2.8, 3.78, 0.8, { size: 11 });
h2(s, "Safety", 8.95, 3.65, 3.78, P.green, 14);
bullets(s, ["Only CREATE INDEX and DROP INDEX statement shapes exist.", "The browser never sends SQL; the user confirms the exact statement.", "Only an index created by QueryLens can be dropped.", "QueryLens never drops an index automatically."], 8.95, 4.05, 3.78, 1.5, { size: 11, space: 2 });
h2(s, "Limitations", 8.95, 5.35, 3.78, P.orange, 14);
bullets(s, ["Write overhead is not measured.", "Disk space is not measured.", "Before and after cannot be interleaved, so the evidence is weaker than a rewrite benchmark."], 8.95, 5.75, 3.78, 0.85, { size: 11, space: 1 });
para(s, [T("No speed-up is claimed. ", { bold: true, color: P.red, size: 11 }), T("No index simulation result is saved in the captured history.", { size: 11 })], 8.95, 6.62, 3.78, 0.4);
s.addNotes("The Index Simulator is the only part of QueryLens that changes a database, and it is heavily gated. The colours in the table show the phases: orange rows are gates before any change, the red row is the only DDL, green rows measure and decide, and the grey row is optional. Walk down the table. It first checks the recommendation is approved; then that the table and columns exist, the index name is free and no index already starts with the same columns; then that the table is InnoDB with at most 5,000,000 estimated rows. It measures a baseline by running the query several times, and if that fails no index is created. The user then confirms a dialog showing the exact statement. QueryLens builds the index on the server from the stored recommendation, with ALGORITHM=INPLACE and LOCK=NONE, so MySQL refuses rather than blocking writes. It measures again, checks the results are the same, and gives a verdict with the same statistical rules as the benchmark. The user can then drop the index; only an index created by QueryLens can be dropped, and QueryLens never drops one automatically. The code can issue only two statement shapes, shown top right. Limitations, stated honestly: write overhead and disk space are not measured, and before and after cannot be interleaved. The screenshot is a real saved recommendation. No index simulation result is saved in the history captured for this presentation, so we do not claim an index speed-up. Sources: simulator_service.py, index_ddl.py, docs/user-guide.md.");

// ================================================================================================ 12 Dashboard, history, slow queries
s = page("Dashboard, query history and slow queries", "12  MONITORING", "slate");
const dc = picture(s, "crops/dash_cards_row.png", L, 1.32, W, 1.7, "Dashboard cards: 13 queries analyzed, 53.4 ms average, 0 slow queries, 18 recommendations, 0 successful optimizations");
caption(s, "Real screenshot: the Dashboard at capture time (2026-11-03): 13 queries analyzed, 1 with a measured time (53.4 ms), 0 slow queries, 18 recommendations (12 index, 6 rewrite), 0 successful optimizations.", L, 1.32 + dc.h + 0.05, W, 0.3);
const cx = [L, 4.75, 8.9], cwid = 3.83, cy = 3.5;
h2(s, "Dashboard", cx[0], cy, cwid);
para(s, [T("Summarizes the saved history: ", { size: 11.5 }), T("queries analyzed", { bold: true, size: 11.5 }), T(" and how many have a measured time; ", { size: 11.5 }), T("average and slowest execution time", { bold: true, size: 11.5 }), T("; ", { size: 11.5 }), T("slow queries", { bold: true, size: 11.5 }), T(" above the threshold; ", { size: 11.5 }), T("recommendations", { bold: true, size: 11.5 }), T(" by kind; ", { size: 11.5 }), T("benchmark results", { bold: true, size: 11.5 }), T(" by verdict; and ", { size: 11.5 }), T("successful optimizations", { bold: true, size: 11.5 }), T(": only a result that is clearly Faster counts.", { size: 11.5 })], cx[0], cy + 0.45, cwid, 2.6);
h2(s, "Query History", cx[1], cy, cwid);
para(s, "Every analyzed query with its parsed structure and saved execution-plan facts, the recommendations generated for it, your approve or reject decisions, and its benchmark or simulation results. The list can be searched, filtered by query type, database and measured time, sorted, and any analysis can be reopened.", cx[1], cy + 0.45, cwid, 2.6, { size: 11.5 });
h2(s, "Slow Queries", cx[2], cy, cwid, P.orange);
para(s, "Slow = latest measured time above the threshold: 500 ms by default, editable, stored in QueryLens settings. A query stopped by the 10 s limit is shown as \"at least\". Possible causes (full table scan, function on a column, correlated subquery and others) come from the saved plan and SQL text: possibilities, not a diagnosis. Re-measure runs the query once after confirmation.", cx[2], cy + 0.45, cwid, 2.05, { size: 11.5 });
const st = picture(s, "crops/slow_threshold.png", cx[2], 6.08, 1.9, 0.55, "Slow Queries threshold setting: 500 ms");
caption(s, "Real screenshot: the threshold.", cx[2] + 2.0, 6.2, 1.83);
s.addShape(SH.rect, { x: L, y: 6.7, w: 0.06, h: 0.28, fill: { color: P.slate }, line: { color: P.slate, width: 0 } });
para(s, [T("Source of all three pages: ", { bold: true, size: 11.5, color: P.slate }), T("the metadata database querylens_meta. Nothing on them is typed in.", { size: 11.5 })], L + 0.15, 6.68, 8, 0.32, { valign: "middle" });
s.addNotes("Everything the user does is remembered in QueryLens's own metadata database, querylens_meta: queries with their plan facts, every suggestion with its decision, every benchmark or simulation, and the settings. All three pages read from there; nothing on them is typed in. The Dashboard summarizes the saved history. The screenshot shows the numbers at capture time on 3 November 2026: 13 saved queries, only one with a measured time, 53.4 milliseconds, run in the editor; no slow queries; 18 recommendations, 12 index and 6 rewrite; and one benchmark, which is Slower, so successful optimizations is zero. A rewrite or index counts as successful only when its latest result is clearly Faster. Query History keeps each query with its plans, recommendations, decisions and benchmark results and lets you reopen the analysis. Slow Queries uses a threshold stored in QueryLens settings, 500 milliseconds by default; a query is slow when its latest measured time is above it. The causes shown are possibilities from the saved plan, and Re-measure runs the query once after a confirmation. At the default threshold the list is empty because the only measured query took about 53 milliseconds. This is not the MySQL slow query log. Sources: docs/user-guide.md, dashboard_service.py, slow_query_service.py.");

// ================================================================================================ 13 Testing, results, limitations, future scope
s = page("Testing, results, limitations and future scope", "13  TESTING  ·  RESULTS", "green");
[["609", "backend tests collected", "pytest"], ["246", "frontend tests passed", "Vitest"], ["95%", "backend line coverage", "as reported in the project test report"], ["OK", "production build", "successful"]].forEach((b, i) => {
  const x = L + i * 3.05;
  s.addText([T(b[0], { size: 40, bold: true, color: P.green, breakLine: true }), T(b[1], { size: 12.5, bold: true, color: P.ink, breakLine: true }), T(b[2], { size: 10.5, color: P.muted })], { x, y: 1.28, w: 2.85, h: 1.35, fontFace: FONT, valign: "top", margin: 0 });
  if (i < 3) s.addShape(SH.line, { x: x + 2.9, y: 1.4, w: 0, h: 1.1, line: { color: P.line, width: 1 } });
});
s.addShape(SH.line, { x: L, y: 2.75, w: W, h: 0, line: { color: P.line, width: 0.75 } });
const cols = [
  ["What the tests validate", P.green, [["Read-only SELECT:", "non-SELECT statements are refused on every SQL route."], ["Connection validation:", "routes that touch the database refuse without a session."], ["Password protection:", "never in a response, failed-login message or saved row."], ["Optimization handling:", "rejected rewrites are never shown; an inconclusive check verifies nothing."], ["Benchmark verdicts:", "a slower result stays Slower."]], 11],
  ["Implemented results", P.purple, ["Complete SQL analysis workflow, 11 pages", "8 rewrite rules", "9 advisory rules", "5 index rule categories", "Equivalence checking", "Statistical benchmarking", "Index Impact Simulator"], 11.5],
  ["Limitations", P.orange, ["One machine and one dataset", "Only eight rewrite rules", "Equivalence is checked, not mathematically proven", "Index write cost (and disk space) is not measured", "MySQL 8 only; one SELECT at a time", "No authentication", "No browser automation or load testing; tests do not show that any query is faster"], 11],
  ["Future work (not implemented)", P.slate, ["Additional rewrite rules", "Index write-cost measurement", "Browser automation", "Authentication", "More database support", "Larger and more varied benchmarks"], 11.5],
];
cols.forEach((c, i) => {
  const x = L + i * 3.05;
  h2(s, c[0], x, 2.9, 2.85, c[1], 13.5);
  bullets(s, c[2], x, 3.35, 2.85, 2.8, { size: c[3], space: 4 });
});
s.addShape(SH.line, { x: L + 3 * 3.05 - 0.1, y: 2.95, w: 0, h: 3.2, line: { color: P.red, width: 1, dashType: "dash" } });
s.addShape(SH.rect, { x: L, y: 6.3, w: W, h: 0.62, fill: { color: P.ink }, line: { color: P.ink, width: 0 } });
[["ANALYZE", "5B9BFF", "how MySQL executes a query"], ["OPTIMIZE", "B79BFF", "with explicit, readable rules"], ["VALIDATE", "4FD1A1", "by equivalence checking and measurement"]].forEach((r, i) => {
  s.addText([T(r[0] + "  ", { bold: true, size: 14, color: r[1], charSpacing: 1 }), T(r[2], { size: 11.5, color: P.onDark })], { x: L + 0.25 + i * 4.0, y: 6.3, w: 3.9, h: 0.62, fontFace: FONT, valign: "middle", margin: 0 });
});
s.addNotes("Testing statistics: 609 backend tests were collected with pytest and 246 frontend tests passed with Vitest, and the production build succeeded; these were re-checked on 26 November 2026. The 95 percent backend line coverage is as reported in the project's test report, docs/phase13-test-report.md, measured on 3 November 2026. What the tests validate: non-SELECT statements are refused on every route that takes SQL; routes that touch the database refuse without a session; the password appears in no response, failed-login message or saved row; rejected rewrites are never shown and an inconclusive equivalence check verifies nothing; and a slower benchmark stays labelled Slower. The implemented results are the full analysis workflow over 11 pages, eight rewrite rules, nine advisories, five index rule categories, equivalence checking, statistical benchmarking and the Index Simulator. Limitations: one machine and one dataset, only eight rewrite rules, equivalence is checked and not proven, index write cost and disk space are not measured, MySQL 8 only, one SELECT at a time, no authentication, no browser automation or load testing, and the tests do not show that any query is faster. The right-hand column, after the dashed line, is future work only: none of it is implemented. The dark band states the project's contribution: analyze, optimize, validate.");

// ================================================================================================ 14 Thank you
s = pres.addSlide({ masterName: "TITLE_DARK" });
slideNo += 1;
s.addShape(SH.rect, { x: 0, y: 6.3, w: 13.333, h: 1.2, fill: { color: "0F2547" }, line: { color: "0F2547", width: 0 } });
s.addShape(SH.rect, { x: 0, y: 6.3, w: 13.333, h: 0.05, fill: { color: P.blue }, line: { color: P.blue, width: 0 } });
s.addText("Thank You!", { placeholder: "title" });
s.addText("Questions and Answers", { x: 0.7, y: 1.95, w: 8, h: 0.7, fontFace: FONT, fontSize: 34, bold: true, color: "8FB3F2", margin: 0 });
s.addText("QueryLens: SQL Query Performance Analyzer and Optimization System", { x: 0.7, y: 2.9, w: 8, h: 0.9, fontFace: FONT, fontSize: 20, color: P.onDark, margin: 0, valign: "top" });
s.addShape(SH.line, { x: 8.9, y: 1.0, w: 0, h: 4.4, line: { color: "334A6E", width: 1 } });
s.addText("PROJECT TEAM", { x: 9.3, y: 0.95, w: 3.5, h: 0.3, fontFace: FONT, fontSize: 11, bold: true, color: "8FB3F2", margin: 0, charSpacing: 4 });
[["V Sriyans", "124AD0046"], ["Ch Mohith", "124AD0028"], ["B Ranjith", "124AD0037"]].forEach((m, i) => {
  const y = 1.5 + i * 1.35;
  s.addText(m[0], { x: 9.3, y, w: 3.6, h: 0.55, fontFace: FONT, fontSize: 26, bold: true, color: P.white, valign: "middle", margin: 0 });
  s.addText(m[1], { x: 9.3, y: y + 0.58, w: 3.6, h: 0.36, fontFace: MONO, fontSize: 16, color: "8FB3F2", valign: "middle", margin: 0 });
  if (i < 2) s.addShape(SH.line, { x: 9.3, y: y + 1.15, w: 3.3, h: 0, line: { color: "334A6E", width: 0.75 } });
});
s.addText([T("ANALYZE", { bold: true, color: "5B9BFF" }), T("   →   ", { color: P.onDark }), T("OPTIMIZE", { bold: true, color: "B79BFF" }), T("   →   ", { color: P.onDark }), T("VALIDATE", { bold: true, color: "4FD1A1" })], { x: 0.7, y: 6.5, w: 8, h: 0.8, fontFace: FONT, fontSize: 20, charSpacing: 3, margin: 0, valign: "middle" });
s.addText("B.Tech DBMS Project", { x: 9.3, y: 6.5, w: 3.6, h: 0.8, fontFace: FONT, fontSize: 13, color: P.onDark, margin: 0, valign: "middle" });
s.addNotes("Thank the audience and invite questions. Likely questions and short answers. Is it AI? No: it uses fixed rules written in Python, with no language model or external API. Where is the password stored? Nowhere: it is used once and held only in server memory, and the browser gets a session token. Can it change my data? Only the Index Simulator can, after approval and an exact-statement confirmation, and it can drop only what it created. Why was the rewrite slower? The benchmark measured it on this data and machine; the rule is logically correct, but correct does not mean faster, and QueryLens reports the measurement. Does every recommendation improve performance? No: recommendations are suggestions with estimated benefits, and only a measurement shows the effect. Is equivalence proven? No, it is checked on the current data.");

if (slideNo !== TOTAL) throw new Error(`Expected ${TOTAL} slides, built ${slideNo}`);

(async () => {
  const out = path.join(__dirname, "QueryLens_Project_Presentation.pptx");
  await pres.writeFile({ fileName: out });
  console.log("wrote", out, "with", slideNo, "slides");
})();
