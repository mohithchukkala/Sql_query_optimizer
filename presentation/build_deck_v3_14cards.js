// Builds QueryLens_Project_Presentation.pptx: exactly 14 slides (1 introduction, 12 content, 1 thank you), editable, speaker notes on every slide.
// Tooling only (not part of the application). Needs pptxgenjs installed outside the project:  npm install -g pptxgenjs
// Run from this folder:  NODE_PATH="$(npm root -g)" node build_deck.js
// Every technical statement comes from the repository: backend/app/optimizers/*.py, backend/app/services/*.py, docs/*.md, README.md.
// The SQL before/after examples were produced by running the real rewrite rules (see SOURCES.md). Screenshots in images/ are real
// captures of the running application. Nothing is invented; illustrations are labelled as illustrations.
const path = require("path");
const fs = require("fs");
const pptxgen = require("pptxgenjs");

// ------------------------------------------------------------------------------------------------ design system
const FONT = "Calibri";
const MONO = "Consolas";
// Blue = SQL analysis. Purple = optimization. Green = verification and successful results.
// Orange/red = warnings and regressions. Slate = metadata and storage.
const P = {
  ink: "0B1B34", text: "1F2937", muted: "5B6B82", line: "D5DCE6", soft: "F5F7FB", white: "FFFFFF",
  blue: "1D5FD1", blueL: "E8F0FD", purple: "6D3FC8", purpleL: "F0EAFC", green: "12805C", greenL: "E6F5EE",
  orange: "C2410C", orangeL: "FDEEE3", red: "B42318", redL: "FDECEA", slate: "475569", slateL: "EEF1F6",
  code: "F6F8FB", onDark: "C7D2E6",
};
const TONE = {
  blue: [P.blue, P.blueL], purple: [P.purple, P.purpleL], green: [P.green, P.greenL],
  orange: [P.orange, P.orangeL], red: [P.red, P.redL], slate: [P.slate, P.slateL],
};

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

pres.defineSlideMaster({
  title: "TITLE_DARK", background: { color: P.ink },
  objects: [{ placeholder: { options: { name: "title", type: "title", x: 0.7, y: 1.0, w: 7.4, h: 1.05, fontFace: FONT, fontSize: 56, bold: true, color: P.white, align: "left", valign: "middle", margin: 0 }, text: "" } }],
});
pres.defineSlideMaster({
  title: "CONTENT", background: { color: P.white },
  objects: [
    { placeholder: { options: { name: "title", type: "title", x: 0.5, y: 0.58, w: 12.3, h: 0.6, fontFace: FONT, fontSize: 28, bold: true, color: P.ink, align: "left", valign: "middle", margin: 0 }, text: "" } },
    { line: { x: 0.5, y: 7.0, w: 12.33, h: 0, line: { color: P.line, width: 0.75 } } },
    { text: { text: "QueryLens  |  SQL Query Performance Analyzer and Optimization System  |  B.Tech DBMS project", options: { x: 0.5, y: 7.06, w: 10.5, h: 0.3, fontFace: FONT, fontSize: 10.5, color: P.muted, margin: 0 } } },
  ],
  slideNumber: { x: 12.0, y: 7.06, w: 0.83, h: 0.3, fontFace: FONT, fontSize: 10.5, color: P.muted, align: "right" },
});

// ------------------------------------------------------------------------------------------------ helpers
let slideNo = 0;
function content(title, chipText, tone) {
  const s = pres.addSlide({ masterName: "CONTENT" });
  slideNo += 1;
  const [c] = TONE[tone];
  const cw = 0.16 + chipText.length * 0.092;
  s.addText(title, { placeholder: "title" });
  s.addShape(SH.roundRect, { x: 0.5, y: 0.28, w: cw, h: 0.26, fill: { color: c }, line: { color: c, width: 0 }, rectRadius: 0.05, objectName: "Section tag" });
  s.addText(chipText, { x: 0.5, y: 0.28, w: cw, h: 0.26, fontFace: FONT, fontSize: 10, bold: true, color: P.white, align: "center", valign: "middle", margin: 0, charSpacing: 1, objectName: "Section tag text" });
  return s;
}
const T = (text, o = {}) => ({ text, options: o });

// A tinted card with a coloured left edge. head and body are optional.
function card(s, x, y, w, h, head, body, tone, o = {}) {
  const [c, l] = TONE[tone];
  s.addShape(SH.roundRect, { x, y, w, h, fill: { color: o.fill ?? l }, line: { color: o.border ?? P.line, width: 0.75 }, rectRadius: 0.05, objectName: `Card ${head ?? ""}` });
  s.addShape(SH.rect, { x, y: y + 0.06, w: 0.07, h: h - 0.12, fill: { color: c }, line: { color: c, width: 0 }, objectName: "Card edge" });
  const runs = [];
  if (head) runs.push(T(head, { bold: true, fontSize: o.headSize ?? 14, color: o.headColor ?? c, breakLine: !!body }));
  if (body) runs.push(T(body, { fontSize: o.size ?? 12, color: P.text }));
  s.addText(runs, { x: x + 0.17, y: y + 0.03, w: w - 0.25, h: h - 0.06, fontFace: FONT, valign: o.valign ?? "top", margin: [2, 2, 2, 2], paraSpaceAfter: o.space ?? 2, objectName: `Card text ${head ?? ""}` });
}

// A card whose body is a list of bold-lead-in lines: items = [[lead, text], ...] or plain strings.
function listCard(s, x, y, w, h, head, items, tone, o = {}) {
  const [c, l] = TONE[tone];
  s.addShape(SH.roundRect, { x, y, w, h, fill: { color: o.fill ?? l }, line: { color: P.line, width: 0.75 }, rectRadius: 0.05, objectName: `Card ${head}` });
  s.addShape(SH.rect, { x, y: y + 0.06, w: 0.07, h: h - 0.12, fill: { color: c }, line: { color: c, width: 0 } });
  const runs = [T(head, { bold: true, fontSize: o.headSize ?? 14, color: c, breakLine: true, paraSpaceAfter: 4 })];
  items.forEach((it, i) => {
    const last = i === items.length - 1;
    if (typeof it === "string") runs.push(T(it, { fontSize: o.size ?? 11, color: P.text, bullet: { indent: 11 }, breakLine: !last, paraSpaceAfter: o.space ?? 3 }));
    else {
      runs.push(T(it[0] + " ", { fontSize: o.size ?? 11, bold: true, color: it[2] ?? P.ink, bullet: { indent: 11 } }));
      runs.push(T(it[1], { fontSize: o.size ?? 11, color: P.text, breakLine: !last, paraSpaceAfter: o.space ?? 3 }));
    }
  });
  s.addText(runs, { x: x + 0.17, y: y + 0.04, w: w - 0.25, h: h - 0.08, fontFace: FONT, valign: "top", margin: [2, 2, 2, 2], objectName: `List ${head}` });
}

// Plain bullet list.
function bullets(s, items, x, y, w, h, o = {}) {
  const runs = items.map((t, i) => T(t, { bullet: { indent: 14 }, breakLine: i < items.length - 1, paraSpaceAfter: o.space ?? 5 }));
  s.addText(runs, { x, y, w, h, fontFace: FONT, fontSize: o.size ?? 13, color: P.text, valign: "top", margin: [2, 2, 2, 2], objectName: "Bullets" });
}

function arrow(s, x1, y1, x2, y2, color = P.slate, width = 2) {
  s.addShape(SH.line, { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1) || 0.001, h: Math.abs(y2 - y1) || 0.001, flipH: x2 < x1, flipV: y2 < y1, line: { color, width, endArrowType: "triangle" }, objectName: "Arrow" });
}
function circle(s, x, y, d, label, tone, size = 12) {
  const [c] = TONE[tone];
  s.addShape(SH.ellipse, { x, y, w: d, h: d, fill: { color: c }, line: { color: c, width: 0 }, objectName: "Step marker" });
  s.addText(String(label), { x, y, w: d, h: d, fontFace: FONT, fontSize: size, bold: true, color: P.white, align: "center", valign: "middle", margin: 0 });
}
function label(s, text, x, y, w, color = P.ink, size = 14) {
  s.addText(text, { x, y, w, h: 0.3, fontFace: FONT, fontSize: size, bold: true, color, margin: 0, valign: "middle" });
}
function picture(s, file, x, y, maxW, maxH, alt) {
  const p = img(file); const d = fit(p, maxW, maxH);
  s.addImage({ path: p, x, y, w: d.w, h: d.h, altText: alt });
  s.addShape(SH.rect, { x, y, w: d.w, h: d.h, line: { color: "B8C2D1", width: 1 }, objectName: "Screenshot frame" });
  return d;
}
function caption(s, text, x, y, w, h = 0.28, color = P.muted) {
  s.addText(text, { x, y, w, h, fontFace: FONT, fontSize: 10.5, italic: true, color, margin: 0, valign: "top", objectName: "Caption" });
}
function pill(s, x, y, w, text, tone, o = {}) {
  const [c, l] = TONE[tone];
  s.addShape(SH.roundRect, { x, y, w, h: o.h ?? 0.3, fill: { color: o.solid ? c : l }, line: { color: c, width: 1 }, rectRadius: 0.12, objectName: "Pill" });
  s.addText(text, { x, y, w, h: o.h ?? 0.3, fontFace: FONT, fontSize: o.size ?? 11, bold: true, color: o.solid ? P.white : c, align: "center", valign: "middle", margin: 0 });
}

