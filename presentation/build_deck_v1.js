// Builds QueryLens_Project_Presentation.pptx: exactly 14 slides (1 title, 12 content, 1 thank-you), editable, notes on every slide.
// Tooling only (not part of the application). Needs pptxgenjs installed outside the project:  npm install -g pptxgenjs
// Run from this folder:  node build_deck.js      (set NODE_PATH to the global node_modules; APPLY_THEME may point to the pptx skill's apply_theme.js)
// Screenshots in images/shot_*.png were captured from the running QueryLens app (pages that read only its saved history).
// Every number comes from the repository (README, docs/*.md, source code) or from that saved history; nothing is invented.
const path = require("path");
const fs = require("fs");
const pptxgen = require("pptxgenjs");

const img = (f) => path.join(__dirname, "images", f);
const pngSize = (p) => { const b = fs.readFileSync(p); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; };
function fit(p, maxW, maxH) { const s = pngSize(p); const r = Math.min(maxW / s.w, maxH / s.h); return { w: s.w * r, h: s.h * r }; }

const THEME = {
  name: "QueryLens", headFontFace: "Cambria", bodyFontFace: "Calibri",
  colors: { dk1: "0F1F3D", lt1: "FFFFFF", dk2: "334155", lt2: "EEF2F9", accent1: "2563EB", accent2: "F59E0B", accent3: "16A34A",
            accent4: "DC2626", accent5: "7C3AED", accent6: "64748B", hlink: "2563EB", folHlink: "7C3AED" },
};
const hex = THEME.colors;

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 in
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
pres.title = "QueryLens: SQL Query Performance Analyzer and Optimization System";
pres.subject = "B.Tech DBMS project presentation";
pres.company = "";
const C = pres.SchemeColor;

pres.defineSlideMaster({
  title: "TITLE_DARK", background: { color: hex.dk1 },
  objects: [
    { placeholder: { options: { name: "title", type: "title", x: 0.7, y: 1.3, w: 7.4, h: 2.2, fontFace: "+mj-lt", fontSize: 40, bold: true, color: C.background1, align: "left", valign: "top" }, text: "" } },
    { placeholder: { options: { name: "body", type: "body", x: 0.7, y: 3.7, w: 7.4, h: 2.6, fontFace: "+mn-lt", fontSize: 20, color: C.background2, align: "left", valign: "top" }, text: "" } },
  ],
});
pres.defineSlideMaster({
  title: "CONTENT", background: { color: hex.lt1 },
  objects: [
    { placeholder: { options: { name: "title", type: "title", x: 0.5, y: 0.28, w: 12.3, h: 0.85, fontFace: "+mj-lt", fontSize: 32, bold: true, color: C.text1, align: "left", valign: "middle" }, text: "" } },
    { text: { text: "QueryLens | SQL Query Performance Analyzer and Optimization System | B.Tech DBMS project", options: { x: 0.5, y: 7.04, w: 10.5, h: 0.3, fontFace: "+mn-lt", fontSize: 11, color: C.text2, margin: 0 } } },
  ],
  slideNumber: { x: 12.3, y: 7.04, w: 0.6, h: 0.3, fontFace: "+mn-lt", fontSize: 11, color: C.text2, align: "right" },
});

const bullets = (items, o = {}) => items.map((t, i) => ({ text: t, options: { bullet: true, breakLine: i < items.length - 1, paraSpaceAfter: o.space ?? 8 } }));
const body = (s, items, x, y, w, h, o = {}) => s.addText(bullets(items, o), { x, y, w, h, fontFace: "Calibri", fontSize: o.size ?? 18, color: C.text1, valign: "top", margin: 0.05, isTextBox: true, objectName: o.name ?? "Bullets" });
function card(s, x, y, w, h, head, text, color, o = {}) {
  s.addShape(pres.ShapeType.roundRect, { x, y, w, h, fill: { color: o.fill ?? hex.lt2 }, line: { color, width: 1.5 }, rectRadius: 0.08, objectName: `Card ${head}` });
  const runs = [{ text: head, options: { bold: true, fontSize: o.headSize ?? 17, color: o.headColor ?? color, breakLine: !!text } }];
  if (text) runs.push({ text, options: { fontSize: o.size ?? 15, color: hex.dk1 } });
  s.addText(runs, { x: x + 0.12, y: y + 0.07, w: w - 0.24, h: h - 0.14, fontFace: "Calibri", valign: o.valign ?? "top", margin: 0.03, isTextBox: true, objectName: `Card text ${head}` });
}
const caption = (s, t, x, y, w, h = 0.3) => s.addText(t, { x, y, w, h, fontFace: "Calibri", fontSize: 12, color: C.text2, italic: true, margin: 0, valign: "top", isTextBox: true, objectName: "Caption" });
function picture(s, f, x, y, maxW, maxH, alt) { const p = img(f); const d = fit(p, maxW, maxH); s.addImage({ path: p, x, y, w: d.w, h: d.h, altText: alt }); s.addShape(pres.ShapeType.rect, { x, y, w: d.w, h: d.h, fill: { type: "none" }, line: { color: "CBD5E1", width: 1 }, objectName: "Screenshot frame" }); return d; }
const label = (s, t, x, y, w, color) => s.addText(t, { x, y, w, h: 0.4, fontFace: "Cambria", fontSize: 20, bold: true, color: color ?? C.text1, margin: 0, isTextBox: true });
const arrow = (s, x1, y1, x2, y2, color = "64748B") => s.addShape(pres.ShapeType.line, { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1) || 0.001, h: Math.abs(y2 - y1) || 0.001, flipH: x2 < x1, flipV: y2 < y1, line: { color, width: 2.25, endArrowType: "triangle" } });

