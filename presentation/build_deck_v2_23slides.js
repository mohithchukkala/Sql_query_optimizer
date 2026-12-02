// Builds QueryLens_Project_Presentation.pptx (23 slides, editable, speaker notes on every slide).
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
// Blue = SQL analysis and execution plans. Purple = optimization and recommendations. Green = verification and successful results.
// Orange/red = warnings, regressions and performance problems. Slate = storage, history and neutral infrastructure.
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
const TOTAL = 23;

pres.defineSlideMaster({
  title: "TITLE_DARK", background: { color: P.ink },
  objects: [{ placeholder: { options: { name: "title", type: "title", x: 0.7, y: 1.05, w: 7.6, h: 1.1, fontFace: FONT, fontSize: 60, bold: true, color: P.white, align: "left", valign: "middle", margin: 0 }, text: "" } }],
});
pres.defineSlideMaster({
  title: "CONTENT", background: { color: P.white },
  objects: [
    { placeholder: { options: { name: "title", type: "title", x: 0.5, y: 0.62, w: 12.3, h: 0.62, fontFace: FONT, fontSize: 30, bold: true, color: P.ink, align: "left", valign: "middle", margin: 0 }, text: "" } },
    { line: { x: 0.5, y: 7.0, w: 12.33, h: 0, line: { color: P.line, width: 0.75 } } },
    { text: { text: "QueryLens  |  SQL Query Performance Analyzer and Optimization System  |  B.Tech DBMS project", options: { x: 0.5, y: 7.06, w: 10.5, h: 0.3, fontFace: FONT, fontSize: 10.5, color: P.muted, margin: 0 } } },
  ],
  slideNumber: { x: 12.0, y: 7.06, w: 0.83, h: 0.3, fontFace: FONT, fontSize: 10.5, color: P.muted, align: "right" },
});

// ------------------------------------------------------------------------------------------------ helpers
let slideNo = 0;
function content(title, chipText, tone, subtitle) {
  const s = pres.addSlide({ masterName: "CONTENT" });
  slideNo += 1;
  const [c] = TONE[tone];
  s.addText(title, { placeholder: "title" });
  s.addShape(SH.roundRect, { x: 0.5, y: 0.3, w: 0.16 + chipText.length * 0.092, h: 0.27, fill: { color: c }, line: { color: c, width: 0 }, rectRadius: 0.05, objectName: "Section tag" });
  s.addText(chipText, { x: 0.5, y: 0.3, w: 0.16 + chipText.length * 0.092, h: 0.27, fontFace: FONT, fontSize: 10, bold: true, color: P.white, align: "center", valign: "middle", margin: 0, charSpacing: 1, objectName: "Section tag text" });
  if (subtitle) s.addText(subtitle, { x: 0.5, y: 1.27, w: 12.3, h: 0.42, fontFace: FONT, fontSize: 16, color: P.muted, valign: "middle", margin: 0, objectName: "Takeaway" });
  return s;
}

const T = (text, o = {}) => ({ text, options: o });

// A tinted card with a coloured left edge. head and body are optional.
function card(s, x, y, w, h, head, body, tone, o = {}) {
  const [c, l] = TONE[tone];
  s.addShape(SH.roundRect, { x, y, w, h, fill: { color: o.fill ?? l }, line: { color: o.border ?? P.line, width: 0.75 }, rectRadius: 0.05, objectName: `Card ${head ?? ""}` });
  s.addShape(SH.rect, { x, y: y + 0.06, w: 0.07, h: h - 0.12, fill: { color: c }, line: { color: c, width: 0 }, objectName: "Card edge" });
  const runs = [];
  if (head) runs.push(T(head, { bold: true, fontSize: o.headSize ?? 15, color: o.headColor ?? c, breakLine: !!body }));
  if (body) runs.push(T(body, { fontSize: o.size ?? 13, color: P.text }));
  s.addText(runs, { x: x + 0.17, y: y + 0.04, w: w - 0.27, h: h - 0.08, fontFace: FONT, valign: o.valign ?? "top", margin: [3, 3, 3, 3], paraSpaceAfter: o.space ?? 2, objectName: `Card text ${head ?? ""}` });
}

// Plain bullet list.
function bullets(s, items, x, y, w, h, o = {}) {
  const runs = items.map((t, i) => (typeof t === "string"
    ? T(t, { bullet: { indent: 16 }, breakLine: i < items.length - 1, paraSpaceAfter: o.space ?? 6 })
    : T(t.text, { ...t.options, bullet: { indent: 16 }, breakLine: i < items.length - 1, paraSpaceAfter: o.space ?? 6 })));
  s.addText(runs, { x, y, w, h, fontFace: FONT, fontSize: o.size ?? 15, color: P.text, valign: "top", margin: [2, 2, 2, 2], objectName: o.name ?? "Bullets" });
}

function arrow(s, x1, y1, x2, y2, color = P.slate, width = 2) {
  s.addShape(SH.line, { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1) || 0.001, h: Math.abs(y2 - y1) || 0.001, flipH: x2 < x1, flipV: y2 < y1, line: { color, width, endArrowType: "triangle" }, objectName: "Arrow" });
}

function circle(s, x, y, d, label, tone, size = 14) {
  const [c] = TONE[tone];
  s.addShape(SH.ellipse, { x, y, w: d, h: d, fill: { color: c }, line: { color: c, width: 0 }, objectName: "Step marker" });
  s.addText(String(label), { x, y, w: d, h: d, fontFace: FONT, fontSize: size, bold: true, color: P.white, align: "center", valign: "middle", margin: 0 });
}

function label(s, text, x, y, w, color = P.ink, size = 16) {
  s.addText(text, { x, y, w, h: 0.34, fontFace: FONT, fontSize: size, bold: true, color, margin: 0, valign: "middle" });
}

function picture(s, file, x, y, maxW, maxH, alt) {
  const p = img(file); const d = fit(p, maxW, maxH);
  s.addImage({ path: p, x, y, w: d.w, h: d.h, altText: alt });
  s.addShape(SH.rect, { x, y, w: d.w, h: d.h, line: { color: "B8C2D1", width: 1 }, objectName: "Screenshot frame" });
  return d;
}

function caption(s, text, x, y, w, h = 0.3, color = P.muted) {
  s.addText(text, { x, y, w, h, fontFace: FONT, fontSize: 11.5, italic: true, color, margin: 0, valign: "top", objectName: "Caption" });
}