// SQL runs. {{bad:...}} marks the fragment a rule removes, {{good:...}} the fragment it produces; keywords are bold.
const KW = /\b(SELECT|FROM|WHERE|JOIN|ON|GROUP BY|HAVING|ORDER BY|AND|OR|IN|AS|LIMIT|NOT|LIKE|UNION|ALL|CREATE INDEX|DROP INDEX|OFFSET|LEFT|IS|NULL|EXISTS|DESC|ASC|BY)\b/;
function sqlRuns(src, size) {
  const runs = [];
  const newline = () => {
    if (!runs.length) runs.push(T(" ", { fontFace: MONO, fontSize: size }));
    runs[runs.length - 1].options.breakLine = true;
  };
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
        runs.push(T(tok, { fontFace: MONO, fontSize: size, color: m ? color : (kw ? P.ink : P.text), bold: !!m || kw }));
      });
    });
  });
  return runs;
}
// A code box with a tag and a coloured edge.
function code(s, x, y, w, h, src, o = {}) {
  const edge = o.edge ?? P.slate;
  s.addShape(SH.rect, { x, y, w, h, fill: { color: P.code }, line: { color: P.line, width: 0.75 }, objectName: `Code ${o.tag ?? ""}` });
  s.addShape(SH.rect, { x, y, w: 0.06, h, fill: { color: edge }, line: { color: edge, width: 0 }, objectName: "Code edge" });
  if (o.tag) s.addText(o.tag, { x: x + 0.14, y: y + 0.02, w: w - 0.2, h: 0.2, fontFace: FONT, fontSize: 9, bold: true, color: edge, margin: 0, charSpacing: 1, valign: "middle" });
  s.addText(sqlRuns(src, o.size ?? 10), { x: x + 0.14, y: y + (o.tag ? 0.22 : 0.04), w: w - 0.2, h: h - (o.tag ? 0.25 : 0.08), fontFace: MONO, valign: "top", margin: [1, 1, 1, 1], paraSpaceAfter: 0, objectName: "SQL text" });
}

// One rewrite rule panel: header, original and rewritten SQL side by side, three labelled lines.
function rulePanel(s, x, y, w, h, r) {
  s.addShape(SH.roundRect, { x, y, w, h, fill: { color: P.white }, line: { color: P.line, width: 0.75 }, rectRadius: 0.04, objectName: `Rule panel ${r.num}` });
  s.addShape(SH.rect, { x, y, w, h: 0.32, fill: { color: P.purple }, line: { color: P.purple, width: 0 } });
  s.addText(`${r.num}   ${r.title}`, { x: x + 0.12, y, w: w * 0.64, h: 0.32, fontFace: FONT, fontSize: 12.5, bold: true, color: P.white, valign: "middle", margin: 0 });
  s.addText(r.code, { x: x + w * 0.58, y, w: w * 0.42 - 0.12, h: 0.32, fontFace: MONO, fontSize: 9, color: "E3D8FA", align: "right", valign: "middle", margin: 0 });
  const cy = y + 0.38;
  const lw = (w - 0.2) * (r.split ?? 0.47), rw = (w - 0.2) - lw;
  code(s, x + 0.08, cy, lw, r.codeH, r.before, { tag: "ORIGINAL SQL", edge: P.red, size: r.size ?? 10 });
  code(s, x + 0.12 + lw, cy, rw, r.codeH, r.after, { tag: "OPTIMIZED SQL", edge: P.green, size: r.size ?? 10 });
  const ty = cy + r.codeH + 0.05;
  const lead = (t, c) => T(t + "  ", { bold: true, fontSize: 9, color: c, charSpacing: 0.5 });
  s.addText([
    lead("FIRES WHEN", P.purple), T(r.fires, { fontSize: r.tsize ?? 10.5, color: P.text, breakLine: true, paraSpaceAfter: 2 }),
    lead("WHY IT HELPS", P.green), T(r.why, { fontSize: r.tsize ?? 10.5, color: P.text, breakLine: true, paraSpaceAfter: 2 }),
    lead("NOT APPLIED", P.orange), T(r.limits, { fontSize: r.tsize ?? 10.5, color: P.text }),
  ], { x: x + 0.1, y: ty, w: w - 0.2, h: y + h - ty - 0.03, fontFace: FONT, valign: "top", margin: [1, 1, 1, 1], objectName: `Rule text ${r.num}` });
}

// A numbered step card for process grids.
function stepCard(s, x, y, w, h, n, title, detail, tone, tsize = 11, dsize = 10) {
  const [c, l] = TONE[tone];
  s.addShape(SH.roundRect, { x, y, w, h, fill: { color: l }, line: { color: c, width: 1 }, rectRadius: 0.05, objectName: `Step ${n}` });
  circle(s, x + 0.07, y + 0.07, 0.3, n, tone, 11);
  s.addText(title, { x: x + 0.42, y: y + 0.03, w: w - 0.47, h: 0.4, fontFace: FONT, fontSize: tsize, bold: true, color: P.ink, valign: "middle", margin: 0 });
  s.addText(detail, { x: x + 0.1, y: y + 0.45, w: w - 0.18, h: h - 0.48, fontFace: FONT, fontSize: dsize, color: P.text, valign: "top", margin: 0 });
}

// ================================================================================================ 1 Introduction
let s = pres.addSlide({ masterName: "TITLE_DARK" });
slideNo += 1;
s.addText("QueryLens", { placeholder: "title" });
s.addText("B.Tech DBMS project", { x: 0.7, y: 0.55, w: 4, h: 0.3, fontFace: FONT, fontSize: 13, bold: true, color: "8FB3F2", margin: 0, charSpacing: 2 });
s.addText("SQL Query Performance Analyzer and Optimization System", { x: 0.7, y: 2.1, w: 7.2, h: 0.95, fontFace: FONT, fontSize: 25, color: P.onDark, valign: "top", margin: 0 });
s.addText("A web tool for MySQL. It explains how a SELECT is executed, suggests rewrites and indexes using fixed, readable rules (no AI), and measures whether a change really makes the query faster.", { x: 0.7, y: 3.15, w: 7.2, h: 1.1, fontFace: FONT, fontSize: 16, color: P.white, valign: "top", margin: 0 });
[["ANALYZE", "5B9BFF"], ["OPTIMIZE", "B79BFF"], ["VALIDATE", "4FD1A1"]].forEach((r, i) => {
  const x = 0.7 + i * 2.4;
  s.addShape(SH.rect, { x, y: 4.5, w: 0.1, h: 0.34, fill: { color: r[1] }, line: { color: r[1], width: 0 } });
  s.addText(r[0], { x: x + 0.2, y: 4.5, w: 2.0, h: 0.34, fontFace: FONT, fontSize: 16, bold: true, color: r[1], valign: "middle", margin: 0 });
});
s.addShape(SH.line, { x: 0.7, y: 5.15, w: 7.2, h: 0, line: { color: "334A6E", width: 1 } });
s.addText("TEAM", { x: 0.7, y: 5.27, w: 2, h: 0.26, fontFace: FONT, fontSize: 11, bold: true, color: "8FB3F2", margin: 0, charSpacing: 2 });
[["V Sriyans", "124AD0046"], ["Ch Mohith", "124AD0028"], ["B Ranjith", "124AD0037"]].forEach((m, i) => {
  s.addText(m[0], { x: 0.7, y: 5.58 + i * 0.4, w: 2.4, h: 0.36, fontFace: FONT, fontSize: 18, bold: true, color: P.white, valign: "middle", margin: 0 });
  s.addText(m[1], { x: 3.1, y: 5.58 + i * 0.4, w: 2.4, h: 0.36, fontFace: MONO, fontSize: 16, color: P.onDark, valign: "middle", margin: 0 });
});
{
  const p1 = img("shot_dashboard_cards.png"); const d1 = fit(p1, 5.0, 1.5);
  s.addImage({ path: p1, x: 8.1, y: 0.95, w: d1.w, h: d1.h, altText: "QueryLens Dashboard: summary cards" });
  s.addShape(SH.rect, { x: 8.1, y: 0.95, w: d1.w, h: d1.h, line: { color: "334A6E", width: 1 } });
  const y2 = 0.95 + d1.h + 0.12;
  const p2 = img("shot_dashboard_graphs.png"); const d2 = fit(p2, 5.0, 2.0);
  s.addImage({ path: p2, x: 8.1, y: y2, w: d2.w, h: d2.h, altText: "QueryLens Dashboard: graphs" });
  s.addShape(SH.rect, { x: 8.1, y: y2, w: d2.w, h: d2.h, line: { color: "334A6E", width: 1 } });
  s.addText("Real screenshots of the finished application: the Dashboard, showing the saved history.", { x: 8.1, y: y2 + d2.h + 0.08, w: 5.0, h: 0.5, fontFace: FONT, fontSize: 11.5, italic: true, color: P.onDark, margin: 0, valign: "top" });
}
s.addNotes("Introduce the project and the team: V Sriyans, Ch Mohith and B Ranjith. QueryLens is a web tool for MySQL. You give it a SELECT query and it does three things. It analyzes: it shows how MySQL plans to run the query. It optimizes: it suggests rewrites and indexes using explicit, predefined rules. There is no AI, no language model and no external service in the project. And it validates: it checks that a rewrite returns the same rows and measures it honestly, and it will tell you when a change makes the query slower. The screenshots are real captures of the finished application's Dashboard. Analyze, optimize and validate are the three words that structure this talk.");