// ============================================================ 1 Title
let s = pres.addSlide({ masterName: "TITLE_DARK" });
s.addText("QueryLens", { placeholder: "title" });
s.addText([{ text: "SQL Query Performance Analyzer and Optimization System", options: { bold: true, color: "FFFFFF", fontSize: 24, breakLine: true } },
           { text: " ", options: { fontSize: 8, breakLine: true } },
           { text: "B.Tech DBMS project", options: { breakLine: true } },
           { text: "Understand why a MySQL query is slow, and check whether a suggested change really helps", options: { fontSize: 16 } }], { placeholder: "body" });
{ const p = img("shot_dashboard_cards.png"); const d = fit(p, 4.9, 3.0); s.addImage({ path: p, x: 8.1, y: 1.2, w: d.w, h: d.h, altText: "QueryLens dashboard cards" });
  s.addText("The QueryLens Dashboard (real screenshot of the finished app)", { x: 8.1, y: 1.2 + d.h + 0.08, w: 4.9, h: 0.5, fontFace: "Calibri", fontSize: 12, italic: true, color: hex.lt2, margin: 0, isTextBox: true }); }
s.addNotes("Introduce the project: QueryLens is a web tool for MySQL. You give it a SELECT query. It shows how MySQL plans to run it, suggests rewrites and indexes with reasons, and then measures whether a change really makes the query faster. It uses no AI and no outside service; every suggestion comes from fixed rules. The picture is a real screenshot of the finished application's Dashboard. Add your name, roll number and guide on this slide before presenting; they were not available in the project files so they are intentionally left out.");

// ============================================================ 2 Problem
s = pres.addSlide({ masterName: "CONTENT" });
s.addText("Problem and motivation", { placeholder: "title" });
label(s, "The problem", 0.5, 1.3, 5);
body(s, ["A slow SQL query makes pages and reports wait", "On a big table, MySQL may read every row to answer one question",
         "Finding the reason means reading execution plans, which is hard for beginners",
         "A suggested fix may not actually help. You must measure it"], 0.5, 1.75, 6.2, 3.6, { size: 20, space: 12 });
// illustration (not data)
s.addShape(pres.ShapeType.roundRect, { x: 7.1, y: 1.35, w: 5.7, h: 3.0, fill: { color: hex.lt2 }, line: { color: hex.accent6, width: 1 }, rectRadius: 0.08 });
s.addText("Illustration (not measured data)", { x: 7.25, y: 1.4, w: 5.4, h: 0.3, fontFace: "Calibri", fontSize: 12, italic: true, color: C.text2, margin: 0, isTextBox: true });
card(s, 7.3, 1.8, 2.55, 2.35, "No index", "MySQL reads every row of the table, then keeps the matches", hex.accent4, { size: 16, headSize: 18, fill: "FEF2F2" });
card(s, 10.0, 1.8, 2.6, 2.35, "With an index", "MySQL jumps straight to the matching rows", hex.accent3, { size: 16, headSize: 18, fill: "E7F7EE" });
card(s, 0.5, 5.45, 12.3, 1.3, "What QueryLens aims to solve", "Explain the plan in plain English  →  suggest rewrites and indexes with reasons  →  check the rewrite returns the same rows  →  measure honestly and say Faster, Slower or No clear difference.", hex.accent1, { size: 18, headSize: 19 });
caption(s, "Our demo database (database/sample_data.sql): 200,000 employees and 500,000 orders, with some columns deliberately left without an index.", 7.1, 4.45, 5.7, 0.7);
s.addNotes("Keep it simple. A query is slow when MySQL has to read far more rows than it needs. The classic reason is a missing index. Beginners find it hard to read a plan and to know whether a change helps. QueryLens addresses those three things: it explains the plan, suggests changes with reasons, and measures. The two boxes on the right are an illustration, not measured data. The demo database is generated by database/sample_data.sql and the expected sizes (200,000 employees, 500,000 orders) are written there.");

// ============================================================ 3 Objectives and features
s = pres.addSlide({ masterName: "CONTENT" });
s.addText("Project objectives and main features", { placeholder: "title" });
label(s, "What we set out to build", 0.5, 1.3, 5.5);
body(s, ["Connect to MySQL and run a query safely", "Explain how MySQL runs it", "Suggest rewrites and indexes, with reasons and drawbacks",
         "Let the user approve each suggestion", "Measure it honestly before claiming improvement"], 0.5, 1.75, 5.2, 3.6, { size: 19, space: 11 });
const feats = [["Database Connection", hex.accent1], ["SQL Query Editor", hex.accent1], ["Query Analysis", hex.accent1], ["Execution Plan", hex.accent1],
               ["Recommendations", hex.accent5], ["Performance Comparison", hex.accent5], ["Index Simulator", hex.accent5], ["Query History", hex.accent3],
               ["Slow Queries", hex.accent3], ["Dashboard", hex.accent3], ["System Status", hex.accent6]];