// SQL runs. {{bad:...}} marks the fragment a rule removes, {{good:...}} the fragment it produces; keywords are bold.
const KW = /\b(SELECT|FROM|WHERE|JOIN|ON|GROUP BY|HAVING|ORDER BY|AND|OR|IN|AS|LIMIT|NOT|LIKE|UNION|ALL|CREATE INDEX|DROP INDEX|OFFSET|LEFT|IS|NULL|EXISTS|DESC|ASC|BY)\b/;
function sqlRuns(src, size) {
  const runs = [];
  const newline = () => {
    if (!runs.length) runs.push(T(" ", { fontFace: MONO, fontSize: size }));
    runs[runs.length - 1].options.breakLine = true;
  };
  // Highlight markers may span several lines, so split the whole text first and the lines afterwards.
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

// A code box with a tag (BEFORE, AFTER ...) and a coloured edge.
function code(s, x, y, w, h, src, o = {}) {
  const edge = o.edge ?? P.slate;
  s.addShape(SH.rect, { x, y, w, h, fill: { color: P.code }, line: { color: P.line, width: 0.75 }, objectName: `Code ${o.tag ?? ""}` });
  s.addShape(SH.rect, { x, y, w: 0.07, h, fill: { color: edge }, line: { color: edge, width: 0 }, objectName: "Code edge" });
  if (o.tag) s.addText(o.tag, { x: x + 0.16, y: y + 0.03, w: w - 0.3, h: 0.2, fontFace: FONT, fontSize: 9.5, bold: true, color: edge, margin: 0, charSpacing: 1, valign: "middle" });
  s.addText(sqlRuns(src, o.size ?? 11), { x: x + 0.16, y: y + (o.tag ? 0.23 : 0.05), w: w - 0.26, h: h - (o.tag ? 0.27 : 0.1), fontFace: MONO, valign: "top", margin: [1, 2, 1, 2], paraSpaceAfter: 0, objectName: "SQL text" });
}

// One rewrite rule: header, before/after SQL, and three labelled rows.
function ruleDetail(s, x, y, w, H, r, fs = 13) {
  s.addShape(SH.rect, { x, y, w, h: 0.62, fill: { color: P.purple }, line: { color: P.purple, width: 0 }, objectName: `Rule header ${r.num}` });
  s.addText([T(`RULE ${r.num}  ·  ${r.code}`, { fontSize: 10.5, bold: true, color: "E3D8FA", breakLine: true, charSpacing: 1 }),
             T(r.title, { fontSize: 16, bold: true, color: P.white })],
    { x: x + 0.15, y: y + 0.02, w: w - 0.3, h: 0.58, fontFace: FONT, valign: "middle", margin: 0 });
  let cy = y + 0.68;
  code(s, x, cy, w, r.beforeH, r.before, { tag: "ORIGINAL SQL PATTERN", edge: P.red, size: 11 });
  cy += r.beforeH + 0.06;
  code(s, x, cy, w, r.afterH, r.after, { tag: "AFTER THE REWRITE", edge: P.green, size: 11 });
  cy += r.afterH + 0.1;
  const rowH = (y + H - cy) / 3;
  [["FIRES WHEN", r.fires, P.purple], ["WHY IT CAN HELP", r.why, P.green], ["NOT APPLIED / UNSAFE WHEN", r.limits, P.orange]].forEach((row, i) => {
    const ry = cy + i * rowH;
    s.addShape(SH.line, { x, y: ry, w, h: 0, line: { color: P.line, width: 0.75 } });
    s.addText([T(row[0] + "  ", { bold: true, fontSize: 10, color: row[2], charSpacing: 0.5 }), T(row[1], { fontSize: fs, color: P.text })],
      { x: x + 0.04, y: ry + 0.03, w: w - 0.08, h: rowH - 0.04, fontFace: FONT, valign: "top", margin: [1, 1, 1, 1], objectName: `Rule row ${i}` });
  });
}

function pill(s, x, y, w, text, tone, o = {}) {
  const [c, l] = TONE[tone];
  s.addShape(SH.roundRect, { x, y, w, h: o.h ?? 0.3, fill: { color: o.solid ? c : l }, line: { color: c, width: 1 }, rectRadius: 0.12, objectName: "Pill" });
  s.addText(text, { x, y, w, h: o.h ?? 0.3, fontFace: FONT, fontSize: o.size ?? 11.5, bold: true, color: o.solid ? P.white : c, align: "center", valign: "middle", margin: 0 });
}

// ================================================================================================ 1 Title
let s = pres.addSlide({ masterName: "TITLE_DARK" });
slideNo += 1;
s.addText("QueryLens", { placeholder: "title" });
s.addText("SQL Query Performance Analyzer and Optimization System", { x: 0.7, y: 2.15, w: 7.4, h: 0.9, fontFace: FONT, fontSize: 26, color: P.onDark, valign: "top", margin: 0 });
s.addText("B.Tech DBMS project", { x: 0.7, y: 0.62, w: 4, h: 0.3, fontFace: FONT, fontSize: 13, bold: true, color: "8FB3F2", margin: 0, charSpacing: 2 });
[["ANALYZE", "how MySQL runs a query", "5B9BFF"], ["OPTIMIZE", "with explicit rules, not AI", "B79BFF"], ["VALIDATE", "and measure whether it really helps", "4FD1A1"]].forEach((r, i) => {
  const y = 3.3 + i * 0.5;
  s.addShape(SH.rect, { x: 0.7, y: y + 0.08, w: 0.12, h: 0.28, fill: { color: r[2] }, line: { color: r[2], width: 0 } });
  s.addText([T(r[0] + "  ", { bold: true, color: r[2], fontSize: 17 }), T(r[1], { color: P.white, fontSize: 17 })], { x: 0.95, y, w: 6.6, h: 0.44, fontFace: FONT, valign: "middle", margin: 0 });
});
s.addShape(SH.line, { x: 0.7, y: 5.05, w: 7.2, h: 0, line: { color: "334A6E", width: 1 } });
s.addText("TEAM", { x: 0.7, y: 5.18, w: 2, h: 0.28, fontFace: FONT, fontSize: 11, bold: true, color: "8FB3F2", margin: 0, charSpacing: 2 });
[["V Sriyans", "124AD0046"], ["Ch Mohith", "124AD0028"], ["B Ranjith", "124AD0037"]].forEach((m, i) => {
  s.addText(m[0], { x: 0.7, y: 5.5 + i * 0.4, w: 2.4, h: 0.38, fontFace: FONT, fontSize: 18, bold: true, color: P.white, valign: "middle", margin: 0 });
  s.addText(m[1], { x: 3.1, y: 5.5 + i * 0.4, w: 2.4, h: 0.38, fontFace: MONO, fontSize: 16, color: P.onDark, valign: "middle", margin: 0 });
});
{
  const p1 = img("shot_dashboard_cards.png"); const d1 = fit(p1, 4.9, 1.6);
  s.addImage({ path: p1, x: 8.2, y: 1.2, w: d1.w, h: d1.h, altText: "The QueryLens Dashboard" });
  s.addShape(SH.rect, { x: 8.2, y: 1.2, w: d1.w, h: d1.h, line: { color: "334A6E", width: 1 } });
  s.addText("Real screenshot: the Dashboard of the finished application.", { x: 8.2, y: 1.2 + d1.h + 0.06, w: 4.9, h: 0.3, fontFace: FONT, fontSize: 11.5, italic: true, color: P.onDark, margin: 0, valign: "top" });
  const y2 = 1.2 + d1.h + 0.6;
  const p2 = img("shot_benchmark_result.png"); const d2 = fit(p2, 4.9, 1.6);
  s.addImage({ path: p2, x: 8.2, y: y2, w: d2.w, h: d2.h, altText: "A recorded benchmark: the rewrite was slower" });
  s.addShape(SH.rect, { x: 8.2, y: y2, w: d2.w, h: d2.h, line: { color: "334A6E", width: 1 } });
  s.addText("Real screenshot: a recorded benchmark. The rewrite was slower, and QueryLens says so.", { x: 8.2, y: y2 + d2.h + 0.06, w: 4.9, h: 0.5, fontFace: FONT, fontSize: 11.5, italic: true, color: P.onDark, margin: 0, valign: "top" });
}
s.addNotes("Welcome. We are V Sriyans, Ch Mohith and B Ranjith, and this is QueryLens, our DBMS project. Say the one-sentence idea first: QueryLens is a web tool for MySQL. You give it a SELECT query and it does three things. First it analyzes: it shows how MySQL plans to run the query. Second it optimizes: it suggests rewrites and indexes using explicit, predefined rules. There is no AI, no language model and no external service anywhere in the project. Third it validates and measures: it checks that a rewrite returns the same rows and times it honestly, and it will tell you when a change makes things slower. The screenshot on the right is a real capture of the finished application's Dashboard. Those three words, analyze, optimize and validate, are the structure of the whole talk.");

// ================================================================================================ 2 Problem
s = content("Why slow queries are hard to fix", "PROBLEM", "slate", "Finding the cause is hard, and a plausible fix can still make the query slower.");
[["A slow query makes pages and reports wait", "One badly written SELECT can hold up a whole screen."],
 ["On a big table MySQL may read every row", "Answering one question can mean scanning 200,000 or 500,000 rows."],
 ["Execution plans are hard to read", "Cost units, access types and row estimates are not obvious to a beginner."],
 ["A suggested fix may not help", "Only a measurement can tell; a rewrite is not automatically faster."]].forEach((r, i) => {
  const y = 1.9 + i * 0.8;
  circle(s, 0.5, y + 0.04, 0.5, i + 1, "slate", 16);
  s.addText([T(r[0], { bold: true, fontSize: 17, color: P.ink, breakLine: true }), T(r[1], { fontSize: 13.5, color: P.muted })], { x: 1.15, y, w: 5.9, h: 0.7, fontFace: FONT, valign: "top", margin: 0 });
});
s.addShape(SH.roundRect, { x: 7.2, y: 1.9, w: 5.63, h: 2.65, fill: { color: P.soft }, line: { color: P.line, width: 0.75 }, rectRadius: 0.05 });
s.addText("Illustration (not measured data)", { x: 7.4, y: 1.96, w: 5.2, h: 0.28, fontFace: FONT, fontSize: 11.5, italic: true, color: P.muted, margin: 0 });
card(s, 7.4, 2.3, 2.6, 2.1, "Without a suitable index", "MySQL may have to read every row of the table and keep the ones that match.", "red", { size: 14, headSize: 15 });
card(s, 10.15, 2.3, 2.5, 2.1, "With a suitable index", "MySQL can jump straight to the matching rows.", "green", { size: 14, headSize: 15 });
label(s, "QueryLens answers with three steps", 0.5, 4.95, 8);
[["1  ANALYZE", "Explain how MySQL runs the query, in plain English", "blue"], ["2  OPTIMIZE", "Suggest rewrites and indexes with fixed rules and reasons", "purple"], ["3  VALIDATE", "Check the same rows come back, then measure honestly", "green"]].forEach((r, i) => {
  const x = 0.5 + i * 4.15;
  const [c, l] = TONE[r[2]];
  s.addShape(SH.roundRect, { x, y: 5.4, w: 3.95, h: 1.4, fill: { color: l }, line: { color: c, width: 1.25 }, rectRadius: 0.05 });
  s.addText([T(r[0], { bold: true, fontSize: 18, color: c, breakLine: true }), T(r[1], { fontSize: 14, color: P.text })], { x: x + 0.18, y: 5.44, w: 3.6, h: 1.32, fontFace: FONT, valign: "middle", margin: 0 });
  if (i < 2) arrow(s, x + 3.97, 6.1, x + 4.13, 6.1, P.slate, 2);
});
s.addNotes("Keep this short and plain. A query is slow when MySQL reads far more rows than it needs. The usual reason is a missing index, but beginners cannot easily see that from an execution plan, and even when a tool suggests a fix, nobody knows whether it helps until it is measured. The two boxes on the right are an illustration, not measured data. Our demo database, generated by database/sample_data.sql, has 200,000 employees and 500,000 orders with some columns deliberately left without an index so that there is something to find. The bottom row is the spine of the talk: analyze, optimize, validate. Each later slide is tagged with the colour of its stage: blue for analysis, purple for optimization, green for validation, and orange or red for warnings and regressions.");

// ================================================================================================ 3 Objectives and pages
s = content("Objectives and the 11 pages we built", "SCOPE", "slate", "A complete loop: connect, analyze, optimize, validate, remember.");
label(s, "Objectives", 0.5, 1.9, 5);
bullets(s, ["Connect to MySQL and run a query safely (one read-only SELECT, limited time and rows)",
            "Explain how MySQL executes it, with plain-English steps",
            "Suggest rewrites, warnings and indexes, each with reasons and drawbacks",
            "Let the user approve each suggestion; nothing changes automatically",
            "Verify the result and measure honestly before claiming any improvement"], 0.5, 2.3, 5.4, 3.3, { size: 15.5, space: 9 });
card(s, 0.5, 5.65, 5.4, 1.15, "Built on rules, not AI", "8 rewrite rules, 9 advisories and 5 index rules, all explicit Python in the source. Every suggestion is explainable.", "purple", { size: 13.5, headSize: 15 });
const pages = [["Database Connection", "blue"], ["SQL Query Editor", "blue"], ["Query Analysis", "blue"], ["Execution Plan", "blue"],
               ["Recommendations", "purple"], ["Performance Comparison", "green"], ["Index Simulator", "green"], ["Slow Queries", "orange"],
               ["Query History", "slate"], ["Dashboard", "slate"], ["System Status", "slate"]];
pages.forEach((p, i) => {
  const col = i % 3, row = Math.floor(i / 3);
  const [c, l] = TONE[p[1]];
  const x = 6.3 + col * 2.2, y = 1.95 + row * 0.98;
  s.addShape(SH.roundRect, { x, y, w: 2.08, h: 0.84, fill: { color: l }, line: { color: c, width: 1.25 }, rectRadius: 0.05 });
  s.addText(p[0], { x: x + 0.05, y, w: 1.98, h: 0.84, fontFace: FONT, fontSize: 14, bold: true, color: P.ink, align: "center", valign: "middle", margin: 2 });
});
[["Analyze", "blue"], ["Optimize", "purple"], ["Validate", "green"], ["Warn", "orange"], ["Remember", "slate"]].forEach((l, i) => pill(s, 6.3 + i * 1.32, 5.98, 1.22, l[0], l[1], { size: 11 }));
caption(s, "The 11 pages of the finished application, named exactly as in its sidebar and coloured by the stage they serve.", 6.3, 6.38, 6.5, 0.45);
s.addNotes("These are the objectives and the pages we actually built. The names are exactly the sidebar names of the application, and the colours show which stage each page serves. Blue pages help you understand a query: Database Connection, SQL Query Editor, Query Analysis and Execution Plan. Purple is Recommendations, where the rules propose changes. Green pages validate: Performance Comparison benchmarks a rewrite, and the Index Simulator tries an approved index for real. Orange is Slow Queries, which flags problems. Grey pages remember and summarize: Query History, Dashboard and System Status. The bottom-left box is the key point for the examiners: the optimization is rule based. There are eight rewrite rules, nine advisory warnings and five index rules in the source code, so every suggestion can be explained and traced to a rule. Sources: README.md and docs/architecture.md section 6.");

// ================================================================================================ 4 Architecture
s = content("System architecture", "ARCHITECTURE", "slate", "Every query is parsed and validated before any engine or MySQL sees it.");
const chain = [["User", "uses a web browser"], ["React frontend", "11 pages · Vite · CodeMirror · React Flow · Recharts"], ["FastAPI backend", "REST /api · session token · Pydantic"],
               ["SQLGlot parser and validator", "exactly one read-only SELECT, or the request stops"], ["Analysis and optimization engines", "seven functions, shown on the right"]];
chain.forEach((c, i) => {
  const y = 1.9 + i * 0.86;
  const last = i === 4;
  s.addShape(SH.roundRect, { x: 0.5, y, w: 3.7, h: 0.64, fill: { color: last ? P.ink : (i === 3 ? P.blueL : P.slateL) }, line: { color: last ? P.ink : (i === 3 ? P.blue : P.slate), width: 1.25 }, rectRadius: 0.05 });
  s.addText([T(c[0], { bold: true, fontSize: 14, color: last ? P.white : P.ink, breakLine: true }), T(c[1], { fontSize: 11, color: last ? P.onDark : P.muted })], { x: 0.6, y, w: 3.5, h: 0.64, fontFace: FONT, valign: "middle", margin: 0 });
  if (i < 4) arrow(s, 2.35, y + 0.64, 2.35, y + 0.86, P.slate, 2);
});
arrow(s, 2.35, 1.9 + 4 * 0.86 + 0.64, 2.35, 6.12, P.slate, 2);
card(s, 0.5, 6.12, 1.8, 0.7, "MySQL 8", "querylens_demo (analyzed data)", "orange", { size: 10, headSize: 12.5, space: 0 });
card(s, 2.4, 6.12, 1.8, 0.7, "MySQL 8", "querylens_meta (history)", "slate", { size: 10, headSize: 12.5, space: 0 });
const mods = [
  ["Query execution", "SELECT only, read-only transaction, 10 s limit, 1,000 rows", "blue"],
  ["Query analysis", "EXPLAIN / EXPLAIN ANALYZE into a plan tree and findings", "blue"],
  ["Rewrite optimization", "8 rules on the SQLGlot tree; each rewrite checked with EXPLAIN", "purple"],
  ["Index recommendation", "5 index rules; selectivity from read-only COUNT queries", "purple"],
  ["Equivalence checking", "runs both queries, compares columns and rows (up to 20,000)", "green"],
  ["Performance benchmarking", "warm-up, alternating runs, statistical verdict", "green"],
  ["Metadata storage", "history, decisions, results and settings in querylens_meta", "slate"],
  ["Index Simulator (only DDL)", "CREATE / DROP INDEX, after the user confirms the exact statement", "red"],
];
mods.forEach((m, i) => {
  const col = i % 2, row = Math.floor(i / 2);
  card(s, 4.55 + col * 4.2, 1.9 + row * 1.07, 4.08, 0.98, m[0], m[1], m[2], { size: 12, headSize: 14, space: 0 });
});
[["Blue: analysis", "blue"], ["Purple: optimization", "purple"], ["Green: verification", "green"], ["Grey: storage", "slate"], ["Red: changes the database", "red"]].forEach((l, i) => pill(s, 4.55 + i * 1.66, 6.6, 1.6, l[0], l[1], { size: 9.5, h: 0.27 }));
s.addText("Two databases, two MySQL accounts: querylens_dev (SELECT, INDEX on the analyzed data) and querylens_app (QueryLens's own tables). The password is used once and kept only in server memory.", { x: 4.55, y: 6.2, w: 8.28, h: 0.36, fontFace: FONT, fontSize: 10.5, color: P.muted, margin: 0, valign: "middle" });
s.addNotes("Read the left column top to bottom: the user works in the React frontend; it talks to the FastAPI backend through /api; every query then goes through the SQLGlot parser and validator, which only lets a single read-only SELECT through; the analysis and optimization engines do the work; and they talk to MySQL. There are two separate databases on the MySQL server. The analyzed data, querylens_demo, is read by an account that can only SELECT and create or drop an index. QueryLens keeps its own history, recommendations, benchmark results and settings in a separate database, querylens_meta, with a different account, so QueryLens's notes can never damage the analyzed data. The right side separates the seven functions the evaluators asked about: query execution, query analysis, rewrite optimization, index recommendation, equivalence checking, performance benchmarking and metadata storage. The red box is the Index Simulator: it is the only code in the whole project that changes a database structure, and it can only issue CREATE INDEX and DROP INDEX after the user confirms. The password typed on the Connection page is used once; the browser only receives an opaque session token. Sources: docs/architecture.md sections 1 to 4.");

// ================================================================================================ 5 Technology stack
s = content("Technology stack", "TECHNOLOGY", "slate", "Standard open-source tools. Nothing outside this list is used, in particular no AI service.");
const stack = [
  ["Frontend", "blue", [["React 18", "user interface, 11 pages"], ["Vite", "dev server and production build"], ["React Router", "page navigation"], ["CodeMirror", "SQL editor with suggestions"], ["React Flow", "execution plan diagram"], ["Recharts", "benchmark and dashboard charts"], ["Plain CSS", "no CSS framework"]]],
  ["Backend", "purple", [["Python 3.12", "language"], ["FastAPI", "REST API under /api"], ["SQLAlchemy", "database connections"], ["PyMySQL", "MySQL driver"], ["SQLGlot", "parses and rewrites SQL"], ["Pydantic", "request and response models"]]],
  ["Database", "orange", [["MySQL 8", "8.0.18+ for EXPLAIN ANALYZE"], ["querylens_demo", "the sample data we analyze"], ["querylens_meta", "QueryLens's own history"], ["querylens_dev", "SELECT, INDEX on the demo data"], ["querylens_app", "all rights on querylens_meta"]]],
];
stack.forEach((col, i) => {
  const x = 0.5 + i * 4.15;
  const [c, l] = TONE[col[1]];
  s.addShape(SH.rect, { x, y: 1.9, w: 4.0, h: 0.46, fill: { color: c }, line: { color: c, width: 0 } });
  s.addText(col[0], { x: x + 0.15, y: 1.9, w: 3.7, h: 0.46, fontFace: FONT, fontSize: 17, bold: true, color: P.white, valign: "middle", margin: 0 });
  s.addShape(SH.rect, { x, y: 2.36, w: 4.0, h: 3.5, fill: { color: l }, line: { color: P.line, width: 0.75 } });
  col[2].forEach((t, j) => {
    s.addText([T(t[0], { bold: true, color: P.ink, fontSize: 14 }), T("   " + t[1], { color: P.muted, fontSize: 12 })], { x: x + 0.15, y: 2.45 + j * 0.47, w: 3.75, h: 0.42, fontFace: FONT, valign: "middle", margin: 0 });
  });
});
card(s, 0.5, 6.0, 8.2, 0.82, "What is not used", "No AI or language model, no external AI API, no machine-learning model, no cloud service. All recommendations come from predefined Python rules.", "red", { size: 13, headSize: 15, valign: "middle" });
card(s, 8.85, 6.0, 3.98, 0.82, "Testing tools", "pytest (backend) and Vitest (frontend)", "slate", { size: 13, headSize: 15, valign: "middle" });
s.addNotes("This list is taken from backend/requirements.txt and frontend/package.json. Frontend: React 18 with Vite, React Router for the pages, CodeMirror for the SQL editor, React Flow for the plan diagram, Recharts for the charts, and plain CSS with no framework. Backend: Python 3.12 with FastAPI, SQLAlchemy and the PyMySQL driver, SQLGlot to parse and rewrite SQL, and Pydantic for the request and response models. Database: MySQL 8, where EXPLAIN ANALYZE needs 8.0.18 or later. There are two databases and two MySQL accounts. The red box is deliberate and important: there is no AI, no language model, no external API and no machine-learning model. Every recommendation is generated by predefined Python rules that you can read.");

// ================================================================================================ 6 Workflow
s = content("User workflow: what you do and what happens inside", "WORKFLOW", "slate", "Nine steps. Only the Index Simulator can ever change the database, and only after an explicit confirmation.");
const wf = [
  ["Database Connection", "Enter host, user, password, database", "Opens a session in memory; the browser gets only a token", "blue"],
  ["SQL Query Editor", "Write one SELECT, press Execute", "SQLGlot parses and validates; runs read-only with limits", "blue"],
  ["Query Analysis", "Explain plan, or Run EXPLAIN ANALYZE", "Asks MySQL for the plan; builds steps and findings", "blue"],
  ["Execution Plan", "View the diagram, click a node", "Turns the same real plan into a graph", "blue"],
  ["Recommendations", "Press Analyze query", "Runs rewrite rules, advisories and index rules", "purple"],
  ["Approve", "Approve or reject a suggestion", "Records the decision only; nothing is run or changed", "purple"],
  ["Equivalence check", "Confirm the check", "Runs both queries read-only; compares the rows", "green"],
  ["Performance Comparison / Index Simulator", "Confirm a benchmark or an index", "Timed runs and a verdict; the simulator creates and measures the index", "green"],
  ["History and Dashboard", "Open the saved pages", "Reads QueryLens's saved results", "slate"],
];
const cw = 1.33, gap = 0.0475;
wf.forEach((w, i) => {
  const x = 0.5 + i * (cw + gap);
  const [c, l] = TONE[w[3]];
  s.addShape(SH.rect, { x, y: 1.9, w: cw, h: 0.07, fill: { color: c }, line: { color: c, width: 0 } });
  circle(s, x + 0.02, 2.05, 0.36, i + 1, w[3], 13);
  s.addText(w[0], { x, y: 2.46, w: cw, h: 0.66, fontFace: FONT, fontSize: 11.5, bold: true, color: P.ink, valign: "top", margin: 0 });
  s.addShape(SH.roundRect, { x, y: 3.18, w: cw, h: 1.22, fill: { color: P.white }, line: { color: P.line, width: 1 }, rectRadius: 0.04 });
  s.addText([T("YOU", { fontSize: 8.5, bold: true, color: P.muted, charSpacing: 2, breakLine: true }), T(w[1], { fontSize: 12, color: P.text })], { x: x + 0.04, y: 3.2, w: cw - 0.08, h: 1.18, fontFace: FONT, valign: "top", margin: [3, 3, 3, 3] });
  arrow(s, x + cw / 2, 4.42, x + cw / 2, 4.72, c, 1.5);
  s.addShape(SH.roundRect, { x, y: 4.74, w: cw, h: 1.78, fill: { color: l }, line: { color: c, width: 1 }, rectRadius: 0.04 });
  s.addText([T("QUERYLENS", { fontSize: 8.5, bold: true, color: c, charSpacing: 2, breakLine: true }), T(w[2], { fontSize: 12, color: P.text })], { x: x + 0.04, y: 4.76, w: cw - 0.08, h: 1.74, fontFace: FONT, valign: "top", margin: [3, 3, 3, 3] });
});
caption(s, "Steps 6 and 7 can be done in either order. A rewrite needs both an approval and a verified equivalence before it can be benchmarked; an index needs only an approval.", 0.5, 6.62, 12.3, 0.3);
s.addNotes("This is the path a user follows, left to right, using the real page names. The top row is what the user does; the bottom row is what QueryLens does inside. Steps one to four are blue because they are about understanding the query: connect, write a SELECT, ask for the plan, and look at it as a diagram. The validator in step two parses the query with SQLGlot and refuses anything that is not a single read-only SELECT. Steps five and six are purple: the rules propose rewrites and indexes, and approving only records the decision, nothing is run. Steps seven and eight are green: the equivalence check runs both queries and compares the rows, and then either a benchmark or the Index Simulator measures whether the change helps. The Simulator is the only step that can change the database and only after the user confirms the exact statement. Step nine reads the saved history. A small point for the examiners: for a rewrite, both approval and verified equivalence are needed before benchmarking, and the order is free. Sources: docs/user-guide.md.");

// ================================================================================================ 7 SQL analysis
s = content("SQL analysis: EXPLAIN versus EXPLAIN ANALYZE", "SQL ANALYSIS", "blue", "One asks MySQL how it would run the query. The other runs it and measures.");
card(s, 0.5, 1.9, 6.05, 1.35, "EXPLAIN  →  an estimate", "MySQL describes its planned execution. The query is NOT executed. The page shows the badge \"Estimate only\".", "blue", { size: 13.5, headSize: 16 });
card(s, 6.78, 1.9, 6.05, 1.35, "EXPLAIN ANALYZE  →  a measurement", "The query IS executed once (read-only, 10 s limit) and real time and rows are added. Asks for confirmation above 200,000 estimated rows.", "green", { size: 13.5, headSize: 16 });
label(s, "Four numbers, always labelled", 0.5, 3.42, 6);
[["Estimated cost", "optimizer units, never seconds", "blue"], ["Estimated rows", "optimizer's guess from statistics", "blue"], ["Actual time", "measured in ms (ANALYZE only)", "green"], ["Actual rows", "rows really read or returned", "green"]].forEach((n, i) => {
  const col = i % 2, row = Math.floor(i / 2);
  card(s, 0.5 + col * 3.07, 3.82 + row * 0.98, 2.98, 0.88, n[0], n[1], n[2], { size: 12, headSize: 14.5, space: 0 });
});
label(s, "Reading a plan", 0.5, 5.85, 6);
[["Full table scan", "red", 1.45], ["Index lookup", "green", 1.25], ["Filesort", "orange", 1.0], ["Temporary table", "orange", 1.5]].reduce((x, p) => { pill(s, x, 6.25, p[2], p[0], p[1], { size: 11, h: 0.32 }); return x + p[2] + 0.1; }, 0.5);
s.addText("scan = access type ALL (reads every row)  ·  lookup = ref, eq_ref, const", { x: 0.5, y: 6.62, w: 6.2, h: 0.28, fontFace: FONT, fontSize: 10.5, color: P.muted, margin: 0 });
label(s, "Example plan (illustrative)", 6.78, 3.42, 6);
code(s, 6.78, 3.82, 6.05, 1.0, "-> {{bad:Filter: (employees.department_id = 10)}}  (cost=20,000 rows=20,000)\n     -> {{bad:Table scan on employees}}  (cost=20,000 rows=200,000)", { tag: "EXPLAIN: ESTIMATE ONLY, THE QUERY IS NOT RUN", edge: P.blue, size: 10 });
code(s, 6.78, 4.95, 6.05, 1.0, "-> Filter: (employees.department_id = 10)  (actual time=.. rows=10,000 loops=1)\n     -> Table scan on employees  (actual time=.. rows=200,000 loops=1)", { tag: "EXPLAIN ANALYZE: ADDS ACTUAL TIME AND ROWS", edge: P.green, size: 9 });
caption(s, "Illustration of the format only; the numbers are examples, not a recorded result. Rows follow the demo table size (200,000).", 6.78, 6.05, 6.05, 0.5);
s.addNotes("This is the difference to get right. EXPLAIN only asks MySQL for its plan; the query is not run, so everything on the page is an estimate and the page says so with the badge Estimate only. EXPLAIN ANALYZE actually executes the query once, read-only with the ten second limit, and adds the measured time and rows. If MySQL expects to read more than 200,000 rows QueryLens asks the user to confirm first. The four numbers are always kept apart. Estimated cost is MySQL's own relative score in units and is never seconds. Estimated rows is a guess from table statistics. Actual time and actual rows exist only after EXPLAIN ANALYZE. In a plan, look for a full table scan, which is access type ALL and means every row is read; compare it with an index lookup, access types ref, eq_ref or const. A filesort is an extra sorting pass because no index gives the order, and a temporary table is an internal table MySQL builds, for example for GROUP BY. The plan on the right is an illustration of the tree format for the query on employees.department_id; the numbers are examples and not a recorded result, but the row count of 200,000 matches the demo table. Sources: docs/user-guide.md sections 4 and 5, backend/app/analyzers/plan_analyzer.py.");

// ================================================================================================ 8 Rewrite engine overview
s = content("Rule-based SQL rewrite engine", "OPTIMIZATION · REWRITE RULES", "purple", "Eight explicit rules transform the SQL syntax tree. A rule fires only when its own safety checks pass.");
[["Parse", "SQLGlot builds the syntax tree"], ["Check the rule", "tree shape plus real column types and collations"], ["Rewrite a copy", "the original is never touched"], ["EXPLAIN validates", "MySQL must accept it; rejected rewrites are never shown"], ["You verify, approve, benchmark", "next slides"]].forEach((p, i) => {
  const x = 0.5 + i * 2.5;
  card(s, x, 1.9, 2.3, 0.98, p[0], p[1], i < 4 ? "purple" : "green", { size: 11, headSize: 13.5, space: 0 });
  if (i < 4) arrow(s, x + 2.3, 2.39, x + 2.5, 2.39, P.purple, 2);
});
const hdr = (t) => T(t, { bold: true, color: P.white, fill: { color: P.purple }, fontSize: 12.5, fontFace: FONT });
const cell = (runs) => ({ text: runs, options: { fontSize: 11.5, color: P.text, fontFace: FONT, valign: "middle" } });
const m = (t) => T(t, { fontFace: MONO, fontSize: 10.5, color: P.ink });
const rows = [
  ["1  SELECT_STAR", [m("SELECT *"), T("  →  explicit column list")], "plain SELECT over real tables (no derived table, no UNION)"],
  ["2  YEAR", [m("YEAR(d) = 2022"), T("  →  "), m("d >= '2022-01-01' AND d < '2023-01-01'")], "d is DATE, DATETIME or TIMESTAMP"],
  ["3  DATE", [m("DATE(d) = '2024-03-15'"), T("  →  one-day range")], "d is a date type; the literal is a valid date"],
  ["4  ARITHMETIC", [m("n + 1000 > 50000"), T("  →  "), m("n > 49000")], "n is INT or DECIMAL; only + and −"],
  ["5  CASE", [m("LOWER(c) = 'abc'"), T("  →  "), m("c = 'abc'")], "the column collation is case-insensitive (_ci)"],
  ["6  OR_TO_IN", [m("c = 1 OR c = 2"), T("  →  "), m("c IN (1, 2)")], "same column; literals all numbers or all strings"],
  ["7  HAVING_TO_WHERE", [m("HAVING g > 5"), T("  →  "), m("WHERE g > 5")], "g is a GROUP BY column; no aggregate in the condition"],
  ["8  CORRELATED_SUBQUERY", [m("x > (SELECT AVG(..) .. = outer)"), T("  →  JOIN to grouped table")], "AVG, MAX, MIN or SUM; equality correlation only"],
];
s.addTable([
  [hdr("Rule"), hdr("SQL pattern  →  rewrite"), hdr("Fires only when")],
  ...rows.map((r) => [{ text: r[0], options: { bold: true, color: P.purple, fontSize: 11.5, fontFace: FONT, valign: "middle" } }, cell(r[1]), cell(r[2])]),
], { x: 0.5, y: 3.0, w: 12.33, colW: [2.75, 5.45, 4.13], rowH: [0.34, ...Array(8).fill(0.38)], border: { type: "solid", color: P.line, pt: 0.75 }, fill: { color: P.white }, margin: [2, 6, 2, 6], objectName: "Rewrite rule table" });
s.addText("Rules 2 and 3 are separate rules in the code (REWRITE_YEAR and REWRITE_DATE), so the list has eight rules, not seven. Details of each rule follow.", { x: 0.5, y: 6.5, w: 12.33, h: 0.32, fontFace: FONT, fontSize: 12, italic: true, color: P.muted, margin: 0, valign: "middle" });
s.addNotes("This slide shows how the rewrite engine works and lists all eight rules. The code is backend/app/optimizers/rewrite_rules.py. First SQLGlot parses the query into a syntax tree. Each rule looks for its pattern in that tree and checks its own safety conditions using the real column types and collations read from the database, so a rule only fires when the rewrite is equivalent under those conditions. The rewrite is applied to a copy, and MySQL has to accept it with EXPLAIN, which does not run it; rewrites that MySQL rejects are listed as discarded and never reach the user. Then the user can verify equivalence, approve and benchmark. The eight rules are SELECT star to a column list, YEAR to a date range, DATE to a day range, moving arithmetic away from a column, dropping LOWER or UPPER on a case-insensitive column, OR to IN, HAVING to WHERE, and a correlated aggregate subquery to a join. Point out that the earlier documentation grouped YEAR and DATE in one bullet, but they are two separate rules in the code, so the count of eight is exact. When several sites in one query can be rewritten, each is offered on its own and also as an all-together rewrite. This is not AI: every rule is an explicit transformation.");

// ================================================================================================ 9-12 Rule details
const RULES = [
  { num: 1, code: "REWRITE_SELECT_STAR", title: "SELECT * becomes an explicit column list", beforeH: 0.62, afterH: 0.98,
    before: "SELECT {{bad:*}} FROM students WHERE gpa > 9",
    after: "SELECT {{good:student_id, name, email, department_id,\n       enrollment_year, gpa, city}}\nFROM students WHERE gpa > 9",
    fires: "A plain SELECT whose tables are real tables with known columns, and the select list contains * or t.*.",
    why: "By itself the list is identical to SELECT *. It is the starting point: delete the columns you do not need and MySQL reads and sends less data, and a narrow list can be served from an index alone (a covering index).",
    limits: "Not applied to derived tables or UNION. The rewrite alone does not make the query faster; the benefit comes after you prune columns." },
  { num: 2, code: "REWRITE_YEAR", title: "YEAR(column) = n becomes a date range", beforeH: 0.62, afterH: 0.8,
    before: "SELECT employee_id, joining_date FROM employees\nWHERE {{bad:YEAR(joining_date) = 2022}}",
    after: "SELECT employee_id, joining_date FROM employees\nWHERE {{good:joining_date >= '2022-01-01' AND joining_date < '2023-01-01'}}",
    fires: "A top-level AND condition YEAR(col) op year (=, <>, <, <=, >, >=) where col is DATE, DATETIME or TIMESTAMP and the year is a 4-digit number.",
    why: "YEAR(col) must be computed for every row, so an index on the column cannot be used. A range on the bare column means the same and lets an index be used.",
    limits: "Not applied to non-date columns, to a condition inside an OR, or to years outside 1000 to 9998. It only helps if the column has an index." },
  { num: 3, code: "REWRITE_DATE", title: "DATE(column) = 'day' becomes a one-day range", beforeH: 0.62, afterH: 0.8,
    before: "SELECT order_id FROM orders\nWHERE {{bad:DATE(order_date) = '2024-03-15'}}",
    after: "SELECT order_id FROM orders\nWHERE {{good:order_date >= '2024-03-15' AND order_date < '2024-03-16'}}",
    fires: "DATE(col) op 'YYYY-MM-DD' where col is DATE, DATETIME or TIMESTAMP and the literal is a valid calendar date.",
    why: "Same reason as YEAR: a function on the column prevents index use. The range on the bare column selects the same rows and lets an index be used.",
    limits: "Not applied to other date formats such as '15-03-2024', to non-date columns, or to a condition inside an OR." },
  { num: 4, code: "REWRITE_ARITHMETIC", title: "Move the arithmetic off the column", beforeH: 0.62, afterH: 0.8,
    before: "SELECT employee_id FROM employees\nWHERE {{bad:salary + 1000 > 50000}}",
    after: "SELECT employee_id FROM employees\nWHERE {{good:salary > 49000}}",
    fires: "col + k or col - k (or k + col) compared with a number, where col is an INT or DECIMAL type and both constants are numeric.",
    why: "Arithmetic on the column makes MySQL compute it for every row. Moving the constant to the other side leaves the bare column, so an index can be used.",
    limits: "Not applied to multiplication, division, k - col, or FLOAT/DOUBLE columns. Only exact numeric types are rewritten, because the move must be exact." },
  { num: 5, code: "REWRITE_CASE", title: "Drop LOWER() / UPPER() on a case-insensitive column", beforeH: 0.62, afterH: 0.8,
    before: "SELECT employee_id FROM employees\nWHERE {{bad:LOWER(email) = 'emp1500@querylens.test'}}",
    after: "SELECT employee_id FROM employees\nWHERE {{good:email = 'emp1500@querylens.test'}}",
    fires: "LOWER(col) or UPPER(col) compared with = or <> to a text literal already in that case, on a column whose collation ends in _ci.",
    why: "The column's collation already ignores case, so the plain comparison returns the same rows, and an index on the column (here the unique index on email) can be used.",
    limits: "Not applied to case-sensitive or binary collations, or when the literal is in the other case (it could never match). The collation check is the safety condition." },
  { num: 6, code: "REWRITE_OR_TO_IN", title: "OR on one column becomes IN (...)", beforeH: 0.62, afterH: 0.8,
    before: "SELECT employee_id FROM employees\nWHERE {{bad:department_id = 10 OR department_id = 20 OR department_id = 30}}",
    after: "SELECT employee_id FROM employees\nWHERE {{good:department_id IN (10, 20, 30)}}",
    fires: "A top-level condition made only of col = literal terms joined by OR, all on the same column, 2 or more terms, literals all numbers or all strings.",
    why: "IN is shorter and lets the optimizer treat the values as one list instead of a chain of OR branches. Duplicate values are removed.",
    limits: "Not applied across different columns, to non-equality terms, or to mixed literal kinds. The gain may be small: MySQL can sometimes handle the OR form well already." },
  { num: 7, code: "REWRITE_HAVING_TO_WHERE", title: "Filter on grouping columns in WHERE, not HAVING", beforeH: 0.8, afterH: 0.98,
    before: "SELECT department_id, COUNT(*) AS n FROM employees\nGROUP BY department_id\nHAVING {{bad:department_id > 5}} AND COUNT(*) > 100",
    after: "SELECT department_id, COUNT(*) AS n FROM employees\n{{good:WHERE department_id > 5}}\nGROUP BY department_id HAVING COUNT(*) > 100",
    fires: "GROUP BY on plain columns (no ROLLUP, CUBE or GROUPING SETS) and HAVING conditions that use only those columns: no aggregate, window function or subquery.",
    why: "HAVING filters after grouping. The same condition in WHERE removes rows before grouping, so MySQL groups fewer rows and can use an index for the filter.",
    limits: "Aggregate conditions such as COUNT(*) > 100 stay in HAVING. Not applied when grouping by an expression or using ROLLUP or CUBE." },
  { num: 8, code: "REWRITE_CORRELATED_SUBQUERY", title: "Correlated aggregate subquery becomes a join", beforeH: 0.8, afterH: 1.22,
    before: "SELECT e.employee_id, e.salary FROM employees e\nWHERE e.salary > {{bad:(SELECT AVG(salary) FROM employees\n                  WHERE department_id = e.department_id)}}",
    after: "SELECT e.employee_id, e.salary FROM employees AS e\n{{good:JOIN (SELECT department_id AS ql_key1, AVG(salary) AS ql_val\n      FROM employees GROUP BY department_id) AS ql_agg1\n  ON ql_agg1.ql_key1 = e.department_id}}\nWHERE e.salary > {{good:ql_agg1.ql_val}}",
    fires: "A WHERE comparison with a one-table subquery of AVG, MAX, MIN or SUM (no DISTINCT), linked to the outer query only by column equalities, with no GROUP BY, HAVING, LIMIT, ORDER BY or JOIN inside.",
    why: "A correlated subquery is re-evaluated for every outer row. The derived table computes the aggregate once per group, then a join compares each row with its group's value.",
    limits: "COUNT, non-equality links and multi-table subqueries are not handled. Correct is not the same as faster: our recorded benchmark of this rule was SLOWER (slide 17)." },
];
const SLIDE_TITLES = ["Rewrite rules 1 and 2: SELECT * and YEAR()", "Rewrite rules 3 and 4: DATE() and arithmetic", "Rewrite rules 5 and 6: case functions and OR", "Rewrite rules 7 and 8: HAVING and correlated subqueries"];
const SUBS = ["Each rule: the pattern it looks for, when it fires, what it produces, why it can help, and where it is unsafe.",
              "Both are about keeping the filtered column bare so an index can be used.",
              "Both rely on a property of the data (collation, or literals of one kind) that the rule checks first.",
              "The last rule is the one our recorded benchmark measured, and it came out slower."];
const NOTES = [
  "Rule one expands SELECT star into the explicit list of the table's columns, in the same order. Be honest about it: the expanded list returns exactly the same result and is not faster by itself. Its value is that it is the starting point: the user deletes the columns they do not need, and then MySQL reads and sends less data and may answer from a covering index. It is not applied to derived tables or set operations because the columns are not known. Rule two turns YEAR of a date column equals a year into a range on the bare column. YEAR of the column has to be computed for every row, so an index on the column cannot be used; the range means the same thing and can use one. It checks that the column really is a DATE, DATETIME or TIMESTAMP and that the condition is a top-level AND condition, so it does not touch conditions inside an OR. The SQL shown on the slide was produced by running the real rule with the demo schema. Source: rewrite_rules.py, rule_select_star and _year_site.",
  "Rule three is the same idea for DATE of a column compared with a calendar date: it becomes a one-day range, and it refuses other date formats. Rule four moves a constant across a comparison: salary plus 1000 greater than 50000 becomes salary greater than 49000. It is only done for INT and DECIMAL columns because the move must be exact; it does not handle multiplication, floating point columns, or constant minus column. In both rules the point is the same: with a function or arithmetic on the column, MySQL cannot use an index on that column; with the bare column it can. Whether the query then becomes faster depends on an index existing, which is why QueryLens does not claim it: the benchmark decides. Source: rewrite_rules.py, _date_site and _arith_site.",
  "Rule five removes LOWER or UPPER around a column only when the column's collation is case-insensitive, meaning it ends in underscore ci, and the literal is already in the right case. In that situation the plain comparison returns exactly the same rows. If the collation is case-sensitive or binary, the rule does not fire, and that check is the safety condition. Rule six combines OR conditions on one column into IN. It needs at least two equality terms on the same column with literals of one kind. Duplicates are removed. Be honest that the gain can be small, because MySQL can sometimes handle the OR form well already. Source: rewrite_rules.py, _case_site and rule_or_to_in.",
  "Rule seven moves a HAVING condition into WHERE when the condition only involves GROUP BY columns and contains no aggregate, window function or subquery. HAVING filters after grouping, WHERE filters before, so fewer rows are grouped. Aggregate conditions stay in HAVING, and it does not fire for ROLLUP or CUBE. Rule eight is the most complex: a correlated aggregate subquery with AVG, MAX, MIN or SUM, correlated only through column equalities, becomes a join to a derived table that computes the aggregate once per group. The safety argument is that when there are no matching inner rows both forms give NULL, so the comparison is not true and the outer row is dropped either way. COUNT is not handled. Now say the honest part: this is the rule that our one recorded benchmark measured, on slide 17, and the rewrite came out slower, 156 ms against 30.8 ms. A rule being correct is not the same as it being faster, which is exactly why QueryLens measures. Source: rewrite_rules.py, rule_having_to_where and rule_correlated_aggregate.",
];
for (let k = 0; k < 4; k++) {
  s = content(SLIDE_TITLES[k], `OPTIMIZATION · REWRITE RULES ${k * 2 + 1}–${k * 2 + 2}`, "purple", SUBS[k]);
  const fs = k === 3 ? 12 : 13;
  ruleDetail(s, 0.5, 1.82, 6.05, 5.05, RULES[k * 2], fs);
  ruleDetail(s, 6.78, 1.82, 6.05, 5.05, RULES[k * 2 + 1], fs);
  s.addNotes(NOTES[k]);
}

// ================================================================================================ 13 Index recommendation engine
s = content("Rule-Based Index Recommendation Engine", "OPTIMIZATION · INDEXES", "purple", "Ten steps from SQL text to a recommendation, or to a stated reason for not recommending one.");
const steps13 = [
  ["Parse the SQL query", "SQLGlot syntax tree; each SELECT and subquery is its own scope", "blue"],
  ["Extract WHERE conditions", "equality (=, IN, IS NULL) and range (<, >, BETWEEN, LIKE 'abc%')", "blue"],
  ["Extract JOIN conditions", "column = column between two tables", "blue"],
  ["Identify GROUP BY columns", "candidates that could avoid a temporary table", "blue"],
  ["Identify ORDER BY columns", "used when the query has a LIMIT", "blue"],
  ["Measure selectivity", "read-only COUNT queries: rows, distinct values, rows matched", "green"],
  ["Inspect existing indexes", "from the database's own metadata", "green"],
  ["Skip redundant indexes", "an existing index already starts with the same columns", "orange"],
  ["Evaluate size and selectivity", "tiny table or unselective filter means skip", "orange"],
  ["Generate the recommendation", "reasons, estimated benefit, drawbacks, CREATE INDEX text", "purple"],
];
steps13.forEach((st, i) => {
  const col = i % 5, row = Math.floor(i / 5);
  const x = 0.5 + col * 2.5, y = 1.9 + row * 1.2;
  const [c, l] = TONE[st[2]];
  s.addShape(SH.roundRect, { x, y, w: 2.35, h: 1.08, fill: { color: l }, line: { color: c, width: 1.25 }, rectRadius: 0.05 });
  circle(s, x + 0.08, y + 0.08, 0.34, i + 1, st[2], 12);
  s.addText(st[0], { x: x + 0.48, y: y + 0.05, w: 1.82, h: 0.4, fontFace: FONT, fontSize: 12.5, bold: true, color: P.ink, valign: "middle", margin: 0 });
  s.addText(st[1], { x: x + 0.1, y: y + 0.47, w: 2.2, h: 0.6, fontFace: FONT, fontSize: 10.5, color: P.text, valign: "top", margin: 0 });
  if (col < 4) arrow(s, x + 2.35, y + 0.54, x + 2.5, y + 0.54, P.slate, 1.5);
});
card(s, 0.5, 4.38, 4.05, 2.45, "Skipped, with a stated reason", "", "orange", { headSize: 15 });
bullets(s, [T("Table is too small: under 1,000 rows, a scan is cheap", { bold: true }), T("An equivalent or covering index already exists", { bold: true }), T("The filter matches a large share of rows: over 20%, so a scan is cheaper than many lookups", { bold: true })].map((r) => ({ text: r.text, options: r.options })), 0.7, 4.78, 3.75, 1.4, { size: 12, space: 4 });
s.addText("Also skipped: ORDER BY without LIMIT, GROUP BY that needs no sort, conditions no index can serve, joins the plan does not repeat.", { x: 0.7, y: 6.15, w: 3.75, h: 0.62, fontFace: FONT, fontSize: 10.5, color: P.muted, margin: 0, valign: "top" });
card(s, 4.7, 4.38, 4.05, 2.45, "What a recommendation contains", "", "purple", { headSize: 15 });
bullets(s, ["Columns in order: equality columns first (most selective first), then one range column, then GROUP BY / ORDER BY (max 4)", "Estimated benefit: high (<= 1% of rows), medium (<= 10%), low", "Drawbacks: extra storage and write overhead on INSERT, UPDATE, DELETE"], 4.9, 4.78, 3.75, 2.0, { size: 11.5, space: 4 });
card(s, 8.9, 4.38, 3.93, 1.38, "A suggestion, not a change", "Approve only records your decision. The index is created later, only by the Index Simulator, after you confirm the exact statement.", "red", { size: 12, headSize: 14.5 });
code(s, 8.9, 5.84, 3.93, 0.99, "CREATE INDEX idx_employees_department_id\nON employees (department_id)", { tag: "A REAL RECOMMENDATION SAVED BY QUERYLENS", edge: P.purple, size: 10.5 });
s.addNotes("This slide is the index recommendation logic, from backend/app/optimizers/index_candidates.py, index_stats.py and index_recommender.py. Steps one to five turn the query into a list of what each table is asked to do: equality conditions, range conditions, join columns, GROUP BY columns and ORDER BY columns. Step six measures real selectivity with read-only COUNT queries: one scan per table returns the exact row count, the number of distinct values for each candidate column and how many rows the query's own filters match. For very large tables above three million rows, estimates are used instead. Step seven reads the existing indexes and step eight skips a candidate if an existing index already starts with the same columns. Step nine evaluates size and selectivity: a table under 1,000 rows is skipped because a scan is cheap, and a filter that matches more than 20 percent of the table is skipped because many index lookups would cost more than one scan. There are a few other stated skips, such as an ORDER BY without a LIMIT. Step ten builds the recommendation: the column order is equality columns first with the most selective first, then at most one range column, then GROUP BY or ORDER BY columns, up to four columns; the benefit is rated high, medium or low from the share of rows matched; and the drawbacks always list extra storage and write overhead. The CREATE INDEX statement shown is real: QueryLens saved it for employees.department_id, where it measured 20 distinct values, about 10,000 rows per value. The key message: a recommendation does not create anything. Approving only records the decision, and the index is created only by the Index Simulator after the user confirms. There are five index rule codes: INDEX_FILTER, INDEX_JOIN, INDEX_GROUP, INDEX_ORDER and INDEX_COMPOSITE.");

// ================================================================================================ 14-15 Advisories
function advisory(s, x, y, w, h, a, fs = 11) {
  const sev = { high: "red", medium: "orange", low: "slate" }[a.sev];
  const [c, l] = TONE[sev];
  s.addShape(SH.roundRect, { x, y, w, h, fill: { color: P.white }, line: { color: P.line, width: 1 }, rectRadius: 0.05 });
  s.addShape(SH.rect, { x, y: y + 0.06, w: 0.07, h: h - 0.12, fill: { color: c }, line: { color: c, width: 0 } });
  s.addText([T(a.title, { bold: true, fontSize: 14.5, color: P.ink, breakLine: true }), T(a.code, { fontFace: MONO, fontSize: 9.5, color: P.muted })], { x: x + 0.17, y: y + 0.05, w: w - 1.3, h: 0.5, fontFace: FONT, valign: "middle", margin: 0 });
  pill(s, x + w - 1.08, y + 0.14, 0.95, a.sev.toUpperCase(), sev, { size: 9.5, h: 0.24 });
  const rows = [["DETECTS", a.detects, P.ink], ["TRIGGERS WHEN", a.when, P.blue], ["WHY IT HURTS", a.why, P.orange], ["INVESTIGATE", a.check, P.green]];
  s.addText(rows.map((r, i) => [T(r[0] + "  ", { bold: true, fontSize: 9, color: r[2], charSpacing: 0.5 }), T(r[1], { fontSize: fs, color: P.text, breakLine: i < rows.length - 1 })]).flat(),
    { x: x + 0.17, y: y + 0.58, w: w - 0.27, h: h - 0.62, fontFace: FONT, valign: "top", margin: [1, 1, 1, 1], paraSpaceAfter: 3 });
}
const ADV1 = [
  { title: "Leading wildcard in LIKE", code: "ADVICE_LEADING_WILDCARD", sev: "medium", detects: "column LIKE '%abc' (or a pattern starting with _)",
    when: "a LIKE on a column whose literal pattern begins with % or _", why: "A normal B-tree index needs the start of the value, so every row is checked.",
    check: "A FULLTEXT index (MATCH ... AGAINST), a reversed copy of the column for suffix searches, or a prefix pattern 'abc%'." },
  { title: "NOT IN with a subquery", code: "ADVICE_NOT_IN_SUBQUERY", sev: "medium", detects: "x NOT IN (SELECT ...)",
    when: "NOT applied to an IN whose right side is a subquery", why: "Returns no rows at all if the subquery yields even one NULL, and is often slower than the alternatives.",
    check: "NOT EXISTS or LEFT JOIN ... IS NULL. Not rewritten automatically: the forms differ when NULLs are present." },
  { title: "UNION removes duplicates", code: "ADVICE_UNION_DISTINCT", sev: "low", detects: "UNION without ALL",
    when: "a UNION that removes duplicate rows", why: "MySQL must sort or hash the combined rows to remove duplicates.",
    check: "UNION ALL, if the branches can never return the same row. That depends on your data, so it is not changed for you." },
  { title: "Large OFFSET", code: "ADVICE_LARGE_OFFSET", sev: "medium", detects: "LIMIT n OFFSET m with a big offset",
    when: "an OFFSET of 10,000 or more", why: "MySQL reads and discards every skipped row, so deep pages get slower and slower.",
    check: "Keyset pagination: WHERE id > last_seen_id ORDER BY id LIMIT n, which jumps straight to the page using an index." },
];
const ADV2 = [
  { title: "Missing join condition", code: "ADVICE_CARTESIAN_JOIN", sev: "high", detects: "two or more tables with no link between them",
    when: "a table has no column = column condition to another table in ON, WHERE or USING", why: "Every row of one table is paired with every row of the other: a cross product can be enormous.",
    check: "Add the missing ON or WHERE condition if the cross product is not intended." },
  { title: "Function in a join condition", code: "ADVICE_JOIN_EXPRESSION", sev: "medium", detects: "a function on a column inside JOIN ... ON",
    when: "the ON condition applies a function to a column", why: "An index on that column cannot be used to match rows.",
    check: "Compare the bare columns, or store the value in a form that can be compared directly (an indexed column)." },
  { title: "Join columns of different types", code: "ADVICE_JOIN_TYPE_MISMATCH", sev: "high", detects: "ON a.x = b.y with different column types",
    when: "an ON equality compares a text column with a number or date column, or similar", why: "MySQL converts one side for every row, which usually prevents index use.",
    check: "Make both columns the same type." },
  { title: "Join without a usable index", code: "ADVICE_JOIN_NEEDS_INDEX", sev: "high", detects: "a plan that joins with a join buffer",
    when: "the real EXPLAIN plan shows a join buffer for a table", why: "No index serves the join column, so rows are matched by repeated scanning.",
    check: "Look at the index recommendations for a suggested index." },
  { title: "Full scan to apply a filter", code: "ADVICE_SCAN_NEEDS_INDEX", sev: "medium", detects: "a plan that scans a table and filters",
    when: "the plan shows a full scan (ALL) of about 10,000 rows or more, with a filter", why: "MySQL reads many rows and then throws most of them away.",
    check: "If the filter is selective, an index may help. See the index recommendations." },
];
s = content("Advisory detection engine (1 of 2): query shape", "WARNINGS · ADVISORIES", "orange", "Four warnings about how the query is written. They explain a risk; they never change the query.");
ADV1.forEach((a, i) => advisory(s, 0.5 + (i % 2) * 6.28, 1.88 + Math.floor(i / 2) * 2.3, 6.05, 2.2, a, 11.5));
card(s, 0.5, 6.52, 12.33, 0.4, null, "Warnings are not rewrites: QueryLens shows these only as advice for the developer to act on.", "orange", { size: 13, valign: "middle" });
s.addNotes("There are nine advisory rules, all in backend/app/optimizers/advisories.py. An advisory is a warning that deserves attention but has no safe automatic rewrite. It never changes the query, and that is different from the eight rewrite rules. This first slide covers four advisories about how the query is written. One: a LIKE pattern that starts with a wildcard cannot use a normal B-tree index, so every row is checked; the developer should consider a FULLTEXT index, a reversed copy of the column for suffix searches, or a prefix pattern. Two: NOT IN with a subquery returns no rows at all if the subquery produces a single NULL, so the usual fix is NOT EXISTS or a LEFT JOIN with IS NULL; QueryLens does not rewrite it automatically because the two forms differ when NULLs are present. Three: UNION removes duplicates by sorting or hashing; if the branches can never overlap, UNION ALL avoids that work, but that depends on the data so it is only advised. Four: an OFFSET of 10,000 or more makes MySQL read and discard every skipped row; keyset pagination is the usual fix. The severity badges are the ones the code assigns: medium for three of them and low for UNION.");
s = content("Advisory detection engine (2 of 2): joins and plan", "WARNINGS · ADVISORIES", "orange", "Three warnings about joins, and two that read the real execution plan.");
ADV2.forEach((a, i) => advisory(s, 0.5 + (i % 3) * 4.14, 1.86 + Math.floor(i / 3) * 2.42, 4.0, 2.36, a, 10.5));
card(s, 8.78, 4.28, 4.05, 2.36, "Plan-based advisories", "The last two read the real EXPLAIN plan, not just the SQL text. They point to the index recommendations instead of suggesting a change themselves.", "blue", { size: 12.5, headSize: 14.5 });
caption(s, "Advisories never change your query. Severity is the one the code assigns to each warning.", 0.5, 6.7, 12.3, 0.26);
s.addNotes("This slide has the other five advisories. The first three are about joins and are detected from the SQL and the real column types. Missing join condition: if two or more real tables are in a SELECT and one of them has no column equals column link to the others, MySQL pairs every row with every row, a cross product, so the developer should add the missing condition. Function in a join condition: a function applied to a column inside ON stops an index on that column being used. Join columns of different types: comparing, for example, a text column with a number makes MySQL convert one side for every row, which usually blocks the index; the fix is to make both columns the same type. The last two are plan-based and read the real EXPLAIN output. Join without a usable index fires when the plan shows a join buffer, meaning no index serves the join column. Full scan to apply a filter fires when the plan shows a full table scan of about 10,000 rows or more with a filter condition. Both point the developer to the index recommendations. The severities are the ones assigned in the code: high for the cartesian join, the type mismatch and the join without an index, and medium for the other two.");

// ================================================================================================ 16 Equivalence checking
s = content("Equivalence checking", "VERIFICATION", "green", "A faster query that returns different rows is not an optimization, so QueryLens compares the results first.");
[["1  Run both", "Original and rewrite run read-only, with the 10 s time limit, up to 20,000 rows each"], ["2  Same columns?", "Column names must match (case ignored)"], ["3  Same rows?", "Compared as a multiset of rows"], ["4  ORDER BY?", "If the query sorts, the row order is also compared and reported"]].forEach((p, i) => {
  const x = 0.5 + i * 3.1;
  card(s, x, 1.9, 2.9, 1.5, p[0], p[1], "green", { size: 13, headSize: 15.5 });
  if (i < 3) arrow(s, x + 2.9, 2.65, x + 3.1, 2.65, P.green, 2);
});
[["VERIFIED", "Same columns and rows. Worded \"identical results on the data as of that time\", never as a proof.", "green"],
 ["MISMATCH", "Different columns or rows. The answer names examples of the rows that differ.", "red"],
 ["INCONCLUSIVE", "A query hit the time limit or a result has over 20,000 rows. Nothing is marked verified or approved.", "orange"],
 ["Not a proof", "A match shows the two queries agree on today's data, not on all possible data.", "slate"]].forEach((o, i) => {
  card(s, 0.5 + i * 3.1, 3.6, 2.9, 1.5, o[0], o[1], o[2], { size: 12.5, headSize: 15.5 });
});
const pd = picture(s, "shot_rewrite_card.png", 0.5, 5.3, 12.33, 1.2, "A saved rewrite marked Approved and Same results verified");
caption(s, "Real screenshot: the correlated-subquery rewrite, Approved and \"Same results verified\".", 0.5, 5.3 + pd.h + 0.08, 12.33, 0.3);
s.addNotes("Before measuring anything, QueryLens checks that the rewrite returns the same rows, because a faster query that gives different answers is not an optimization. The user presses Check equivalence and confirms. Both queries run read-only, with the ten second limit, fetching up to 20,000 rows each. The columns must match, and the rows are compared as a multiset. If the query has an ORDER BY, the row order is also compared and reported; a different order is noted but is not treated as a mismatch, because it is only expected when the sort has ties. There are three outcomes. Verified means the results are identical on the data as of that moment; the wording is never the word proven. Mismatch names examples of the rows that differ. Inconclusive means a query timed out or a result is larger than 20,000 rows, so no full comparison was possible, and nothing is marked verified or approved. The screenshot is real: the saved correlated-subquery rewrite, marked Approved and Same results verified. Be explicit with the examiners: equivalence is checked on today's data and is not a mathematical proof. Source: backend/app/services/optimization_service.py, docs/architecture.md section 5.");

// ================================================================================================ 17 Benchmarking
s = content("Performance benchmarking", "MEASUREMENT", "green", "A rewrite is not automatically an optimization. Our recorded benchmark came out slower, and QueryLens reports it as slower.");
s.addShape(SH.roundRect, { x: 0.5, y: 1.85, w: 5.25, h: 1.45, fill: { color: P.redL }, line: { color: P.red, width: 1.25 }, rectRadius: 0.05 });
s.addText([T("30.8 ms", { fontSize: 32, bold: true, color: P.blue }), T("  original", { fontSize: 13, color: P.text, breakLine: true }), T("156 ms", { fontSize: 32, bold: true, color: P.red }), T("  rewrite   ", { fontSize: 13, color: P.text }), T("SLOWER", { fontSize: 17, bold: true, color: P.red })],
  { x: 0.65, y: 1.88, w: 5.0, h: 1.4, fontFace: FONT, valign: "middle", margin: 0 });
caption(s, "Recorded in the app: the correlated-subquery rewrite, average of 5 measured runs each.", 0.5, 3.35, 5.25, 0.42);
label(s, "How the comparison is made", 0.5, 3.82, 5.2, P.ink, 15);
bullets(s, ["One warm-up run per query is discarded", "3 to 20 measured runs (default 5)", "Original and rewrite runs are alternated, so caching helps both equally", "The benchmark stops after 60 seconds", "Times are wall-clock ms including fetching every row"], 0.5, 4.18, 5.25, 1.95, { size: 12.5, space: 3 });
const RX = 6.43, RW = 6.4;
const pr = picture(s, "shot_benchmark_result.png", RX, 1.85, RW, 1.6, "Recorded benchmark result: the rewrite was 407.6 percent slower");
const pg = picture(s, "shot_benchmark_graphs.png", RX, 1.85 + pr.h + 0.08, RW, 2.0, "Benchmark graphs: average time and time of each run");
const capY = 1.85 + pr.h + 0.08 + pg.h + 0.05;
caption(s, "Real screenshots from the Performance Comparison page.", RX, capY, RW, 0.26);
const vy = capY + 0.36;
[["Faster or Slower", "only if the change exceeds 2.5 standard errors AND is at least 5% of the original average", "green"], ["No clear difference", "smaller than either threshold: never reported as an improvement", "orange"], ["Not enough data", "too few usable runs to judge", "slate"]].forEach((v, i) => {
  card(s, RX + i * 2.17, vy, 2.07, 6.85 - vy, v[0], v[1], v[2], { size: 11, headSize: 13, space: 1 });
});
s.addShape(SH.rect, { x: 0.5, y: 6.25, w: 5.25, h: 0.6, fill: { color: P.red }, line: { color: P.red, width: 0 } });
s.addText("Slower results are kept and shown, never hidden.", { x: 0.5, y: 6.25, w: 5.25, h: 0.6, fontFace: FONT, fontSize: 14.5, bold: true, color: P.white, align: "center", valign: "middle", margin: 0 });
s.addNotes("This is the most important slide for honesty. A benchmark does not trust one run. Each query first runs once as a warm-up that is thrown away; then the measured runs, between three and twenty with a default of five, alternate between the original and the rewrite so caching and other load affect both equally. The whole benchmark stops after 60 seconds. The verdict compares the two averages with their standard error. It says Faster or Slower only if the difference is larger than 2.5 standard errors and at least 5 percent of the original average. Otherwise the result is No clear difference, or Not enough data if there are too few usable runs. The thresholds 2.5 and 5 percent are design choices of this project. Now the actual recorded result, which we preserved exactly: for the correlated-subquery rewrite, the original query averaged 30.8 milliseconds and the rewritten query averaged 156 milliseconds over 5 measured runs, and the verdict is Slower. The screenshots are the real Performance Comparison page. Say clearly: this is a real result on this data and this machine. It shows that a rewrite is not automatically an optimization, and that QueryLens identifies regressions as honestly as improvements. We did not substitute a successful example. Sources: backend/app/services/benchmark_service.py, benchmark_stats.py and docs/architecture.md section 5.");

// ================================================================================================ 18 Index Simulator
s = content("Index Impact Simulator", "VERIFICATION · INDEX SIMULATOR", "green", "The only place QueryLens changes a database: it builds an approved index for real, measures, and can drop it.");
const sim = [["Checks first", "approved; table at most 5,000,000 rows; no equivalent index; exact statement confirmed by you", "orange"], ["Baseline", "the query is run several times first; if that fails, no index is created", "blue"], ["CREATE INDEX", "online only (ALGORITHM=INPLACE, LOCK=NONE); refused rather than blocking writes", "red"], ["Measure again", "same query, same runs; plan before and after; same-results check", "green"], ["Verdict", "same rules as the benchmark. Different results: no speed claim", "green"], ["Drop (optional)", "removes only an index QueryLens created, after its own confirmation", "slate"]];
sim.forEach((p, i) => {
  const x = 0.5 + i * 2.07;
  card(s, x, 1.9, 1.95, 1.75, p[0], p[1], p[2], { size: 11, headSize: 13.5, space: 1 });
  if (i < 5) arrow(s, x + 1.95, 2.78, x + 2.07, 2.78, P.slate, 1.5);
});
card(s, 0.5, 3.85, 3.95, 1.2, "Safety", "Only two statement shapes exist: CREATE INDEX and DROP INDEX. The browser never sends SQL. The DDL needs only the INDEX privilege.", "red", { size: 11.5, headSize: 14, space: 1 });
card(s, 4.6, 3.85, 3.95, 1.2, "Honest limits", "Write overhead and disk space are NOT measured. Before and after cannot be interleaved, so the evidence is weaker than a rewrite benchmark.", "orange", { size: 11.5, headSize: 14, space: 1 });
card(s, 8.7, 3.85, 4.13, 1.2, "If something fails", "After the index exists, it stays and you are told. QueryLens never drops an index by itself.", "slate", { size: 11.5, headSize: 14, space: 1 });
const pi = picture(s, "shot_index_recommendation.png", 0.5, 5.25, 8.1, 1.4, "An index recommendation saved by QueryLens, status Proposed");
caption(s, "Real screenshot: a saved recommendation for employees(department_id), status Proposed, \"Not simulated yet\".", 0.5, 5.25 + pi.h + 0.06, 8.1, 0.3);
card(s, 8.85, 5.25, 3.98, 1.55, "What the saved history shows", "No index-simulation result has been saved there, so no index speed-up is claimed on this slide.", "slate", { size: 12, headSize: 14, space: 1 });
s.addNotes("The Index Simulator is the only part of QueryLens that changes a database, and it is gated heavily. First it checks the recommendation was approved, the table has at most 5,000,000 estimated rows, no equivalent index exists, and the user confirms a dialog that shows the exact statement. Then it measures a baseline by running the query several times; if that fails, no index is created. Then it creates the index with an online-only statement, ALGORITHM=INPLACE and LOCK=NONE, so MySQL refuses rather than blocking writes. It measures again, compares the execution plan before and after, checks that the results are the same, and gives a verdict with the same statistical rules as the benchmark. If the results differ, no speed claim is made. The user can then drop the index; only an index that QueryLens created can be dropped. Safety: the code can issue exactly two statement shapes, CREATE INDEX and DROP INDEX, built on the server from the stored recommendation, and the browser never sends SQL; the DDL itself needs only the INDEX privilege, which the demo account has alongside SELECT. Be honest about the limits: the simulator does not measure write overhead or disk space, and the before and after measurements cannot be interleaved, so the evidence is weaker than a rewrite benchmark. If something fails after the index exists, the index stays and the user is told. The screenshot is a real saved recommendation. The saved history at capture time contained no index simulation result, so we do not claim an index speed-up. Sources: docs/user-guide.md section 8 and backend/app/services/simulator_service.py and index_ddl.py.");

// ================================================================================================ 19 History, Dashboard, Slow queries
s = content("Query history, dashboard and slow queries", "MONITORING", "slate", "Everything is saved in QueryLens's own database and summarized from there. Nothing on these pages is typed in.");
const pc = picture(s, "shot_dashboard_cards.png", 0.5, 1.88, 8.1, 2.1, "Dashboard cards: queries analyzed, slow queries, recommendations, successful optimizations");
caption(s, "Real screenshot: Dashboard at capture time (2026-11-03).", 0.5, 1.88 + pc.h + 0.05, 8.1, 0.28);
card(s, 8.85, 1.88, 3.98, 2.35, "Dashboard", "Totals and charts computed from the saved history. An optimization counts as successful only when its latest result was clearly Faster. Here: 18 recommendations, 1 benchmarked, 0 successful.", "slate", { size: 12.5, headSize: 15 });
const ph = picture(s, "shot_history_table.png", 0.5, 4.5, 5.3, 2.4, "Query History table");
card(s, 6.05, 4.5, 6.78, 1.12, "Query History", "Every analyzed query with its plan facts, suggestions, decisions and benchmarks. Search, filter by type, database and time, and reopen any analysis.", "slate", { size: 12.5, headSize: 14.5, space: 1 });
card(s, 6.05, 5.74, 6.78, 1.16, "Slow Queries", "Slow = latest measured time above a threshold you set (default 500 ms). Causes shown (such as a full table scan) are possibilities from the saved plan, not a diagnosis. A query stopped by the limit is shown as \"at least\".", "orange", { size: 12, headSize: 14.5, space: 1 });
s.addNotes("Everything the user does is remembered in QueryLens's own metadata database: queries with their plan facts, every suggestion with its decision, every benchmark or simulation, and the settings. The Query History page lets you search, filter and reopen an analysis. The Dashboard is computed from the same saved rows; nothing is typed in. The numbers in the screenshots were captured on 3 November 2026: 13 saved queries, of which one has a measured time of 53.4 milliseconds, 18 recommendations of which 12 are index and 6 are rewrite, and one benchmark whose verdict is Slower, so the number of successful optimizations is zero. These depend on what we ran; the average time card is over one query only, so it is not a general speed measure. A rewrite or index counts as successful only when its latest result was clearly Faster, so a slower or inconclusive result is never counted as a win. The Slow Queries page uses a threshold stored in QueryLens settings, with a default of 500 milliseconds; the same threshold is used by the Dashboard. The causes listed, such as a full table scan or a function on a filtered column, come from the saved plan and the query text and are possibilities. This is not the MySQL slow query log; it only sees what QueryLens ran. Sources: docs/user-guide.md sections 9 to 11, backend/app/services/dashboard_service.py and slow_query_service.py.");

// ================================================================================================ 20 Testing
s = content("Testing and evaluation", "VERIFICATION · TESTING", "green", "Tests prove the safety and labelling rules hold. They do not prove any query is faster.");
[["609", "backend tests", "pytest; collected, re-checked 2026-11-26"], ["246", "frontend tests", "Vitest; all passed, re-checked 2026-11-26"], ["95%", "backend line coverage", "project test report, 2026-11-03"], ["OK", "production build", "succeeded, re-checked 2026-11-26"]].forEach((b, i) => {
  const x = 0.5 + i * 3.1;
  s.addShape(SH.roundRect, { x, y: 1.9, w: 2.95, h: 1.55, fill: { color: P.greenL }, line: { color: P.green, width: 1.25 }, rectRadius: 0.05 });
  s.addText([T(b[0], { fontSize: 38, bold: true, color: P.green, breakLine: true }), T(b[1], { fontSize: 14, bold: true, color: P.ink, breakLine: true }), T(b[2], { fontSize: 11, color: P.muted })], { x: x + 0.05, y: 1.92, w: 2.85, h: 1.5, fontFace: FONT, align: "center", valign: "middle", margin: 0 });
});
label(s, "What the tests validate", 0.5, 3.65, 6, P.ink, 16);
[["Read-only SELECT restrictions", "14 non-SELECT statements are refused on all 5 SQL-taking routes"], ["Database connection validation", "routes that touch the database refuse without a session; bad credentials give a safe message"], ["Password protection", "the password appears in no response and no saved row"], ["Optimization result handling", "unsafe or rejected rewrites are never shown; inconclusive checks verify nothing"], ["Benchmark verdict correctness", "a slower result stays Slower; a mismatch gives no speed claim"]].forEach((t, i) => {
  const y = 4.02 + i * 0.57;
  s.addShape(SH.rect, { x: 0.5, y: y + 0.06, w: 0.09, h: 0.4, fill: { color: P.green }, line: { color: P.green, width: 0 } });
  s.addText([T(t[0], { bold: true, fontSize: 13, color: P.ink, breakLine: true }), T(t[1], { fontSize: 11, color: P.muted })], { x: 0.72, y, w: 6.3, h: 0.52, fontFace: FONT, valign: "middle", margin: 0 });
});
card(s, 7.4, 3.65, 5.43, 1.45, "Also done", "One test walks the whole product on real MySQL, from connecting to dropping an index. The pages were also checked by hand in the browser at the end of each phase.", "green", { size: 12.5, headSize: 14.5 });
card(s, 7.4, 5.22, 5.43, 1.6, "What this does not show", "No browser automation and no load testing. The automated tests do not use the demo database. Tests do not establish that any query is faster.", "orange", { size: 12.5, headSize: 14.5 });
s.addNotes("Only verified numbers are on this slide. Re-checked on 26 November 2026 while preparing the slides: pytest collected 609 backend tests, the frontend suite ran 246 tests and all passed, and the production build succeeded. The 95 percent backend line coverage and the passing of all 609 backend tests come from the project's own test report, docs/phase13-test-report.md, measured on 3 November 2026; we did not re-run the full backend suite for the slides. Explain what the tests validate. Read-only SELECT: fourteen non-SELECT statements, including DELETE, DROP, a second statement after a semicolon and SELECT INTO, are refused on all five routes that take SQL. Connection validation: every route that touches the database refuses without a session. Password protection: the password appears in no response and in no saved row. Optimization handling: unsafe or rejected rewrites are never shown and an inconclusive equivalence check verifies nothing. Benchmark correctness: a slower result stays labelled Slower and a result mismatch gives no speed claim. Now the limits, which we state ourselves: the pages are tested in a simulated browser with the API mocked, so there is no real browser automation; there is no load testing; the automated tests use throwaway tables in our own metadata database, not the demo database; and tests establish behaviour, not that a query is faster. The application was also checked by hand in a browser at the end of each phase. Sources: docs/testing.md and docs/phase13-test-report.md.");

// ================================================================================================ 21 Results and limitations
s = content("Results and limitations", "RESULTS", "slate", "What we measured, what we can claim, and what we cannot.");
card(s, 0.5, 1.9, 4.0, 2.2, "The one recorded benchmark", "Correlated-subquery rewrite. Original 30.8 ms, rewrite 156 ms, 5 runs. Verdict: SLOWER. It is kept as Slower and counts as 0 successes.", "red", { size: 13.5, headSize: 15.5 });
card(s, 0.5, 4.25, 4.0, 2.6, "What we can claim", "The tool analyzes plans, applies its rules, checks equivalence, measures with a statistical verdict, and reports regressions honestly. The features are implemented and tested.", "green", { size: 13, headSize: 15.5 });
label(s, "Limitations", 4.85, 1.9, 4, P.ink, 17);
bullets(s, ["Timing is noisy: one machine, one data set, one query at a time", "Rule-based: only 8 rewrite rules, 9 advisories and 5 index rules", "Equivalence is checked on today's data, not proven", "The index simulation does not measure write cost or disk space", "MySQL 8 only, one SELECT at a time", "No login: a single-user local tool, not for a shared network", "No recorded index speed-up and no successful optimization in the saved history"], 4.85, 2.3, 4.2, 4.55, { size: 13.5, space: 8 });
card(s, 9.3, 1.9, 3.53, 2.2, "Not claimed", "That every recommendation improves performance, that equivalence is proven, or that QueryLens uses AI.", "orange", { size: 13, headSize: 15.5 });
card(s, 9.3, 4.25, 3.53, 2.6, "Why the negative result matters", "It shows the verdict logic works: a plausible rewrite was measured, found slower, and reported as slower instead of being hidden.", "purple", { size: 13, headSize: 15.5 });
s.addNotes("Separate what we measured from what we can claim. The one benchmark recorded in the app is the correlated-subquery rewrite, which came out slower: 30.8 milliseconds for the original and 156 for the rewrite over 5 runs, and QueryLens kept it and shows it as Slower. We did not replace it with a better-looking example. Do not describe any index speed-up as a result, because none is recorded in the saved history. The limitations come from docs/known-limitations.md: timing is noisy and describes one query on one machine and one data set; there are only eight rewrite rules, nine advisories and five index rules; equivalence is checked, not proven; the index simulator does not measure write cost or disk space; it supports MySQL 8 and one SELECT at a time; and there is no login, so it must not be exposed to a network. The purple box explains why the negative result is still valuable: it demonstrates that the validation part of the system works. A rewrite being logically correct does not mean it is faster, and measuring is the only way to know.");

// ================================================================================================ 22 Future enhancements
s = content("Future enhancements (not implemented)", "FUTURE WORK", "slate", "Ideas that follow from the limitations we state. None of these is built.");
[["Measure the cost of an index", "Time INSERT, UPDATE and DELETE and report disk space, so the simulator can judge the whole trade-off, not only reads.", "green"],
 ["More rewrite rules", "For example turning IN (subquery) into a join. Today only 8 rules exist, and some patterns are warnings only.", "purple"],
 ["More of the tool tested end to end", "Browser automation for the pages and load testing. Frontend coverage is not measured yet.", "green"],
 ["Login before shared use", "The API has no login. A shared deployment would need authentication first.", "red"],
 ["Other versions and databases", "Only MySQL 8.0.46 was tested. Other versions or systems would need testing and likely changes.", "blue"],
 ["Larger and more varied benchmarks", "More runs and more data sets, since one machine and one data set give noisy timings.", "orange"]].forEach((f, i) => {
  const col = i % 3, row = Math.floor(i / 3);
  card(s, 0.5 + col * 4.15, 1.95 + row * 2.2, 4.0, 2.0, f[0], f[1], f[2], { size: 14, headSize: 16.5 });
});
caption(s, "Separate from the implemented features on the previous slides. Each idea is drawn from the project's own known-limitations document.", 0.5, 6.45, 12.33, 0.3);
s.addNotes("This slide is clearly separated from what we built. Every item follows from a limitation we state in docs/known-limitations.md. First, measuring the cost of an index: the simulator measures only reads, so timing writes and reporting disk space would complete the trade-off. Second, more rewrite rules, for example turning IN with a subquery into a join; today only eight rewrite rules exist and some patterns are warnings only. Third, more testing: browser automation and load testing, and measuring frontend coverage. Fourth, a login, because the API has none and a shared deployment would need one. Fifth, other MySQL versions or other database systems, which were not tested. Sixth, larger and more varied benchmarks, since a single machine and data set gives noisy timings. Stress that none of these is implemented and none is claimed in this presentation.");

// ================================================================================================ 23 Conclusion
s = pres.addSlide({ masterName: "TITLE_DARK" });
slideNo += 1;
s.addText("Conclusion", { placeholder: "title" });
[["ANALYZE", "Plain-English plans: estimated versus measured numbers, never mixed up.", "5B9BFF"], ["OPTIMIZE", "8 rewrite rules, 9 advisories and 5 index rules, written as explicit, checkable code. No AI.", "B79BFF"], ["VALIDATE", "Equivalence checking and a statistical benchmark. Our own recorded rewrite came out slower, and QueryLens said so.", "4FD1A1"]].forEach((r, i) => {
  const y = 2.4 + i * 1.12;
  s.addShape(SH.rect, { x: 0.7, y: y + 0.05, w: 0.12, h: 0.85, fill: { color: r[2] }, line: { color: r[2], width: 0 } });
  s.addText([T(r[0], { bold: true, color: r[2], fontSize: 18, breakLine: true }), T(r[1], { color: P.white, fontSize: 16 })], { x: 1.0, y, w: 7.2, h: 0.95, fontFace: FONT, valign: "middle", margin: 0 });
});
s.addText("Questions?", { x: 8.9, y: 2.3, w: 4.0, h: 0.9, fontFace: FONT, fontSize: 46, bold: true, color: P.white, margin: 0, valign: "middle" });
s.addShape(SH.line, { x: 8.9, y: 3.35, w: 3.6, h: 0, line: { color: "334A6E", width: 1 } });
[["V Sriyans", "124AD0046"], ["Ch Mohith", "124AD0028"], ["B Ranjith", "124AD0037"]].forEach((m2, i) => {
  s.addText(m2[0], { x: 8.9, y: 3.5 + i * 0.42, w: 1.9, h: 0.38, fontFace: FONT, fontSize: 17, bold: true, color: P.white, valign: "middle", margin: 0 });
  s.addText(m2[1], { x: 10.8, y: 3.5 + i * 0.42, w: 2.0, h: 0.38, fontFace: MONO, fontSize: 14, color: P.onDark, valign: "middle", margin: 0 });
});
s.addText("QueryLens: SQL Query Performance Analyzer and Optimization System", { x: 0.7, y: 6.55, w: 11.5, h: 0.4, fontFace: FONT, fontSize: 14, color: P.onDark, margin: 0 });
s.addNotes("Close with the three things the project does. It analyzes: it explains how MySQL runs a query and keeps estimated and measured numbers apart. It optimizes using predefined rules, eight rewrite rules, nine advisories and five index rules, all explicit code and no AI. And it validates: it checks that a rewrite returns the same rows and measures it with a statistical verdict, and our own recorded rewrite came out slower and QueryLens reported it as slower. Then invite questions. Likely questions and answers. Is it AI? No, it uses fixed rules written in Python; there is no language model or external API. Where is the password stored? Nowhere: it is used once and kept only in server memory; the browser gets a session token. Can it change my data? Only the Index Simulator can, after approval and an exact-statement confirmation, and it can drop what it created. Why was the rewrite slower? The benchmark measured it on this data and machine; the rule is logically correct, but correct does not mean faster, and QueryLens reports the measurement. Does every recommendation improve performance? No; recommendations are suggestions with estimated benefits, and only a measurement can show the effect. Is equivalence proven? No; it is checked on today's data.");

if (slideNo !== TOTAL) throw new Error(`Expected ${TOTAL} slides, built ${slideNo}`);

(async () => {
  const out = path.join(__dirname, "QueryLens_Project_Presentation.pptx");
  await pres.writeFile({ fileName: out });
  console.log("wrote", out, "with", slideNo, "slides");
})();