// ================================================================================================ 2 Problem and objectives
s = content("Problem statement and objectives", "PROBLEM", "slate");
[["Queries slow down as tables grow", "To answer one question MySQL may read every row of a large table."],
 ["Missing indexes force full table scans", "Without a suitable index MySQL cannot jump to the matching rows."],
 ["Execution plans are hard to read", "Cost units, access types and row estimates confuse beginners."],
 ["A suggested fix may not help", "Only a measurement shows it: a rewrite is not automatically an optimization."]].forEach((r, i) => {
  const y = 1.42 + i * 0.72;
  circle(s, 0.5, y + 0.05, 0.42, i + 1, "slate", 14);
  s.addText([T(r[0], { bold: true, fontSize: 15, color: P.ink, breakLine: true }), T(r[1], { fontSize: 12, color: P.muted })], { x: 1.08, y, w: 5.3, h: 0.66, fontFace: FONT, valign: "top", margin: 0 });
});
// full table scan versus index lookup (illustration)
s.addShape(SH.roundRect, { x: 6.6, y: 1.38, w: 6.23, h: 2.95, fill: { color: P.soft }, line: { color: P.line, width: 0.75 }, rectRadius: 0.05 });
s.addText("Full table scan versus index lookup  (illustration, not measured data)", { x: 6.75, y: 1.42, w: 5.9, h: 0.28, fontFace: FONT, fontSize: 11, italic: true, color: P.muted, margin: 0 });
function grid(x, y, hits, hitColor, baseColor, baseLine) {
  for (let r = 0; r < 5; r++) for (let c = 0; c < 10; c++) {
    const hit = hits(r, c);
    s.addShape(SH.rect, { x: x + c * 0.285, y: y + r * 0.255, w: 0.25, h: 0.22, fill: { color: hit ? hitColor : baseColor }, line: { color: baseLine, width: 0.5 } });
  }
}
[[6.75, "Full table scan", "red", "Reads every row, then keeps the matches", () => true, "F2A8A0", "F2A8A0", "D97B71"], [9.75, "Index lookup", "green", "Jumps straight to the matching rows", (r, c) => (r === 1 && c === 3) || (r === 3 && c === 7), P.green, "E5E9F0", "CBD3DF"]].forEach((g, i) => {
  const [c] = TONE[g[2]];
  s.addText(g[1], { x: g[0], y: 1.78, w: 2.9, h: 0.3, fontFace: FONT, fontSize: 14, bold: true, color: c, margin: 0 });
  grid(g[0], 2.15, g[4], g[5], g[6], g[7]);
  s.addText(g[3], { x: g[0], y: 3.5, w: 2.9, h: 0.55, fontFace: FONT, fontSize: 12, color: P.text, margin: 0, valign: "top" });
});
s.addText("Each square is one table row. Red or green squares are the rows MySQL has to read.", { x: 6.75, y: 4.03, w: 5.9, h: 0.26, fontFace: FONT, fontSize: 10.5, italic: true, color: P.muted, margin: 0 });
// the three stages and the 11 pages
const stages = [
  ["1  ANALYZE", "Explain how MySQL runs the query", "blue", [["Database Connection", "blue"], ["SQL Query Editor", "blue"], ["Query Analysis", "blue"], ["Execution Plan", "blue"]], 3.55],
  ["2  OPTIMIZE", "Fixed rules suggest rewrites and indexes", "purple", [["Recommendations", "purple"]], 2.4],
  ["3  VALIDATE", "Same rows? Then measure honestly", "green", [["Performance Comparison", "green"], ["Index Simulator", "green"]], 2.85],
  ["MONITOR", "Saved in the metadata database", "slate", [["Query History", "slate"], ["Slow Queries", "orange"], ["Dashboard", "slate"], ["System Status", "slate"]], 3.13],
];
let sx = 0.5;
stages.forEach((g, i) => {
  const [c, l] = TONE[g[2]];
  const w = g[4];
  s.addShape(SH.roundRect, { x: sx, y: 4.5, w, h: 2.35, fill: { color: l }, line: { color: c, width: 1 }, rectRadius: 0.05 });
  s.addShape(SH.rect, { x: sx, y: 4.5, w, h: 0.38, fill: { color: c }, line: { color: c, width: 0 } });
  s.addText(g[0], { x: sx + 0.12, y: 4.5, w: w - 0.2, h: 0.38, fontFace: FONT, fontSize: 14, bold: true, color: P.white, valign: "middle", margin: 0 });
  s.addText(g[1], { x: sx + 0.12, y: 4.93, w: w - 0.24, h: 0.45, fontFace: FONT, fontSize: 11, color: P.text, valign: "top", margin: 0 });
  const cols = g[3].length > 2 ? 2 : 1;
  const cw2 = (w - 0.24 - (cols - 1) * 0.08) / cols;
  g[3].forEach((p, j) => {
    const col = j % cols, row = Math.floor(j / cols);
    const px = sx + 0.12 + col * (cw2 + 0.08), py = 5.45 + row * 0.5;
    const [pc] = TONE[p[1]];
    s.addShape(SH.roundRect, { x: px, y: py, w: cw2, h: 0.42, fill: { color: P.white }, line: { color: pc, width: 1 }, rectRadius: 0.05 });
    s.addText(p[0], { x: px, y: py, w: cw2, h: 0.42, fontFace: FONT, fontSize: 11, bold: true, color: P.ink, align: "center", valign: "middle", margin: 2 });
  });
  if (i < 2) arrow(s, sx + w, 4.69, sx + w + 0.1, 4.69, P.slate, 2);
  sx += w + 0.1;
});
s.addNotes("Why do queries become slow? Because MySQL may have to read every row of a large table to answer one question, a full table scan, and the usual reason is a missing index. The picture on the right is an illustration, not measured data: a full scan reads every row, an index lookup jumps to the matching rows. Execution plans are hard to read for beginners, and even when a tool suggests a fix, nobody knows whether it helps until it is measured, so a rewrite is not automatically an optimization. QueryLens answers in three stages: analyze, optimize, validate. The bottom row introduces the 11 pages of the application, in the colour of the stage they serve: four analysis pages, Recommendations for optimization, Performance Comparison and the Index Simulator for validation, and Query History, Slow Queries, Dashboard and System Status for monitoring. Our demo database has 200,000 employees and 500,000 orders.");

// ================================================================================================ 3 Architecture and stack
s = content("System architecture and technology stack", "ARCHITECTURE", "slate");
const chain = [["React frontend", "11 pages · React Router · CodeMirror · React Flow · Recharts", "slate"], ["FastAPI backend", "REST /api · SQLAlchemy · PyMySQL · Pydantic · session token", "slate"], ["SQLGlot parser and validator", "builds the syntax tree; only one read-only SELECT passes", "blue"]];
chain.forEach((c, i) => {
  const y = 1.4 + i * 0.73;
  const [cc, ll] = TONE[c[2]];
  s.addShape(SH.roundRect, { x: 0.5, y, w: 7.1, h: 0.58, fill: { color: ll }, line: { color: cc, width: 1.25 }, rectRadius: 0.05 });
  s.addText([T(c[0], { bold: true, fontSize: 14, color: P.ink, breakLine: true }), T(c[1], { fontSize: 11, color: P.muted })], { x: 0.65, y, w: 6.8, h: 0.58, fontFace: FONT, valign: "middle", margin: 0 });
  arrow(s, 4.05, y + 0.58, 4.05, y + 0.73, P.slate, 2);
});
s.addShape(SH.roundRect, { x: 0.5, y: 3.6, w: 7.1, h: 1.72, fill: { color: P.ink }, line: { color: P.ink, width: 0 }, rectRadius: 0.05 });
s.addText("Analysis and optimization engines", { x: 0.7, y: 3.65, w: 6.7, h: 0.34, fontFace: FONT, fontSize: 14, bold: true, color: P.white, valign: "middle", margin: 0 });
[["Query execution", "blue"], ["Query analysis", "blue"], ["Rewrite optimization", "purple"], ["Index recommendation", "purple"], ["Equivalence checking", "green"], ["Performance benchmarking", "green"], ["Metadata storage", "slate"], ["Index Simulator (only DDL)", "red"]].forEach((c, i) => {
  const col = i % 4, row = Math.floor(i / 4);
  pill(s, 0.68 + col * 1.7, 4.08 + row * 0.5, 1.64, c[0], c[1], { solid: true, size: 9.5, h: 0.4 });
});
s.addText("Rule-based: every suggestion comes from predefined Python rules", { x: 0.7, y: 5.02, w: 6.7, h: 0.26, fontFace: FONT, fontSize: 11, italic: true, color: P.onDark, margin: 0 });
arrow(s, 2.3, 5.32, 2.3, 5.55, P.slate, 2);
arrow(s, 5.8, 5.32, 5.8, 5.55, P.slate, 2);
card(s, 0.5, 5.55, 3.5, 1.3, "MySQL 8 · querylens_demo", "The data being analyzed. Account querylens_dev has SELECT and INDEX only.", "orange", { size: 11, headSize: 12.5, space: 1 });
card(s, 4.1, 5.55, 3.5, 1.3, "MySQL 8 · querylens_meta", "QueryLens's own history, recommendations, results and settings. Account querylens_app.", "slate", { size: 11, headSize: 12.5, space: 1 });
listCard(s, 7.85, 1.4, 4.98, 1.25, "Frontend", ["React 18, Vite, React Router, CodeMirror (SQL editor), React Flow (plan diagram), Recharts (charts), plain CSS"], "blue", { size: 11.5 });
listCard(s, 7.85, 2.75, 4.98, 1.25, "Backend", ["Python 3.12, FastAPI, SQLAlchemy, PyMySQL, SQLGlot (SQL parser), Pydantic"], "purple", { size: 11.5 });
listCard(s, 7.85, 4.1, 4.98, 0.95, "Database", ["MySQL 8 (8.0.18 or later for EXPLAIN ANALYZE)"], "orange", { size: 11.5 });
s.addShape(SH.roundRect, { x: 7.85, y: 5.15, w: 4.98, h: 1.7, fill: { color: P.purple }, line: { color: P.purple, width: 0 }, rectRadius: 0.05 });
s.addText([T("Rule-based optimization, not AI", { bold: true, fontSize: 17, color: P.white, breakLine: true, paraSpaceAfter: 4 }), T("No LLM, no external AI API, no machine-learning model. Every rewrite, warning and index recommendation comes from predefined Python rules that can be read and explained.", { fontSize: 12.5, color: "F0EAFC" })],
  { x: 8.05, y: 5.2, w: 4.6, h: 1.6, fontFace: FONT, valign: "middle", margin: 0 });