feats.forEach((f, i) => {
  const col = i % 3, row = Math.floor(i / 3);
  card(s, 6.1 + col * 2.3, 1.45 + row * 1.05, 2.2, 0.9, f[0], "", f[1], { headSize: 15, valign: "middle", fill: "FFFFFF", headColor: hex.dk1 });
});
s.addText("The 11 pages of the finished app (sidebar of the real application)", { x: 6.1, y: 5.7, w: 6.8, h: 0.35, fontFace: "Calibri", fontSize: 12, italic: true, color: C.text2, margin: 0, isTextBox: true });
card(s, 0.5, 5.55, 5.2, 1.25, "Built on rules, not AI", "Eight rewrite rules, nine advisories and five index rules, all written in the code.", hex.accent2, { fill: "FFF6DD", size: 15, headSize: 16 });
s.addNotes("These are the objectives and the pages we actually built; the page names are exactly the sidebar names in the application. Blue pages are about understanding a query, purple pages are about improving and measuring, green pages are about remembering and summarizing. There is no AI: the project has eight rewrite rules, nine advisory warnings and five index rules (see docs/architecture.md, section 6). Say that this makes every suggestion explainable.");

// ============================================================ 4 Architecture
s = pres.addSlide({ masterName: "CONTENT" });
s.addText("System architecture and technology stack", { placeholder: "title" });
card(s, 0.4, 1.4, 3.0, 2.25, "1. Browser", "React app (Vite) at localhost:5173. 11 pages, charts, plan diagram, SQL editor.", hex.accent1, { size: 14, headSize: 17 });
card(s, 4.4, 1.4, 3.0, 2.25, "2. Backend", "FastAPI at 127.0.0.1:8000. Checks SQL, explains, suggests, measures, saves.", hex.accent3, { size: 14, headSize: 17, fill: "E7F7EE" });
card(s, 8.6, 1.15, 4.3, 1.3, "3. Demo database", "MySQL: querylens_demo. The data we analyze. Account: querylens_dev (SELECT and INDEX only).", hex.accent2, { size: 13, headSize: 16, fill: "FFF6DD" });
card(s, 8.6, 2.6, 4.3, 1.3, "4. Metadata database", "MySQL: querylens_meta. History, results, settings. Account: querylens_app. No passwords stored.", hex.accent5, { size: 13, headSize: 16, fill: "F3EEFE" });
arrow(s, 3.4, 2.5, 4.4, 2.5); arrow(s, 7.4, 2.0, 8.6, 1.9); arrow(s, 7.4, 3.1, 8.6, 3.25);
s.addText("/api (JSON)", { x: 3.35, y: 2.15, w: 1.1, h: 0.3, fontFace: "Calibri", fontSize: 11, color: C.text2, align: "center", margin: 0, isTextBox: true });
s.addText("SQL", { x: 7.5, y: 1.7, w: 0.9, h: 0.3, fontFace: "Calibri", fontSize: 11, color: C.text2, align: "center", margin: 0, isTextBox: true });
const st = [["Frontend", "React 18, Vite, React Router, plain CSS, React Flow (plan diagram), Recharts (charts), CodeMirror (editor)"],
            ["Backend", "Python 3.12, FastAPI, SQLAlchemy, PyMySQL, SQLGlot (SQL parser), Pydantic"],
            ["Database", "MySQL 8 (8.0.18 or later for EXPLAIN ANALYZE)"]];
st.forEach((r, i) => { card(s, 0.4 + i * 4.2, 4.1, 4.0, 1.45, r[0], r[1], hex.accent6, { size: 13, headSize: 16, fill: "FFFFFF", headColor: hex.dk1 }); });
card(s, 0.4, 5.7, 12.5, 1.15, "Safety built in", "Only one read-only SELECT runs, inside a read-only transaction, with a 10 s time limit and a 1,000-row cap. The password is used once and kept only in server memory.", hex.accent4, { size: 15, headSize: 16, fill: "FEF2F2" });
s.addNotes("Walk left to right. The browser shows the pages. It talks to the FastAPI backend through /api (the Vite dev server forwards those calls to port 8000). The backend keeps two separate MySQL connections: the demo database whose data we analyze, and QueryLens' own metadata database. They use two different MySQL accounts, so QueryLens' notes can never damage the demo data and the demo account can only SELECT and create or drop an index. The password typed on the Connection page is used once; the browser only receives an opaque session token. Sources: docs/architecture.md and docs/installation.md. The stack lists come from backend/requirements.txt and frontend/package.json.");

