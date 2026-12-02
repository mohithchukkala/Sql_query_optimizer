# QueryLens presentation: sources and checks

File: `QueryLens_Project_Presentation.pptx` (editable, **exactly 14 slides**, speaker notes of 120+ words on every slide).
Source script: `build_deck.js` (pptxgenjs). Rebuild with `NODE_PATH="$(npm root -g)" node build_deck.js` from this folder (`npm install -g pptxgenjs` once).
Earlier versions kept beside it: `QueryLens_Project_Presentation_v1_original.pptx`, `_v2_23slides.pptx`, `_v3_14cards.pptx` and the matching `build_deck_*.js`.
Team on slides 1 and 14: V Sriyans 124AD0046, Ch Mohith 124AD0028, B Ranjith 124AD0037. The guide's name and the institution are not in the project files and are not on the slides.

## Design
Database-inspired technical style with no rounded cards: section label, title and a coloured rule per slide; numbered paragraphs, real tables (10), a database-style architecture diagram with
cylinders, SQL panels with removed fragments in red and produced fragments in green, and one native, editable bar chart (slide 10). Each slide uses a different layout.
Colour code: blue = SQL analysis, purple = optimization, green = verification, orange or red = warnings and regressions, slate = metadata and storage.

## Visual polish pass (2026-11-26)
Layout and typography only; no content, rules, examples or slides were added or removed. Changes: dark title slide with a monospace team list and a real Dashboard screenshot; a labelled
scan-versus-index illustration and a three-stage timeline on slide 2; a phase-grouped workflow row (slide 4); numbered rule rows with side-by-side SQL (slide 5); a vertical process timeline (slide 7);
severity-coloured advisory table (slide 8); a headline benchmark result with a larger native chart and a larger per-run crop (slide 10); phase-coloured simulator steps (slide 11);
a statistics strip with four columns and a dark contribution band (slide 13); a team list on slide 14. The earlier dense version is kept as `QueryLens_Project_Presentation_v4_dense.pptx` and `build_deck_v4_dense.js`.

## Structure (1 introduction, 12 content, 1 thank you)
1 Introduction (real Dashboard screenshot), 2 Problem statement and objectives, 3 Architecture and technology stack (component table), 4 User workflow and SQL analysis (EXPLAIN versus EXPLAIN ANALYZE tables, example plan),
5 Rewrite rules 1 to 4, 6 Rewrite rules 5 to 8, 7 Rule-Based Index Recommendation Engine, 8 Advisory detection engine (one table, all nine), 9 Query equivalence checking,
10 Performance benchmarking (native chart of the recorded 30.8 ms / 156 ms), 11 Index Impact Simulator (step table), 12 Dashboard, query history and slow queries, 13 Testing, results, limitations and future scope, 14 Thank you.

## How the content was verified
* Rewrite rules: `backend/app/optimizers/rewrite_rules.py`. The `RULES` registry holds exactly eight codes: REWRITE_SELECT_STAR, REWRITE_YEAR, REWRITE_DATE, REWRITE_ARITHMETIC, REWRITE_CASE,
  REWRITE_OR_TO_IN, REWRITE_HAVING_TO_WHERE, REWRITE_CORRELATED_SUBQUERY. YEAR and DATE are separate rules in the code, so the count of eight is exact; nothing was split or invented.
* Every SQL before-and-after example on slides 5 and 6 was produced by running the real `generate_rewrites` with an in-memory catalog that mirrors the demo schema (no database used);
  each "not applied" statement was checked with a negative case. The examples differ from the engine runs only in line breaks.
* Advisories: `advisories.py` (nine codes; OFFSET threshold 10,000; plan advisories need a join buffer or access type ALL for about 10,000 or more rows with a filter). Severities are those the code assigns.
* Index engine: `index_candidates.py`, `index_stats.py`, `index_recommender.py` (five rule categories; skip conditions under 1,000 rows, an existing index with the same leading columns, a filter matching more than 20% of rows,
  ORDER BY without LIMIT, conditions no index can serve; benefit high at 1% or less, medium at 10% or less; at most 4 key columns; statistics fall back to estimates above 3,000,000 rows).
* Equivalence, benchmark and simulator slides follow `docs/architecture.md`, `docs/user-guide.md`, `optimization_service.py`, `benchmark_stats.py`, `simulator_service.py` and `index_ddl.py`.

## Real data, crops and illustrations
* Screenshots (`images/shot_*.png`) are real captures of the running app from 2026-11-03 (pages that read QueryLens' saved history only). `images/crops/*.png` are plain pixel crops of those captures
  (Dashboard cards row, the per-run benchmark chart, the Slow Queries threshold control, the CREATE INDEX line of a saved recommendation); nothing is redrawn or edited.
  Screenshots are placed at their original aspect ratio. At slide size the small text inside the Dashboard cards is hard to read, so every figure shown in a screenshot is also given in text or a table next to it.
* Recorded figures: 13 saved queries, 1 measured time (53.4 ms), 18 recommendations (12 index, 6 rewrite), and one benchmark: 30.8 ms original, 156 ms rewrite, 5 measured runs, verdict Slower.
  The slide-10 chart plots only those two recorded averages. No index-simulation result is saved in that history, so no index speed-up is claimed anywhere.
* Labelled illustration: the example execution plan on slide 4 (numbers are examples, not a recorded result).

## Checks run
* 2026-11-26: `pytest --collect-only` collected 609 tests; `npx vitest run` gave 246 passed in 22 files; `npm run build` succeeded.
* From `docs/phase13-test-report.md` (2026-11-03), not re-run for the slides: 95% backend line coverage.
* Final file checked programmatically (17 points): exactly 14 slides; intro, 12 content and thank-you slides; all 8 rewrite rules, 9 advisories and 5 index categories with their conditions; SQL examples; benchmark values
  (also in the chart data); test statistics; limitations; screenshots not distorted; no shape past the slide edge; no text under 9 pt (9 pt only for small code labels, 10 pt minimum for explanatory text);
  no rounded cards; notes on every slide; no AI claims except negations. Every slide was also rendered with PowerPoint and inspected for overlap.