s.addNotes("Read the left column top to bottom: the React frontend talks to the FastAPI backend through /api; every query goes through the SQLGlot parser and validator, which builds a syntax tree and only lets a single read-only SELECT through; the analysis and optimization engines do the work; and they talk to MySQL. The engines box shows the seven functions: query execution, query analysis, rewrite optimization, index recommendation, equivalence checking, performance benchmarking and metadata storage, plus the Index Simulator in red, which is the only code in the project that changes a database structure. There are two databases and two MySQL accounts: querylens_demo is the data being analyzed, read by an account with SELECT and INDEX only; querylens_meta is QueryLens's own history and results, with a separate account, so QueryLens's notes can never damage the analyzed data. The stack on the right comes from requirements.txt and package.json. The purple box matters: there is no AI. Sources: docs/architecture.md.");

// ================================================================================================ 4 Workflow and SQL analysis
s = content("User workflow and SQL analysis", "WORKFLOW · SQL ANALYSIS", "blue");
const wf = [["Database Connection", "opens a session in memory", "blue"], ["SQL Query Editor", "validates, runs read-only", "blue"], ["Query Analysis", "EXPLAIN or EXPLAIN ANALYZE", "blue"], ["Execution Plan", "the plan as a diagram", "blue"], ["Recommendations", "rules suggest changes", "purple"], ["Approval", "decision only recorded", "purple"], ["Equivalence Checking", "same rows?", "green"], ["Performance Comparison or Index Simulator", "timed runs, verdict", "green"], ["History and Dashboard", "saved results", "slate"]];
const wcw = 1.33, wgap = 0.0475;
wf.forEach((w, i) => {
  const x = 0.5 + i * (wcw + wgap);
  const [c, l] = TONE[w[2]];
  s.addShape(SH.roundRect, { x, y: 1.4, w: wcw, h: 1.6, fill: { color: l }, line: { color: c, width: 1 }, rectRadius: 0.04 });
  s.addShape(SH.rect, { x, y: 1.4, w: wcw, h: 0.07, fill: { color: c }, line: { color: c, width: 0 } });
  circle(s, x + 0.07, 1.55, 0.3, i + 1, w[2], 11);
  s.addText(w[0], { x: x + 0.05, y: 1.9, w: wcw - 0.1, h: 0.6, fontFace: FONT, fontSize: 10.5, bold: true, color: P.ink, valign: "top", margin: 0 });
  s.addText(w[1], { x: x + 0.05, y: 2.5, w: wcw - 0.1, h: 0.47, fontFace: FONT, fontSize: 10, color: P.muted, valign: "top", margin: 0 });
  if (i < 8) arrow(s, x + wcw, 1.68, x + wcw + wgap, 1.68, P.slate, 1.25);
});
label(s, "EXPLAIN versus EXPLAIN ANALYZE", 0.5, 3.15, 6, P.ink, 13);
card(s, 0.5, 3.5, 2.97, 1.3, "EXPLAIN: an estimate", "MySQL describes its planned execution. The query is NOT run.", "blue", { size: 11.5, headSize: 13.5 });
card(s, 3.57, 3.5, 3.03, 1.3, "EXPLAIN ANALYZE: measured", "The query IS run once (read-only, 10 s limit). Asks to confirm above 200,000 estimated rows.", "green", { size: 11, headSize: 13.5 });
label(s, "Four numbers, always labelled", 0.5, 4.92, 6, P.ink, 13);
[["Estimated cost", "optimizer units, never seconds", "blue"], ["Estimated rows", "optimizer's guess", "blue"], ["Actual time", "measured, ANALYZE only", "green"], ["Actual rows", "really read or returned", "green"]].forEach((n, i) => {
  card(s, 0.5 + i * 1.55, 5.27, 1.47, 1.2, n[0], n[1], n[2], { size: 10.5, headSize: 12, space: 1 });
});
caption(s, "Estimated numbers exist after EXPLAIN. Actual numbers exist only after EXPLAIN ANALYZE.", 0.5, 6.55, 6.1, 0.3);
label(s, "Example execution plan (illustrative numbers)", 6.85, 3.15, 6, P.ink, 13);
code(s, 6.85, 3.5, 5.98, 1.32, "-> {{bad:Filter: (employees.department_id = 10)}}  (cost=20,000 rows=20,000)\n     (actual time=.. rows=10,000 loops=1)   <- ANALYZE only\n   -> {{bad:Table scan on employees}}  (cost=20,000 rows=200,000)\n        (actual time=.. rows=200,000 loops=1)  <- ANALYZE only", { tag: "EXPLAIN FORMAT=TREE", edge: P.blue, size: 9.5 });
[["Full table scan", "access type ALL: reads every row", "red"], ["Index lookup", "ref, eq_ref or const: jumps to rows", "green"], ["Filesort", "extra sort pass: no index gives the order", "orange"], ["Temporary table", "internal table for GROUP BY, DISTINCT", "orange"]].forEach((t, i) => {
  const col = i % 2, row = Math.floor(i / 2);
  card(s, 6.85 + col * 3.04, 5.25 + row * 0.82, 2.94, 0.74, t[0], t[1], t[2], { size: 10.5, headSize: 12.5, space: 0 });
});
caption(s, "Plan format only: the numbers are examples, not a recorded result.", 6.85, 4.87, 5.98, 0.26);
s.addNotes("The top row is the path a user follows, using the real page names: connect, write a SELECT in the editor, ask for the plan, look at it as a diagram, get recommendations, approve, check equivalence, then benchmark a rewrite or simulate an index, and finally review the saved history and dashboard. Colours show the stage. EXPLAIN only asks MySQL for its plan, the query is not run, so everything is an estimate. EXPLAIN ANALYZE runs the query once, read-only with a ten second limit, and adds actual time and rows; above 200,000 estimated rows QueryLens asks the user to confirm. The four numbers are always kept apart: estimated cost is MySQL's own relative score and never seconds. In the plan, look for a full table scan, access type ALL, against an index lookup. A filesort is an extra sorting pass, and a temporary table is an internal table MySQL builds, for example for GROUP BY. The example plan is an illustration of the format: its numbers are examples, though 200,000 matches the demo table. Sources: docs/user-guide.md, plan_analyzer.py.");

// ================================================================================================ 5 Rewrite rules 1-4
const RULES = [
  { num: 1, code: "REWRITE_SELECT_STAR", title: "SELECT * → explicit column list", codeH: 0.92, split: 0.4,
    before: "SELECT {{bad:*}} FROM students\nWHERE gpa > 9",
    after: "SELECT {{good:student_id, name, email,\n  department_id, enrollment_year,\n  gpa, city}} FROM students\nWHERE gpa > 9",
    fires: "Plain SELECT over real tables (no derived table, no UNION) with * or t.* in the select list.",
    why: "Same result today. Delete the columns you do not need: less data is read and sent, and a covering index becomes possible.",
    limits: "Derived tables and UNION. The expansion alone is not faster." },
  { num: 2, code: "REWRITE_YEAR", title: "YEAR(column) → date range", codeH: 0.92,
    before: "SELECT employee_id FROM employees\nWHERE {{bad:YEAR(joining_date) = 2022}}",
    after: "SELECT employee_id FROM employees\nWHERE {{good:joining_date >= '2022-01-01'\n  AND joining_date < '2023-01-01'}}",
    fires: "Top-level AND condition YEAR(col) op year (=, <>, <, <=, >, >=); col is DATE, DATETIME or TIMESTAMP; 4-digit year.",
    why: "YEAR(col) is computed per row, so an index on col cannot be used. The range on the bare column can use it.",
    limits: "Non-date columns, conditions inside OR, years outside 1000 to 9998. Helps only if col is indexed." },
  { num: 3, code: "REWRITE_DATE", title: "DATE(column) → one-day range", codeH: 0.92, split: 0.53,
    before: "SELECT order_id FROM orders\nWHERE {{bad:DATE(order_date) = '2024-03-15'}}",
    after: "SELECT order_id FROM orders\nWHERE {{good:order_date >= '2024-03-15'\n  AND order_date < '2024-03-16'}}",
    fires: "DATE(col) op 'YYYY-MM-DD'; col is DATE, DATETIME or TIMESTAMP; the literal is a valid calendar date.",
    why: "Same reason as YEAR: a function on the column blocks the index; the day range keeps the column bare.",
    limits: "Other date formats (such as '15-03-2024'), non-date columns, conditions inside OR." },
  { num: 4, code: "REWRITE_ARITHMETIC", title: "Arithmetic on column → move to constant", codeH: 0.92,
    before: "SELECT employee_id FROM employees\nWHERE {{bad:salary + 1000 > 50000}}",
    after: "SELECT employee_id FROM employees\nWHERE {{good:salary > 49000}}",
    fires: "col + k, col - k or k + col compared with a number; col is INT or DECIMAL; both constants numeric.",
    why: "Arithmetic on the column is computed per row. Moving the constant leaves the bare column, so an index can be used.",
    limits: "Multiplication, division, k - col and FLOAT/DOUBLE columns (the move must be exact)." },
];
s = content("SQL rewrite rules 1 to 4", "OPTIMIZATION · REWRITE RULES", "purple");
s.addShape(SH.roundRect, { x: 0.5, y: 1.3, w: 12.33, h: 0.42, fill: { color: P.purpleL }, line: { color: P.purple, width: 0.75 }, rectRadius: 0.05 });
s.addText([T("How a rule works  ", { bold: true, color: P.purple }), T("SQLGlot builds the syntax tree  →  the rule checks its own conditions with real column types  →  the rewrite is applied to a copy  →  MySQL EXPLAIN validates it.", { color: P.text })], { x: 0.65, y: 1.3, w: 12.1, h: 0.42, fontFace: FONT, fontSize: 11.5, valign: "middle", margin: 0 });
RULES.forEach((r, i) => rulePanel(s, 0.5 + (i % 2) * 6.24, 1.82 + Math.floor(i / 2) * 2.55, 6.09, 2.47, r));
s.addNotes("Rules one to four. All SQL on this slide was produced by running the real rules. Rule 1 expands SELECT star into the table's columns in the same order. Be honest: it returns exactly the same result and is not faster by itself; the value is that the user can now delete columns they do not need. It does not apply to derived tables or UNION. Rule 2 turns YEAR of a date column into a range on the bare column; the function is computed for every row, so an index on the column cannot be used. It requires a DATE, DATETIME or TIMESTAMP column and a top-level AND condition, so it ignores conditions inside an OR. Rule 3 does the same for DATE of a column compared with a calendar date, giving a one-day range, and refuses other date formats. Rule 4 moves a constant across a comparison, salary plus 1000 greater than 50000 becomes salary greater than 49000, only for INT and DECIMAL columns because the move must be exact. In every case the benefit depends on an index existing, which is why the benchmark decides, not the rule. Source: rewrite_rules.py.");