// ============================================================ 5 Workflow
s = pres.addSlide({ masterName: "CONTENT" });
s.addText("User workflow: what you do and what happens inside", { placeholder: "title" });
const steps = [
  ["1  Connect", "Database Connection", "Type host, user, password, database", "Opens a session; keeps it in memory; returns only a token"],
  ["2  Write SQL", "SQL Query Editor", "Type one SELECT and press Execute", "Parses it, refuses anything not a read-only SELECT, runs it with limits"],
  ["3  Explain", "Query Analysis, Execution Plan", "Press Explain plan (or Run EXPLAIN ANALYZE)", "Asks MySQL for the plan, turns it into steps, badges and a diagram"],
  ["4  Get ideas", "Recommendations", "Press Analyze query", "Applies rules to find rewrites, warnings and index ideas"],
  ["5  Approve and measure", "Performance Comparison, Index Simulator", "Check equivalence, Approve, then run a benchmark or simulation", "Compares results, runs repeated timed runs, gives a verdict"],
  ["6  Review", "History, Slow Queries, Dashboard", "Open the saved pages", "Reads the saved history and summarizes it"],
];
steps.forEach((r, i) => {
  const x = 0.4 + i * 2.1;
  s.addShape(pres.ShapeType.roundRect, { x, y: 1.3, w: 2.0, h: 0.8, fill: { color: i < 3 ? hex.accent1 : i < 5 ? hex.accent5 : hex.accent3 }, line: { color: "FFFFFF", width: 0 }, rectRadius: 0.08 });
  s.addText(r[0], { x, y: 1.3, w: 2.0, h: 0.8, fontFace: "Cambria", fontSize: 16, bold: true, color: "FFFFFF", align: "center", valign: "middle", margin: 0.04, isTextBox: true });
  s.addText(r[1], { x, y: 2.15, w: 2.0, h: 0.7, fontFace: "Calibri", fontSize: 12, italic: true, color: C.text2, align: "center", valign: "top", margin: 0.03, isTextBox: true });
  card(s, x, 2.9, 2.0, 1.55, "You", r[2], hex.accent6, { size: 13, headSize: 14, fill: "FFFFFF", headColor: hex.dk1 });
  card(s, x, 4.55, 2.0, 1.95, "Inside QueryLens", r[3], hex.accent3, { size: 13, headSize: 14, fill: "E7F7EE" });
});
caption(s, "Page names are the sidebar names of the real application. The Index Simulator is the only step that can change the database, and only after you confirm the exact statement.", 0.4, 6.55, 12.5, 0.45);
s.addNotes("This is the path a user follows, left to right, with the matching page name under each step. Under 'You' is the action; under 'Inside QueryLens' is what the system does. Step 2: the validator parses the query with SQLGlot and refuses anything that is not a single read-only SELECT. Step 3: Explain plan only asks MySQL for its plan; EXPLAIN ANALYZE runs the query once. Step 4: rule-based suggestions. Step 5: equivalence check, approval and benchmark for rewrites; index simulation for approved indexes. Step 6: Query History, Slow Queries and the Dashboard read QueryLens' saved data and do not need a database connection.");

// ============================================================ 6 Analysis and plans
s = pres.addSlide({ masterName: "CONTENT" });
s.addText("SQL query analysis and execution plans", { placeholder: "title" });
card(s, 0.5, 1.3, 3.55, 2.0, "Explain plan", "Estimate only. MySQL says how it would run the query. The query is NOT run.", hex.accent2, { size: 15, headSize: 18, fill: "FFF6DD" });
card(s, 4.2, 1.3, 3.55, 2.0, "Run EXPLAIN ANALYZE", "Measured. The query runs once (read-only, 10 s limit) and real time and rows are added.", hex.accent3, { size: 15, headSize: 18, fill: "E7F7EE" });
label(s, "Four numbers, always labelled", 0.5, 3.5, 7);
const four = [["Estimated cost", "optimizer units, not seconds"], ["Estimated rows", "optimizer's guess"], ["Actual time", "measured, one run"], ["Actual rows", "measured"]];
four.forEach((f, i) => card(s, 0.5 + i * 1.88, 3.95, 1.78, 1.35, f[0], f[1], i < 2 ? hex.accent2 : hex.accent3, { size: 12.5, headSize: 14, fill: "FFFFFF" }));
body(s, ["Badges: Index used or not, Full table scan, Filesort, Temporary table", "Plain-English steps and possible problems", "The same plan is drawn as a diagram on the Execution Plan page"], 0.5, 5.4, 7.3, 1.5, { size: 15, space: 5 });
s.addTable([
  [{ text: "Access type", options: { bold: true, color: "FFFFFF", fill: { color: hex.dk1 }, fontSize: 14 } }, { text: "Meaning", options: { bold: true, color: "FFFFFF", fill: { color: hex.dk1 }, fontSize: 14 } }],
  [{ text: "ALL", options: { bold: true, color: hex.accent4 } }, "Full table scan: reads every row"], [{ text: "index", options: { bold: true, color: hex.accent2 } }, "Full index scan"],
  [{ text: "range", options: { bold: true, color: hex.accent3 } }, "A range of an index"], [{ text: "ref", options: { bold: true, color: hex.accent3 } }, "Index lookup"],
  [{ text: "eq_ref", options: { bold: true, color: hex.accent3 } }, "One row per lookup"], [{ text: "const", options: { bold: true, color: hex.accent3 } }, "A single row"],
], { x: 8.2, y: 1.3, w: 4.7, colW: [1.3, 3.4], rowH: 0.46, fontSize: 14, color: hex.dk1, border: { type: "solid", color: "CBD5E1", pt: 0.75 }, fill: { color: "FFFFFF" }, objectName: "Access type table" });
card(s, 8.2, 4.7, 4.7, 2.1, "What we did", "Turned MySQL's EXPLAIN output into a tree, plain-English steps and findings (backend/app/analyzers/plan_analyzer.py), and drew it with React Flow.", hex.accent3, { size: 14, headSize: 15, fill: "E7F7EE" });
s.addNotes("There are two buttons and the page always says which one produced the numbers. Explain plan shows the badge 'Estimate only: the query was not run'. Run EXPLAIN ANALYZE shows 'Measured: the query was run'. Estimated cost is MySQL's own relative score and is never seconds. Estimated rows is a guess from table statistics; actual rows is what really happened. Access type ALL means a full table scan, and it is highlighted because it is the usual sign of a missing index. If MySQL expects to read more than 200,000 rows, QueryLens asks you to confirm before running EXPLAIN ANALYZE. This page needs a database connection, so the slide shows a table rather than a screenshot. Source: frontend/src/pages/QueryAnalysis.jsx and docs/user-guide.md.");

// ============================================================ 7 Index recommendations
s = pres.addSlide({ masterName: "CONTENT" });
s.addText("Index recommendations", { placeholder: "title" });
const flow7 = [["Parse the query", "filters, joins, GROUP BY, ORDER BY"], ["Measure selectivity", "read-only COUNT queries"], ["Check existing indexes", "skip if one already covers it"], ["Recommend", "reason, estimated benefit, drawbacks"]];
flow7.forEach((f, i) => {
  card(s, 0.4 + i * 3.15, 1.3, 2.85, 1.3, f[0], f[1], hex.accent5, { size: 14, headSize: 16, fill: "F3EEFE" });
  if (i < 3) arrow(s, 3.25 + i * 3.15, 1.95, 3.55 + i * 3.15, 1.95, hex.accent5);
});
picture(s, "shot_index_recommendation.png", 0.4, 2.75, 12.5, 2.3, "A saved index recommendation from the QueryLens history");
caption(s, "Real screenshot from Query History: a recommendation for employees(department_id). Status: Proposed. Nothing has been created.", 0.4, 4.95, 12.5, 0.35);
card(s, 0.4, 5.4, 4.05, 1.5, "A recommendation does NOT create an index", "Approve only saves your decision. The database is not changed.", hex.accent4, { size: 14, headSize: 15, fill: "FEF2F2" });
card(s, 4.65, 5.4, 4.05, 1.5, "Index Simulator (optional)", "Builds the approved index after you confirm the exact statement, measures before and after, and can drop it.", hex.accent5, { size: 14, headSize: 15, fill: "F3EEFE" });
card(s, 8.9, 5.4, 4.0, 1.5, "Not recommended when", "the table is tiny, an equal index exists, or the filter matches most rows.", hex.accent2, { size: 14, headSize: 15, fill: "FFF6DD" });
s.addNotes("This slide shows how QueryLens finds index opportunities. It reads the filters, joins, GROUP BY and ORDER BY of your query, measures how selective each column is with read-only COUNT queries, and checks the existing indexes. It then shows a card with the reason, the estimated benefit (always marked as an estimate) and the drawbacks: extra write cost and disk space. The screenshot is real: the history contains a recommendation for an index on employees(department_id), saved with the status Proposed. Be very clear with the professor that approving does not create anything. The only code that can create or drop an index is the Index Simulator, which runs exactly two statement shapes, CREATE INDEX and DROP INDEX, after the user confirms the exact statement. The simulator does not measure the cost of keeping the index up to date. Sources: docs/architecture.md sections 4 and 6, docs/user-guide.md.");

// ============================================================ 8 Rewriting and equivalence
s = pres.addSlide({ masterName: "CONTENT" });
s.addText("SQL rewriting and equivalence checking", { placeholder: "title" });
const flow8 = [["Rule finds a pattern", "8 rewrite rules, e.g. YEAR() on a column, SELECT *, correlated subquery"], ["MySQL accepts it?", "checked with EXPLAIN, not run. Rejected rewrites are never shown"], ["Check equivalence", "runs both queries, compares columns and rows (up to 20,000)"], ["You approve", "only then can it be benchmarked"]];
flow8.forEach((f, i) => {
  card(s, 0.4 + i * 3.15, 1.3, 2.85, 1.75, f[0], f[1], hex.accent5, { size: 14, headSize: 16, fill: "F3EEFE" });
  if (i < 3) arrow(s, 3.25 + i * 3.15, 2.15, 3.55 + i * 3.15, 2.15, hex.accent5);
});
picture(s, "shot_rewrite_card.png", 0.4, 3.25, 12.5, 1.5, "A saved rewrite marked Approved and Same results verified");
caption(s, "Real screenshot from Query History: a rewrite that was checked (Same results verified) and approved.", 0.4, 4.85, 12.5, 0.35);
card(s, 0.4, 5.3, 4.05, 1.6, "Why check?", "A faster query that returns different rows is not an optimization.", hex.accent1, { size: 15, headSize: 16 });
card(s, 4.65, 5.3, 4.05, 1.6, "Honest wording", "\"Same results on today's data\": a check, not a proof. Too many rows or a time-out: \"Check inconclusive\".", hex.accent2, { size: 14, headSize: 15, fill: "FFF6DD" });
card(s, 8.9, 5.3, 4.0, 1.6, "What we did", "Wrote the rules on the SQLGlot syntax tree and the equivalence check (optimization_service.py).", hex.accent3, { size: 14, headSize: 15, fill: "E7F7EE" });
s.addNotes("A rewrite is a different way of writing the same question. QueryLens has eight rewrite rules: SELECT * to a column list, YEAR() and DATE() on a column to a date range, arithmetic moved away from a column, LOWER or UPPER removed on a case-insensitive column, OR on one column to IN, HAVING to WHERE, and a correlated aggregate subquery to a join. A rewrite is shown only after MySQL accepts it with EXPLAIN. Then the user presses Check equivalence: both queries run read-only with the time limit and the results are compared. If either query times out or returns more than 20,000 rows, the answer is inconclusive and nothing is marked verified. The screenshot is the real saved rewrite from the history: Replace the correlated subquery with a join to grouped results, Approved and Same results verified. Sources: backend/app/optimizers/rewrite_rules.py, backend/app/services/optimization_service.py, docs/architecture.md section 5.");