// ================================================================================================ 6 Rewrite rules 5-8
const RULES2 = [
  { num: 5, code: "REWRITE_CASE", title: "LOWER()/UPPER() removal", codeH: 0.9,
    before: "SELECT employee_id FROM employees\nWHERE {{bad:LOWER(email) =\n  'emp1500@querylens.test'}}",
    after: "SELECT employee_id FROM employees\nWHERE {{good:email =\n  'emp1500@querylens.test'}}",
    fires: "LOWER(col) or UPPER(col) with = or <> against a text literal already in that case; the column collation ends in _ci.",
    why: "The collation already ignores case, so the plain comparison returns the same rows and an index on col can be used.",
    limits: "Case-sensitive or binary collations; a literal in the other case." },
  { num: 6, code: "REWRITE_OR_TO_IN", title: "OR on one column \u2192 IN", codeH: 0.9,
    before: "SELECT employee_id FROM employees\nWHERE {{bad:department_id = 10\n  OR department_id = 20\n  OR department_id = 30}}",
    after: "SELECT employee_id FROM employees\nWHERE {{good:department_id\n  IN (10, 20, 30)}}",
    fires: "Top-level condition of col = literal terms joined by OR on one column; 2 or more terms; literals all numbers or all strings.",
    why: "One IN list instead of a chain of OR branches; duplicate values are removed.",
    limits: "Different columns, non-equality terms, mixed literal kinds. The gain may be small." },
  { num: 7, code: "REWRITE_HAVING_TO_WHERE", title: "Eligible HAVING \u2192 WHERE", codeH: 1.2, split: 0.5, size: 9.5, tsize: 10,
    before: "SELECT department_id,\n  COUNT(*) AS n\nFROM employees\nGROUP BY department_id\nHAVING {{bad:department_id > 5}}\n  AND COUNT(*) > 100",
    after: "SELECT department_id,\n  COUNT(*) AS n\nFROM employees\n{{good:WHERE department_id > 5}}\nGROUP BY department_id\nHAVING COUNT(*) > 100",
    fires: "GROUP BY on plain columns (no ROLLUP, CUBE, GROUPING SETS); HAVING terms use only those columns: no aggregate, window or subquery.",
    why: "WHERE filters before grouping, so fewer rows are grouped and an index can serve the filter.",
    limits: "Aggregate terms stay in HAVING. Grouping by an expression, ROLLUP or CUBE." },
  { num: 8, code: "REWRITE_CORRELATED_SUBQUERY", title: "Correlated aggregate subquery \u2192 JOIN", codeH: 1.2, split: 0.38, size: 9.5, tsize: 10,
    before: "SELECT e.employee_id, e.salary\nFROM employees e\nWHERE e.salary > {{bad:(SELECT\n  AVG(salary) FROM employees\n  WHERE department_id =\n    e.department_id)}}",
    after: "SELECT e.employee_id, e.salary FROM employees AS e\n{{good:JOIN (SELECT department_id AS ql_key1,\n      AVG(salary) AS ql_val FROM employees\n      GROUP BY department_id) AS ql_agg1\n  ON ql_agg1.ql_key1 = e.department_id}}\nWHERE e.salary > {{good:ql_agg1.ql_val}}",
    fires: "WHERE comparison with a one-table subquery of AVG, MAX, MIN or SUM (no DISTINCT), correlated only by column equalities; no GROUP BY, HAVING, LIMIT, ORDER BY or JOIN inside.",
    why: "The subquery re-runs for every outer row. The grouped table computes the aggregate once per group, then a join compares each row.",
    limits: "COUNT, non-equality links, multi-table subqueries. Correct is not faster: our recorded benchmark of this rule was SLOWER (slide 10)." },
];
s = content("SQL rewrite rules 5 to 8", "OPTIMIZATION · REWRITE RULES", "purple");
s.addShape(SH.roundRect, { x: 0.5, y: 1.3, w: 12.33, h: 0.42, fill: { color: P.purpleL }, line: { color: P.purple, width: 0.75 }, rectRadius: 0.05 });
s.addText([T("SQLGlot builds the syntax tree; MySQL EXPLAIN validates every proposed rewrite.  ", { bold: true, color: P.purple }), T("A rewrite MySQL rejects is never shown to the user.", { bold: true, color: P.red })], { x: 0.65, y: 1.3, w: 12.1, h: 0.42, fontFace: FONT, fontSize: 11.5, valign: "middle", margin: 0 });
rulePanel(s, 0.5, 1.82, 6.09, 2.34, RULES2[0]);
rulePanel(s, 6.74, 1.82, 6.09, 2.34, RULES2[1]);
rulePanel(s, 0.5, 4.24, 5.55, 2.64, RULES2[2]);
rulePanel(s, 6.2, 4.24, 6.63, 2.64, RULES2[3]);
s.addNotes("Rules five to eight, and the safety net. SQLGlot builds the syntax tree, each rule checks its own conditions, and then MySQL has to accept the rewrite with EXPLAIN, which does not run it. A rewrite that MySQL rejects is never shown to the user. Rule 5 removes LOWER or UPPER around a column only when the column's collation is case-insensitive, meaning it ends in underscore ci, and the literal is already in that case; otherwise the rewrite would change the result. Rule 6 combines OR conditions on one column into IN; it needs at least two equality terms with literals of one kind, and the gain can be small. Rule 7 moves a HAVING condition into WHERE when it uses only GROUP BY columns and has no aggregate, window function or subquery; aggregate terms stay in HAVING. Rule 8 is the most complex: a correlated AVG, MAX, MIN or SUM subquery, correlated only through equalities, becomes a join to a derived table that computes the aggregate once per group. When there are no matching rows both forms give NULL, so the outer row is dropped either way; COUNT is not handled. Now the honest part: this is the rule our one recorded benchmark measured, and it came out slower. Source: rewrite_rules.py.");

// ================================================================================================ 7 Index recommendation engine
s = content("Rule-Based Index Recommendation Engine", "OPTIMIZATION · INDEXES", "purple");
const steps7 = [
  ["Parse the SQL", "SQLGlot tree; each SELECT is a scope", "blue"], ["Extract WHERE conditions", "equality and range columns", "blue"], ["Extract JOIN conditions", "column = column between tables", "blue"],
  ["Extract GROUP BY", "candidate grouping columns", "blue"], ["Extract ORDER BY", "used when there is a LIMIT", "blue"],
  ["Measure selectivity", "read-only COUNT queries", "green"], ["Inspect existing indexes", "from the database metadata", "green"], ["Eliminate redundant indexes", "same leading columns already exist", "orange"],
  ["Evaluate size and selectivity", "tiny table or broad filter: skip", "orange"], ["Generate recommendation", "reasons, benefit, drawbacks, SQL", "purple"],
];
steps7.forEach((st, i) => {
  const col = i % 5, row = Math.floor(i / 5);
  stepCard(s, 0.5 + col * 2.495, 1.4 + row * 1.02, 2.35, 0.94, i + 1, st[0], st[1], st[2], 11, 10.5);
});
listCard(s, 0.5, 3.52, 3.45, 3.33, "Five rule categories", [
  ["INDEX_FILTER", "an equality or range filter column", P.purple], ["INDEX_JOIN", "a join column the plan scans repeatedly", P.purple],
  ["INDEX_GROUP", "a GROUP BY column when the plan needs a temporary table or sort", P.purple], ["INDEX_ORDER", "an ORDER BY column when the query has a LIMIT", P.purple],
  ["INDEX_COMPOSITE", "2 to 4 columns: equality (most selective first), one range, then GROUP BY / ORDER BY", P.purple]], "purple", { size: 11.5, space: 5 });
listCard(s, 4.05, 3.52, 2.95, 3.33, "Skipped, with a reason", [
  "Table below 1,000 rows", "Equivalent or covering index already exists", "Filter matches more than 20% of rows", "ORDER BY without LIMIT", "Conditions no index can serve"], "orange", { size: 12.5, space: 8 });
listCard(s, 7.1, 3.52, 3.1, 3.33, "Benefit and drawbacks", [
  ["Benefit (estimate):", "high at 1% of rows or less, medium at 10% or less, else low", P.green],
  ["Drawbacks:", "extra storage, write overhead on INSERT, UPDATE, DELETE; a composite index helps only its leftmost columns", P.orange],
  ["May not help:", "the optimizer can still choose a scan, and statistics can be stale", P.red]], "slate", { size: 11.5, space: 5 });
code(s, 10.3, 3.52, 2.53, 1.2, "CREATE INDEX\n  idx_employees_department_id\n  ON employees (department_id);", { tag: "A REAL RECOMMENDATION", edge: P.purple, size: 9.5 });
caption(s, "20 distinct values, about 10,000 rows each (5.0%)", 10.3, 4.74, 2.53, 0.4);
s.addShape(SH.roundRect, { x: 10.3, y: 5.2, w: 2.53, h: 1.65, fill: { color: P.redL }, line: { color: P.red, width: 1.25 }, rectRadius: 0.05 });
s.addText([T("Recommendation ≠ Index Creation", { bold: true, fontSize: 12.5, color: P.red, breakLine: true, paraSpaceAfter: 3 }), T("Approval only records the decision. The Index Simulator creates the index after explicit confirmation.", { fontSize: 10.5, color: P.text })], { x: 10.38, y: 5.24, w: 2.38, h: 1.58, fontFace: FONT, valign: "top", margin: 0 });
s.addNotes("This is the index recommendation logic, from index_candidates.py, index_stats.py and index_recommender.py. Steps one to five turn the query into what each table is asked to do: equality and range conditions, join columns, GROUP BY and ORDER BY columns. Step six measures real selectivity with read-only COUNT queries: the exact row count, the distinct values of each candidate column and how many rows the query's own filters match. Step seven reads the existing indexes and step eight drops a candidate when an index already starts with the same columns. Step nine evaluates size and selectivity. The skip conditions are: a table under 1,000 rows, an equivalent or covering index, a filter that matches more than 20 percent of the table because many lookups would cost more than one scan, an ORDER BY without a LIMIT, and conditions no index can serve. A recommendation shows an estimated benefit, high, medium or low, and the drawbacks: storage and write overhead. It may not help: the optimizer can still prefer a scan and statistics can be stale, which is why the Index Simulator measures. The CREATE INDEX shown is real, saved for employees.department_id. Recommendation is not index creation: approving only records the decision.");

// ================================================================================================ 8 Advisory detection engine
const ADV = {
  shape: [
    ["1  Leading wildcard in LIKE", "ADVICE_LEADING_WILDCARD", "medium", "LIKE '%abc' or '_abc' on a column", "a B-tree index needs the start of the value: every row is checked", "FULLTEXT index, reversed-column copy, or a prefix pattern 'abc%'"],
    ["2  NOT IN with a subquery", "ADVICE_NOT_IN_SUBQUERY", "medium", "x NOT IN (SELECT ...)", "one NULL in the subquery returns no rows; often slower", "NOT EXISTS or LEFT JOIN ... IS NULL (NULL semantics differ, so never auto-rewritten)"],
    ["3  UNION without ALL", "ADVICE_UNION_DISTINCT", "low", "UNION that removes duplicate rows", "MySQL must sort or hash the rows to deduplicate", "UNION ALL, if the branches can never overlap (data-dependent)"],
    ["4  Large OFFSET", "ADVICE_LARGE_OFFSET", "medium", "OFFSET of 10,000 or more", "skipped rows are read and discarded; deep pages get slow", "keyset pagination: WHERE id > last_seen ORDER BY id LIMIT n"],
  ],
  join: [
    ["5  Missing join condition", "ADVICE_CARTESIAN_JOIN", "high", "a table with no column = column link to the others (ON, WHERE, USING)", "cross product: every row paired with every row", "add the missing ON or WHERE condition"],
    ["6  Function in JOIN condition", "ADVICE_JOIN_EXPRESSION", "medium", "a function applied to a column inside JOIN ... ON", "an index on that column cannot match rows", "compare bare columns, or store the value in an indexed column"],
    ["7  Join columns of different types", "ADVICE_JOIN_TYPE_MISMATCH", "high", "ON equality between text, number or date columns", "MySQL converts a side per row; usually blocks the index", "make both columns the same type"],
  ],
  plan: [
    ["8  Join without a usable index", "ADVICE_JOIN_NEEDS_INDEX", "high", "the real EXPLAIN plan joins a table with a join buffer", "no index serves the join column: repeated scanning", "see the index recommendations"],
    ["9  Full scan to apply a filter", "ADVICE_SCAN_NEEDS_INDEX", "medium", "plan shows a full scan (ALL) of about 10,000+ rows with a filter", "reads many rows and throws most away", "if the filter is selective, consider an index"],
  ],
};
function advCard(s, x, y, w, h, a) {
  const sev = { high: "red", medium: "orange", low: "slate" }[a[2]];
  const [c] = TONE[sev];
  s.addShape(SH.roundRect, { x, y, w, h, fill: { color: P.white }, line: { color: P.line, width: 0.75 }, rectRadius: 0.04 });
  s.addShape(SH.rect, { x, y: y + 0.05, w: 0.06, h: h - 0.1, fill: { color: c }, line: { color: c, width: 0 } });
  s.addText(a[0], { x: x + 0.13, y: y + 0.02, w: w - 1.0, h: 0.26, fontFace: FONT, fontSize: 11.5, bold: true, color: P.ink, valign: "middle", margin: 0 });
  pill(s, x + w - 0.8, y + 0.05, 0.72, a[2].toUpperCase(), sev, { size: 8.5, h: 0.2 });
  const lead = (t, col) => T(t + " ", { bold: true, fontSize: 9, color: col, charSpacing: 0.3 });
  s.addText([lead("DETECTS", P.blue), T(a[3], { fontSize: 10, color: P.text, breakLine: true }), lead("RISK", P.orange), T(a[4], { fontSize: 10, color: P.text, breakLine: true }), lead("ACTION", P.green), T(a[5], { fontSize: 10, color: P.text })],
    { x: x + 0.13, y: y + 0.29, w: w - 0.2, h: h - 0.31, fontFace: FONT, valign: "top", margin: [1, 1, 1, 1], paraSpaceAfter: 1 });
}
s = content("Advisory detection engine: nine warnings", "WARNINGS · ADVISORIES", "orange");
const AW = 4.0, AG = 0.165;
[["QUERY SHAPE", "orange", ADV.shape], ["JOIN ISSUES", "orange", ADV.join], ["EXECUTION PLAN ISSUES", "orange", ADV.plan]].forEach((col, ci) => {
  const x = 0.5 + ci * (AW + AG);
  s.addShape(SH.rect, { x, y: 1.35, w: AW, h: 0.32, fill: { color: P.orange }, line: { color: P.orange, width: 0 } });
  s.addText(col[0], { x: x + 0.12, y: 1.35, w: AW - 0.2, h: 0.32, fontFace: FONT, fontSize: 12, bold: true, color: P.white, valign: "middle", margin: 0, charSpacing: 1 });
  const ch = col[2].length === 4 ? 1.2 : 1.55;
  col[2].forEach((a, i) => advCard(s, x, 1.74 + i * (ch + 0.06), AW, ch, a));
});
s.addShape(SH.roundRect, { x: 0.5 + 2 * (AW + AG), y: 1.74 + 2 * 1.61, w: AW, h: 6.85 - (1.74 + 2 * 1.61), fill: { color: P.orangeL }, line: { color: P.orange, width: 1.25 }, rectRadius: 0.05 });
s.addText([T("Advisories warn. They do not rewrite.", { bold: true, fontSize: 13.5, color: P.orange, breakLine: true, paraSpaceAfter: 3 }), T("Nothing here changes the SQL. Rules 8 and 9 read the real EXPLAIN plan and point to the index recommendations. Severity is the one the code assigns.", { fontSize: 10.5, color: P.text })],
  { x: 0.5 + 2 * (AW + AG) + 0.12, y: 1.74 + 2 * 1.61 + 0.04, w: AW - 0.22, h: 6.85 - (1.74 + 2 * 1.61) - 0.08, fontFace: FONT, valign: "middle", margin: 0 });
s.addNotes("There are nine advisory rules in advisories.py. An advisory is a warning with no safe automatic rewrite; it never changes the query, which is the difference from the eight rewrite rules. Query shape: a LIKE that starts with a wildcard cannot use a B-tree index, so every row is checked; NOT IN with a subquery returns nothing if the subquery produces one NULL, so NOT EXISTS is usually the fix, but QueryLens does not rewrite it because the forms differ with NULLs; UNION without ALL sorts or hashes to remove duplicates; and an OFFSET of 10,000 or more reads and discards every skipped row. Join issues: a table with no join condition produces a cross product; a function in a join condition stops an index being used; and joining columns of different types makes MySQL convert one side for every row. Execution plan issues read the real EXPLAIN output: a join that uses a join buffer, meaning no usable index, and a full scan of about 10,000 rows or more with a filter. Severities shown are those the code assigns: high for the cartesian join, the type mismatch and the join without an index.");