// ============================================================ 9 Benchmarking
s = pres.addSlide({ masterName: "CONTENT" });
s.addText("Performance benchmarking", { placeholder: "title" });
label(s, "How the comparison is made", 0.5, 1.25, 6);
body(s, ["One warm-up run per query is thrown away", "3 to 20 measured runs (default 5), alternating original and rewrite so caching treats both equally",
         "Stops after 60 seconds", "Verdict: a change counts only if it is more than 2.5 standard errors and at least 5% of the original average"], 0.5, 1.7, 6.2, 3.3, { size: 17, space: 8 });
const outc = [["Faster", hex.accent3, "E7F7EE"], ["Slower", hex.accent4, "FEF2F2"], ["No clear difference", hex.accent2, "FFF6DD"], ["Not enough data", hex.accent6, "F1F5F9"]];
outc.forEach((o, i) => card(s, 0.5 + i * 1.55, 5.05, 1.5, 0.9, o[0], "", o[1], { fill: o[2], headSize: 14, valign: "middle", headColor: hex.dk1 }));
s.addText("The four possible verdicts (the app's own labels)", { x: 0.5, y: 6.0, w: 6.4, h: 0.3, fontFace: "Calibri", fontSize: 12, italic: true, color: C.text2, margin: 0, isTextBox: true });
picture(s, "shot_benchmark_result.png", 6.9, 1.25, 6.0, 1.4, "Recorded benchmark: the rewrite was slower");
picture(s, "shot_benchmark_graphs.png", 6.9, 2.8, 6.0, 1.75, "Benchmark graphs of the recorded result");
s.addText([{ text: "30.8 ms", options: { fontSize: 30, bold: true, color: hex.accent1 } }, { text: "  original      ", options: { fontSize: 15, color: hex.dk1 } },
           { text: "156 ms", options: { fontSize: 30, bold: true, color: hex.accent4 } }, { text: "  rewrite  →  Slower", options: { fontSize: 15, bold: true, color: hex.accent4 } }],
  { x: 6.9, y: 4.65, w: 6.0, h: 0.7, fontFace: "Calibri", valign: "middle", margin: 0.03, isTextBox: true });
caption(s, "Real recorded result in the app: correlated-subquery rewrite, average of 5 runs each.", 6.9, 5.4, 6.0, 0.6);
card(s, 0.5, 6.3, 12.4, 0.62, "QueryLens reports regressions as honestly as improvements.", "", hex.accent4, { fill: "FEF2F2", headSize: 17, valign: "middle", headColor: hex.accent4 });
s.addNotes("This is the most important slide for honesty. A benchmark does not trust a single run. Each query first runs once as a warm-up that is discarded, then the measured runs alternate between the original and the rewrite so caching and other load affect both equally. The verdict compares the averages with their standard error: it says Faster or Slower only if the change is bigger than 2.5 standard errors and at least 5 percent of the original average; otherwise No clear difference; with too few usable runs, Not enough data. The numbers 2.5 and 5 percent are design choices of the project. The screenshots are the real recorded benchmark in the app: the correlated-subquery rewrite was SLOWER, 156 ms against 30.8 ms over 5 runs, and QueryLens kept it visible as Slower. Say clearly: this is a real result on this data and this machine, and it shows that QueryLens can identify regressions, not only improvements. Sources: docs/architecture.md section 5 and the Performance Comparison page.");