// ================================================================================================ 9 Equivalence checking
s = content("Equivalence checking", "VERIFICATION", "green");
[["Execute the original", "read-only, 10 s limit, up to 20,000 rows"], ["Execute the rewrite", "same limits as the original"], ["Compare column names", "must match, case ignored"], ["Compare rows as a multiset", "same rows, in any order"], ["Compare order", "only when ORDER BY is present: reported, not a mismatch"]].forEach((p, i) => {
  stepCard(s, 0.5 + i * 2.495, 1.4, 2.35, 1.25, i + 1, p[0], p[1], "green", 11.5, 10.5);
  if (i < 4) arrow(s, 0.5 + i * 2.495 + 2.35, 2.02, 0.5 + (i + 1) * 2.495, 2.02, P.green, 1.5);
});
[["VERIFIED", "Same columns and rows on the current data. Worded \"identical results on the data as of that time\", never as \"proven\".", "green"],
 ["MISMATCH", "Different columns or rows. The answer shows examples of the rows that differ.", "red"],
 ["INCONCLUSIVE", "A query hit the time limit, or a result has more than 20,000 rows. Nothing is marked verified or approved.", "orange"]].forEach((o, i) => {
  card(s, 0.5 + i * 4.165, 2.85, 4.0, 1.5, o[0], o[1], o[2], { size: 13, headSize: 16 });
});
const pe = picture(s, "shot_rewrite_card.png", 0.5, 4.6, 12.33, 1.25, "A saved rewrite marked Approved and Same results verified");
caption(s, "Real screenshot: the correlated-subquery rewrite, Approved and \"Same results verified\".", 0.5, 4.6 + pe.h + 0.06, 12.33, 0.28);
s.addShape(SH.roundRect, { x: 0.5, y: 6.1, w: 12.33, h: 0.75, fill: { color: P.orangeL }, line: { color: P.orange, width: 1.25 }, rectRadius: 0.05 });
s.addText([T("Equivalence is checked, not proven.  ", { bold: true, color: P.orange }), T("A match shows two queries agree on the current data, not on all possible data. A faster query that returns different rows is not an optimization.", { color: P.text })], { x: 0.7, y: 6.1, w: 12.0, h: 0.75, fontFace: FONT, fontSize: 13, valign: "middle", margin: 0 });
s.addNotes("Before measuring anything, QueryLens checks that the rewrite returns the same rows, because a faster query that gives different answers is not an optimization. The user presses Check equivalence and confirms. QueryLens executes the original query and the rewritten query, both read-only with the ten second limit and at most 20,000 rows each. The column names must match; the rows are compared as a multiset; and if the query has an ORDER BY the row order is also compared and reported, though a different order is not treated as a mismatch because it is only expected when the sort has ties. There are three outcomes. Verified: the same columns and rows on the current data, worded as identical results at that moment, never as proven. Mismatch: different columns or rows, with examples. Inconclusive: a timeout or more than 20,000 rows, so no full comparison was possible and nothing is marked verified or approved. The screenshot is real: the correlated-subquery rewrite, Approved and Same results verified. Equivalence is checked on today's data; it is not a mathematical proof. Source: optimization_service.py.");

// ================================================================================================ 10 Performance benchmarking
s = content("Performance benchmarking", "MEASUREMENT", "green");
s.addShape(SH.roundRect, { x: 0.5, y: 1.4, w: 5.25, h: 1.55, fill: { color: P.redL }, line: { color: P.red, width: 1.25 }, rectRadius: 0.05 });
s.addText([T("30.8 ms", { fontSize: 32, bold: true, color: P.blue }), T("  original", { fontSize: 13, color: P.text, breakLine: true }), T("156 ms", { fontSize: 32, bold: true, color: P.red }), T("  rewrite   ", { fontSize: 13, color: P.text }), T("SLOWER", { fontSize: 18, bold: true, color: P.red })],
  { x: 0.65, y: 1.43, w: 5.0, h: 1.5, fontFace: FONT, valign: "middle", margin: 0 });
caption(s, "Recorded in the app: correlated-subquery rewrite, average of 5 measured runs each.", 0.5, 3.0, 5.25, 0.4);
label(s, "How the comparison is made", 0.5, 3.45, 5.2, P.ink, 14);
bullets(s, ["One warm-up run per query is discarded", "3 to 20 measured runs (default 5)", "Original and rewrite alternate, so caching helps both equally", "The benchmark stops after 60 seconds", "Times are wall-clock ms, including fetching every row"], 0.5, 3.8, 5.25, 2.3, { size: 14, space: 6 });
s.addShape(SH.rect, { x: 0.5, y: 6.2, w: 5.25, h: 0.65, fill: { color: P.red }, line: { color: P.red, width: 0 } });
s.addText("A rewrite is not automatically an optimization.", { x: 0.5, y: 6.2, w: 5.25, h: 0.65, fontFace: FONT, fontSize: 14, bold: true, color: P.white, align: "center", valign: "middle", margin: 0 });
const RX = 6.43, RW = 6.4;
const pr = picture(s, "shot_benchmark_result.png", RX, 1.4, RW, 1.6, "Recorded benchmark result: the rewrite was 407.6 percent slower");
const pg = picture(s, "shot_benchmark_graphs.png", RX, 1.4 + pr.h + 0.08, RW, 2.1, "Benchmark graphs: average time and time of each run");
const capY = 1.4 + pr.h + 0.08 + pg.h + 0.05;
caption(s, "Real screenshots from the Performance Comparison page. Slower results are kept and shown.", RX, capY, RW, 0.26);
const vy = capY + 0.34;
[["Faster or Slower", "difference must exceed 2.5 standard errors AND be at least 5% of the original average", "green"], ["No clear difference", "the difference does not meet both thresholds", "orange"], ["Not enough data", "too few usable runs", "slate"]].forEach((v, i) => {
  card(s, RX + i * 2.17, vy, 2.07, 6.85 - vy, v[0], v[1], v[2], { size: 11.5, headSize: 13, space: 1 });
});
s.addNotes("This is the most important slide for honesty. A benchmark does not trust one run. Each query first runs once as a warm-up that is discarded; then the measured runs, three to twenty with a default of five, alternate between the original and the rewrite so caching and other load affect both equally. The benchmark stops after 60 seconds, and times are wall-clock milliseconds including fetching every row. The verdict compares the two averages with their standard error: it says Faster or Slower only if the difference exceeds 2.5 standard errors and is at least 5 percent of the original average; otherwise No clear difference, or Not enough data if there are too few usable runs. The thresholds are design choices of this project. The recorded result, preserved exactly: for the correlated-subquery rewrite the original averaged 30.8 milliseconds and the rewrite 156 milliseconds over 5 measured runs, and the verdict is Slower. The screenshots are the real Performance Comparison page. We did not replace it with a better-looking example: a rewrite is not automatically an optimization, and QueryLens reports regressions as honestly as improvements. Sources: benchmark_service.py, benchmark_stats.py.");

// ================================================================================================ 11 Index Impact Simulator
s = content("Index Impact Simulator", "VERIFICATION · INDEX SIMULATOR", "green");
const steps11 = [
  ["Approved recommendation", "only an approved index is listed", "orange"], ["Existing index check", "name free, no equivalent leading columns", "orange"], ["Table-size restriction", "at most 5,000,000 rows; InnoDB", "orange"], ["Baseline measurement", "if it fails, no index is created", "blue"], ["User confirmation", "dialog shows the exact statement", "red"],
  ["CREATE INDEX", "online only, then measured again", "red"], ["After-index measurement", "same query, same runs; plan before and after", "green"], ["Same-result verification", "different results: no speed claim", "green"], ["Performance verdict", "same rules as the benchmark", "green"], ["Optional DROP INDEX", "only an index QueryLens created", "slate"],
];
steps11.forEach((st, i) => {
  const col = i % 5, row = Math.floor(i / 5);
  stepCard(s, 0.5 + col * 2.495, 1.4 + row * 1.0, 2.35, 0.92, i + 1, st[0], st[1], st[2], 11, 10.5);
});
listCard(s, 0.5, 3.5, 6.09, 1.7, "Safety", [
  "Only two statement shapes exist: CREATE INDEX and DROP INDEX", "The user confirms the exact statement; the browser never sends SQL",
  "Online-only: ALGORITHM=INPLACE, LOCK=NONE; refused rather than blocking writes", "Only an index created by QueryLens can be dropped"], "red", { size: 12, space: 4 });
listCard(s, 6.74, 3.5, 6.09, 1.7, "Honest limitations", [
  "Write overhead is NOT measured", "Disk space is NOT measured", "Before and after cannot be interleaved, so the evidence is weaker than a rewrite benchmark",
  "If a step fails after creation, the index stays and the user is told"], "orange", { size: 12, space: 4 });
const pi = picture(s, "shot_index_recommendation.png", 0.5, 5.35, 7.6, 1.3, "An index recommendation saved by QueryLens, status Proposed");
caption(s, "Real screenshot: saved recommendation for employees(department_id), status Proposed, \"Not simulated yet\".", 0.5, 5.35 + pi.h + 0.05, 7.6, 0.3);
card(s, 8.3, 5.35, 4.53, 1.5, "No index speed-up is claimed", "The saved history contains no recorded index-simulation result, so this slide shows the method, not a result.", "slate", { size: 12.5, headSize: 14.5, space: 2 });
s.addNotes("The Index Simulator is the only part of QueryLens that changes a database, and it is heavily gated. It checks that the recommendation was approved; that the index name is free and no equivalent index already exists; and that the table has at most 5,000,000 estimated rows and is InnoDB. It measures a baseline by running the query several times, and if that fails no index is created. The user then confirms a dialog showing the exact statement. QueryLens creates the index with an online-only statement, ALGORITHM=INPLACE and LOCK=NONE, so MySQL refuses rather than blocking writes. It measures again, compares the plan before and after, checks that the results are the same, and gives a verdict with the same statistical rules as the benchmark. The user can then drop the index, and only an index created by QueryLens can be dropped. The code can issue only two statement shapes, CREATE INDEX and DROP INDEX, and the browser never sends SQL. Limitations, stated honestly: write overhead and disk space are not measured, and before and after cannot be interleaved. The screenshot is a real saved recommendation; the saved history has no index simulation result, so we do not claim an index speed-up. Sources: simulator_service.py, index_ddl.py, docs/user-guide.md.");