// ============================================================ 10 History and Dashboard
s = pres.addSlide({ masterName: "CONTENT" });
s.addText("Query history and dashboard", { placeholder: "title" });
card(s, 0.4, 1.25, 3.75, 2.2, "What is saved (querylens_meta)", "Each analyzed query and its plan facts, every suggestion and decision, every benchmark or simulation, and the settings.", hex.accent5, { size: 14, headSize: 16, fill: "F3EEFE" });
card(s, 0.4, 3.6, 3.75, 1.5, "Query History", "Search, filter, sort and reopen any saved analysis.", hex.accent3, { size: 14, headSize: 16, fill: "E7F7EE" });
card(s, 0.4, 5.25, 3.75, 1.55, "Dashboard", "Totals, benchmark verdicts and graphs, all computed from this history.", hex.accent1, { size: 14, headSize: 16 });
picture(s, "shot_dashboard_cards.png", 4.4, 1.25, 8.5, 2.25, "Dashboard cards");
picture(s, "shot_history_table.png", 4.4, 3.6, 8.5, 2.7, "Query History table");
caption(s, "Real screenshots of the saved history at capture time (2026-11-03): 13 queries, 1 with a measured time, 18 recommendations, 1 benchmarked.", 4.4, 6.35, 8.5, 0.55);
s.addNotes("Everything the user does is remembered in QueryLens' own metadata database: queries with their plan facts, every suggestion with its decision, every benchmark or simulation, and the settings. The Query History page lets you search, filter and reopen an analysis. The Dashboard is computed from the same saved rows; nothing is typed in. At capture time the saved history shows 13 queries, of which one has a measured time (53.4 ms, run in the editor), 18 recommendations (12 index, 6 rewrite), and one benchmark whose verdict is Slower, so Successful optimizations is 0. These are the project's own recorded figures and they depend on what was run; the average time card is over one query only, so do not read it as a general speed measure. A rewrite or index counts as successful only when its latest result was clearly Faster. Sources: docs/architecture.md section 7, backend/app/services/dashboard_service.py.");

// ============================================================ 11 Slow queries
s = pres.addSlide({ masterName: "CONTENT" });
s.addText("Slow query detection", { placeholder: "title" });
picture(s, "shot_slow_queries.png", 0.4, 1.25, 7.2, 2.3, "Slow Queries page: threshold setting");
caption(s, "Real screenshot: threshold 500 ms (default). The list is empty because no saved query was measured above it.", 0.4, 3.6, 7.2, 0.5);
label(s, "How it works", 0.4, 4.15, 4);
body(s, ["Slow = latest measured time strictly above the threshold (1 ms to 1 hour)", "Stopped by the 10 s limit: shown as \"at least\"", "Only explained queries have no time, so they are never listed"], 0.4, 4.55, 7.2, 2.3, { size: 16, space: 6 });
card(s, 7.9, 1.25, 5.0, 1.9, "Possible causes (11)", "Full table scan, no index, function on a column, leading wildcard, correlated subquery, sort without LIMIT, ...", hex.accent2, { size: 14, headSize: 16, fill: "FFF6DD" });
card(s, 7.9, 3.3, 5.0, 1.65, "Analyze again", "Reads the current plan and recommendations. It does not run the query.", hex.accent1, { size: 14, headSize: 16 });
card(s, 7.9, 5.1, 5.0, 1.75, "Re-measure", "After you confirm, runs the query once (read-only) and saves the new time. It may leave the slow list.", hex.accent3, { size: 14, headSize: 16, fill: "E7F7EE" });
s.addNotes("A query is slow when its latest measured time is strictly above a threshold you choose; the default is 500 ms and it is stored in QueryLens' own settings, so nothing in your database changes. The same threshold is used by the Dashboard. If MySQL stopped a query at the 10-second limit, QueryLens only knows it took at least that long and says so. The causes, such as a full table scan or a function on a filtered column, come from the saved plan and the query text; they are possibilities, not a diagnosis. Analyze again reads the plan only; Re-measure runs the query once after a confirmation. The screenshot is real: at the default 500 ms the list is empty because the only measured query in the saved history took about 53 ms. This is not the MySQL slow query log; it only sees what QueryLens ran. Sources: backend/app/services/slow_query_service.py, backend/app/optimizers/slow_causes.py, frontend/src/pages/SlowQueries.jsx.");

// ============================================================ 12 Testing
s = pres.addSlide({ masterName: "CONTENT" });
s.addText("Testing and evaluation", { placeholder: "title" });
const big = [["609", "backend tests", "pytest; collection verified"], ["246", "frontend tests", "Vitest; all passed (checked 2026-11-03)"], ["Build", "production build", "succeeded (checked 2026-11-03)"]];
big.forEach((b, i) => {
  s.addShape(pres.ShapeType.roundRect, { x: 0.5 + i * 2.65, y: 1.3, w: 2.5, h: 1.85, fill: { color: hex.lt2 }, line: { color: hex.accent1, width: 1.5 }, rectRadius: 0.08 });
  s.addText([{ text: b[0], options: { fontFace: "Cambria", fontSize: 38, bold: true, color: hex.accent1, breakLine: true } }, { text: b[1], options: { fontSize: 15, bold: true, color: hex.dk1, breakLine: true } }, { text: b[2], options: { fontSize: 12, color: C.text2 } }],
    { x: 0.55 + i * 2.65, y: 1.35, w: 2.4, h: 1.75, align: "center", valign: "middle", margin: 0.03, isTextBox: true });
});
card(s, 0.5, 3.35, 7.8, 1.2, "Backend result reported in the project", "All 609 passing with 95% line coverage (docs/phase13-test-report.md, 2026-11-03). Only the test count was re-checked for this presentation.", hex.accent2, { size: 14, headSize: 15, fill: "FFF6DD" });
label(s, "What the tests check", 0.5, 4.7, 6);
body(s, ["Only a read-only SELECT is accepted on every SQL route", "Routes that touch the database refuse without a connection", "The password appears in no response and no saved row", "A slower result stays labelled Slower", "One test walks the whole product on real MySQL"], 0.5, 5.1, 7.8, 1.9, { size: 14, space: 3 });
card(s, 8.6, 1.3, 4.3, 2.55, "Also done by hand", "The application was checked in the browser at the end of each phase (docs/testing.md).", hex.accent3, { size: 18, headSize: 19, fill: "E7F7EE" });
card(s, 8.6, 4.05, 4.3, 2.8, "What it does not show", "Tests prove behaviour, not speed. No browser automation, and the automated tests do not use the demo database. No load testing.", hex.accent4, { size: 18, headSize: 19, fill: "FEF2F2" });
s.addNotes("Only verified counts are on this slide. Verified on 2026-11-03 while preparing the slides: pytest collected 609 backend tests, the frontend suite ran 246 tests in 22 files and all passed, and the production build succeeded. Taken from the project's own report and not re-run for this presentation: that all 609 backend tests pass with 95 percent line coverage (docs/phase13-test-report.md, measured 2026-11-03). Explain what the tests establish: safety rules such as read-only SELECT only and no password leakage, correct labelling such as Slower staying Slower, and that the whole flow works on real MySQL. Explain what they do not establish: how fast any query is, accuracy on other data, or behaviour in a browser, because the pages are tested in jsdom with the API mocked. Browser checks were done by hand at the end of each phase according to docs/testing.md. Backend tests use throwaway tables inside querylens_meta, not the demo database.");