// ================================================================================================ 12 Dashboard, history, slow queries
s = content("Dashboard, query history and slow queries", "MONITORING", "slate");
const pd1 = picture(s, "shot_dashboard_cards.png", 0.5, 1.4, 8.2, 2.1, "Dashboard cards: queries analyzed, slow queries, recommendations, successful optimizations");
caption(s, "Real screenshot: Dashboard at capture time (2026-11-03).", 0.5, 1.4 + pd1.h + 0.04, 8.2, 0.26);
const ph1 = picture(s, "shot_history_table.png", 0.5, 3.95, 4.4, 2.0, "Query History table");
const ps1 = picture(s, "shot_slow_queries.png", 5.0, 3.95, 3.7, 1.3, "Slow Queries: threshold setting");
caption(s, "Real screenshots: Query History and Slow Queries (default threshold 500 ms; no query is above it).", 5.0, 3.95 + ps1.h + 0.05, 3.7, 0.7);
s.addShape(SH.roundRect, { x: 0.5, y: 6.05, w: 8.2, h: 0.8, fill: { color: P.slateL }, line: { color: P.slate, width: 1 }, rectRadius: 0.05 });
s.addText([T("All three pages read the metadata database, querylens_meta.  ", { bold: true, color: P.slate }), T("Saved queries, plans, decisions and results come from there; nothing on these pages is typed in.", { color: P.text })], { x: 0.7, y: 6.05, w: 7.9, h: 0.8, fontFace: FONT, fontSize: 12.5, valign: "middle", margin: 0 });
listCard(s, 8.9, 1.4, 3.93, 1.75, "Dashboard", ["Queries analyzed", "Average execution time", "Slow queries", "Recommendations (index and rewrite)", "Successful optimizations: only a latest result that is clearly Faster"], "slate", { size: 11, space: 1 });
listCard(s, 8.9, 3.25, 3.93, 1.75, "Query History", ["Saved queries and their execution plans", "Recommendations and your decisions", "Benchmark and simulation results", "Search, filter, sort and reopen any analysis"], "slate", { size: 11, space: 1 });
listCard(s, 8.9, 5.1, 3.93, 1.75, "Slow Queries", ["Default threshold 500 ms, editable", "Slow = latest measured time above it", "Possible causes from the saved plan, not a diagnosis", "Re-measure: runs the query once after confirmation"], "orange", { size: 11, space: 1 });
s.addNotes("Everything the user does is remembered in QueryLens's own metadata database, querylens_meta: queries with their plan facts, every suggestion with its decision, every benchmark or simulation, and the settings. The Dashboard is computed from those saved rows. At capture time on 3 November 2026 it showed 13 saved queries, one with a measured time of 53.4 milliseconds, 18 recommendations, 12 index and 6 rewrite, and one benchmark whose verdict is Slower, so successful optimizations is zero. A rewrite or index counts as successful only when its latest result was clearly Faster. Query History keeps each query with its plans, recommendations, decisions and benchmark results and lets you reopen it. Slow Queries uses a threshold stored in QueryLens settings, 500 milliseconds by default; a query is slow when its latest measured time is above it, the causes shown are possibilities from the saved plan, and Re-measure runs the query once after a confirmation. At the default threshold the list is empty because the only measured query took about 53 milliseconds. This is not the MySQL slow query log. Sources: docs/user-guide.md, dashboard_service.py, slow_query_service.py.");

// ================================================================================================ 13 Testing, results, limitations, future
s = content("Testing, results and limitations", "TESTING · RESULTS", "green");
[["609", "backend tests collected", "pytest"], ["246", "frontend tests passed", "Vitest"], ["95%", "backend line coverage", "as reported in the project report"], ["OK", "production build", "succeeded"]].forEach((b, i) => {
  const x = 0.5 + i * 3.1;
  s.addShape(SH.roundRect, { x, y: 1.38, w: 2.95, h: 1.1, fill: { color: P.greenL }, line: { color: P.green, width: 1.25 }, rectRadius: 0.05 });
  s.addText([T(b[0], { fontSize: 30, bold: true, color: P.green }), T("  " + b[1], { fontSize: 12.5, bold: true, color: P.ink, breakLine: true }), T(b[2], { fontSize: 10.5, color: P.muted })], { x: x + 0.1, y: 1.4, w: 2.8, h: 1.06, fontFace: FONT, valign: "middle", margin: 0 });
});
const CW = 4.0, CG = 0.165;
listCard(s, 0.5, 2.65, CW, 4.2, "What the tests check", ["Read-only SELECT only, on every SQL route", "Password never in a response or saved row", "Connection validation: routes refuse without a session", "Optimization results: rejected rewrites hidden, inconclusive checks verify nothing", "Benchmark verdicts: slower stays Slower"], "green", { size: 13.5, space: 10 });
listCard(s, 0.5 + (CW + CG), 2.65, CW, 4.2, "Results (implemented)", ["Complete SQL analysis workflow, 11 pages", "8 rewrite rules", "9 advisories", "5 index rule categories", "Equivalence checking", "Statistical benchmarking", "Index Impact Simulator"], "purple", { size: 14, space: 10 });
listCard(s, 0.5 + 2 * (CW + CG), 2.65, CW, 4.2, "Limitations", ["One machine and one dataset", "Only 8 rewrite rules", "Equivalence is checked, not proven", "Index write cost is not measured", "MySQL 8 only", "No authentication", "Tests do not show any query is faster; no browser automation or load tests"], "orange", { size: 13.5, space: 10 });
s.addNotes("Testing statistics: 609 backend tests were collected with pytest and 246 frontend tests passed with Vitest, and the production build succeeded; these were re-checked on 26 November 2026. The 95 percent backend line coverage and the passing of all 609 backend tests come from the project's test report, docs/phase13-test-report.md, measured on 3 November 2026. What the tests check: only a read-only SELECT is accepted on every route that takes SQL, the password appears in no response and no saved row, routes that touch the database refuse without a session, rejected rewrites are never shown and an inconclusive equivalence check verifies nothing, and a slower benchmark stays labelled Slower. Results, all implemented: the full analysis workflow, eight rewrite rules, nine advisories, five index rule categories, equivalence checking, statistical benchmarking and the Index Simulator. Limitations: one machine and one dataset, only eight rewrite rules, equivalence is checked and not proven, index write cost is not measured, MySQL 8 only, no authentication; and the tests do not show that any query is faster, with no browser automation or load testing.");

// ================================================================================================ 14 Thank you
s = pres.addSlide({ masterName: "TITLE_DARK" });
slideNo += 1;
s.addText("Thank you", { placeholder: "title" });
s.addText("Questions?", { x: 0.7, y: 2.25, w: 7, h: 0.9, fontFace: FONT, fontSize: 44, bold: true, color: "8FB3F2", margin: 0 });
s.addText("QueryLens: SQL Query Performance Analyzer and Optimization System", { x: 0.7, y: 3.4, w: 8.5, h: 0.5, fontFace: FONT, fontSize: 20, color: P.onDark, margin: 0 });
s.addShape(SH.line, { x: 0.7, y: 4.3, w: 6.5, h: 0, line: { color: "334A6E", width: 1 } });
[["V Sriyans", "124AD0046"], ["Ch Mohith", "124AD0028"], ["B Ranjith", "124AD0037"]].forEach((m2, i) => {
  s.addText(m2[0], { x: 0.7, y: 4.55 + i * 0.5, w: 2.6, h: 0.42, fontFace: FONT, fontSize: 20, bold: true, color: P.white, valign: "middle", margin: 0 });
  s.addText(m2[1], { x: 3.3, y: 4.55 + i * 0.5, w: 2.6, h: 0.42, fontFace: MONO, fontSize: 17, color: P.onDark, valign: "middle", margin: 0 });
});
[["ANALYZE", "5B9BFF"], ["OPTIMIZE", "B79BFF"], ["VALIDATE", "4FD1A1"]].forEach((r, i) => {
  s.addShape(SH.rect, { x: 9.2, y: 4.55 + i * 0.5, w: 0.1, h: 0.36, fill: { color: r[1] }, line: { color: r[1], width: 0 } });
  s.addText(r[0], { x: 9.42, y: 4.55 + i * 0.5, w: 2.5, h: 0.36, fontFace: FONT, fontSize: 17, bold: true, color: r[1], valign: "middle", margin: 0 });
});
s.addNotes("Thank the audience and invite questions. Likely questions and short answers. Is it AI? No: it uses fixed rules written in Python, with no language model or external API. Where is the password stored? Nowhere: it is used once and held only in server memory, and the browser gets a session token. Can it change my data? Only the Index Simulator can, after approval and an exact-statement confirmation, and it can drop what it created. Why was the rewrite slower? The benchmark measured it on this data and machine; the rule is logically correct, but correct does not mean faster, and QueryLens reports the measurement. Does every recommendation improve performance? No: recommendations are suggestions with estimated benefits, and only a measurement shows the effect. Is equivalence proven? No, it is checked on the current data.");

if (slideNo !== TOTAL) throw new Error(`Expected ${TOTAL} slides, built ${slideNo}`);

(async () => {
  const out = path.join(__dirname, "QueryLens_Project_Presentation.pptx");
  await pres.writeFile({ fileName: out });
  console.log("wrote", out, "with", slideNo, "slides");
})();