// ============================================================ 13 Results, limits, conclusion
s = pres.addSlide({ masterName: "CONTENT" });
s.addText("Results, limitations and conclusion", { placeholder: "title" });
card(s, 0.4, 1.25, 4.15, 3.0, "Measured result (recorded in the app)", "Rewrite: correlated subquery to a join.\nOriginal 30.8 ms, rewrite 156 ms (5 runs).\nVerdict: Slower. It is kept as Slower and counts as 0 successes.", hex.accent4, { size: 18, headSize: 18, fill: "FEF2F2" });
card(s, 0.4, 4.45, 4.15, 2.4, "Examples, not results", "The full-scan versus index picture and the demo queries are illustrations. No index speed-up is claimed here.", hex.accent2, { size: 17, headSize: 18, fill: "FFF6DD" });
label(s, "Limitations", 4.8, 1.25, 4);
body(s, ["Timing is noisy: one machine, one data set", "Rule-based: 8 rewrite rules only", "Equivalence is checked, not proven", "Index simulation does not measure write cost or disk space", "MySQL 8 and one SELECT at a time", "No login: single-user local tool"], 4.8, 1.7, 4.2, 4.8, { size: 17, space: 9 });
label(s, "Conclusion", 9.2, 1.25, 4);
body(s, ["A working tool: explain, suggest, check, measure, remember", "Safe by design", "It tells you when a change does not help"], 9.2, 1.7, 3.7, 2.3, { size: 17, space: 8 });
card(s, 9.2, 4.05, 3.7, 2.8, "Possible future work (not built)", "Measure write cost of an index. More rewrite rules. A login before any shared use. (All named in the project's own limitations.)", hex.accent5, { size: 16, headSize: 17, fill: "F3EEFE" });
s.addNotes("Separate measured results from examples. The one measured benchmark recorded in the app is the correlated-subquery rewrite that came out Slower: 30.8 ms for the original against 156 ms for the rewrite over 5 runs, and QueryLens kept and showed it as Slower. Do not describe any index speed-up as a result, because none is recorded in the saved history at the time of capture. The full-scan versus index picture earlier is an illustration. Limitations, from docs/known-limitations.md: measurements are noisy and describe one query on one data set; there are only eight rewrite rules; equivalence is checked, not proven; the index simulator does not measure the cost of writes or disk space; it supports MySQL 8 and one SELECT at a time; and it has no login so it must not be exposed to a network. The future work items are only things the project's own limitations section names. Close with the main message: QueryLens tells you when a change does not help.");

// ============================================================ 14 Thank you
s = pres.addSlide({ masterName: "TITLE_DARK" });
s.addText("Thank you", { placeholder: "title" });
s.addText([{ text: "Questions?", options: { bold: true, color: "FFFFFF", fontSize: 28, breakLine: true } }, { text: " ", options: { fontSize: 8, breakLine: true } },
           { text: "QueryLens: SQL Query Performance Analyzer and Optimization System", options: { fontSize: 18 } }], { placeholder: "body" });
s.addNotes("Thank the audience and invite questions. Likely questions: Where is the password stored? Nowhere: it is kept in server memory only. Can it change my data? Only the Index Simulator can, after approval and an exact-statement confirmation, and it can drop what it created. Why was the rewrite slower? The benchmark measured it on this data; QueryLens reports Slower rather than hiding it. Is it AI? No, it uses fixed rules.");

(async () => {
  const out = path.join(__dirname, "QueryLens_Project_Presentation.pptx");
  await pres.writeFile({ fileName: out });
  const themeModule = process.env.APPLY_THEME;
  if (themeModule) { const { applyTheme } = require(themeModule); await applyTheme(out, THEME); console.log("theme applied"); }
  console.log("wrote", out);
})();
