# Sample queries

The fifteen queries below are in [`database/demonstration_queries.sql`](../database/demonstration_queries.sql). They are written
for the demo database from `database/sample_data.sql` (see [installation.md](installation.md), step 3). Paste one into the
**SQL Query Editor**, or load it from the **Examples** menu there.

**How to read this page.** The "what to expect" column is the intent of each query and the rule you should see QueryLens
apply. It is **not a measured result**. Which plan MySQL picks, and how long a query takes, depend on your server, its
version, its cache and its load. This documentation does not quote timings: run the query and read the numbers QueryLens
shows you. If QueryLens shows something different from the expectation, believe QueryLens: the plan it shows is the real one.

The demo data is generated with a fixed seed, so every installation gets the same rows. The demo deliberately has **no index**
on `employees.department_id`, `students.department_id`, `orders.customer_id`, `orders.product_id`, `salary`, `joining_date`,
`order_date`, `status`, `gpa` or `customers.city`, so that there is something to recommend. It does have a unique index on
`employees.email`, and indexes on `employees.last_name`, `customers.email`, `products.category` and `students.email`.

## The queries

| # | Query (short) | What it exercises | What to expect |
|---|---|---|---|
| 1 | `employees WHERE department_id = 10` | Filter on an unindexed column | A full table scan in the plan; an index recommendation on `department_id`. |
| 2 | `employees WHERE email = '…'` | A lookup on a unique index | A single-row index lookup (access type `const`) and no problem findings. Use it as the "good" baseline. |
| 3 | `employees WHERE last_name = 'Sharma'` | A lookup on a non-unique index | An index lookup (`ref`) on `idx_emp_last_name`. |
| 4 | `employees WHERE YEAR(joining_date) = 2022` | A function on a filtered column | The function blocks index use; the `REWRITE_YEAR` rewrite (a date range) and a slow-cause "function on a filtered column". |
| 5 | The same intent as 4, written as a range | What the rewrite of 4 looks like | Still a scan until `joining_date` is indexed; then it benefits. This is the query the rewrite in 4 should produce. |
| 6 | `SELECT * FROM orders WHERE status = 'PENDING'` | `SELECT *` over a large table | `REWRITE_SELECT_STAR`; a full scan; a status column that matches a large share of rows, so QueryLens may decline to recommend an index. |
| 7 | `customers JOIN orders` on `orders.customer_id` | A join with no index on the join column | A full scan on `orders`, an `ADVICE_JOIN_NEEDS_INDEX` warning, an index recommendation on `orders.customer_id`. |
| 8 | `orders JOIN products` with a date range | A join where one side is a primary-key lookup | A primary-key lookup on `products`; a scan of `orders` for the date range. |
| 9 | `ORDER BY salary DESC LIMIT 100` | A sort with no supporting index | A filesort in the plan; a possible index on `salary`. |
| 10 | `GROUP BY department_id` with `COUNT` and `AVG` | Grouping with aggregates | A temporary table or a scan; QueryLens may or may not recommend an index depending on the plan. |
| 11 | Aggregate over `order_date >= …`, `GROUP BY customer_id` | A filter, grouping and sorting together | A scan on `orders`, a temporary table and a filesort. |
| 12 | `customers WHERE customer_id IN (SELECT …)` | A subquery in `WHERE` | MySQL usually turns it into a semi-join; read the plan to see what it did. No rewrite rule applies to this one. |
| 13 | A correlated subquery on `employees` | A subquery that runs per outer row | `REWRITE_CORRELATED_SUBQUERY`; a slow-cause "a subquery runs once for every outer row". |
| 14 | `students WHERE email LIKE '%college.test'` | A leading-wildcard `LIKE` | `ADVICE_LEADING_WILDCARD`: a B-tree index cannot help, and QueryLens says so instead of recommending one. |
| 15 | `students WHERE department_id = 5 AND enrollment_year = 2021 ORDER BY gpa DESC` | A multi-condition filter with a sort | A composite index recommendation covering the filters and the sort column. |

## A worked path: from a slow query to a measured index

This follows query 1 through the whole product. Replace the numbers with what you see; none of them are promised here.

1. **Connect** as `querylens_dev` to `querylens_demo` (**Database Connection**).
2. In the **SQL Query Editor**, load example 1 and press **Execute**. Note the wall-clock time and the number of rows returned.
3. In **Query Analysis**, press **Explain plan**. Look for "Full table scan: employees" and "No index used". Then press **Run EXPLAIN
   ANALYZE** (confirm if asked) to see the measured time and rows read.
4. In **Recommendations**, press **Analyze query**. Open the index recommendation for `employees(department_id)`: read the reason,
   the expected benefit (marked as an estimate) and the drawbacks (extra write cost and disk space). Press **Approve**. The
   dialog tells you nothing is changed in your database.
5. In **Index Simulator**, choose that index. Read the preview: the exact `CREATE INDEX … ALGORITHM=INPLACE LOCK=NONE` statement,
   the table size, the existing indexes and any blocker. Press **Create index and measure**, read the dialog, and confirm. This
   creates a **real index** in `querylens_demo`.
6. Read the result. The verdict is **Faster**, **Slower**, **No clear difference** or **Insufficient data**, measured on your
   machine. Check the plan before and after: the sentence at the top says whether the full table scan was really replaced and
   whether MySQL used the new index. Check the **same results** badge. The caveats remind you that write cost and disk space
   were not measured.
7. Look at the **Dashboard** and **Query History** to see the same result recorded, labelled "Index … on …".
8. When you are done, press **Drop index** and confirm. The index is removed and the recommendation returns to Approved. The
   measurement stays in the history.

A rewrite follows the same shape without step 5: query 4 → **Recommendations** → **Check equivalence** → **Approve** →
**Performance Comparison** → **Run benchmark**. The benchmark alternates original and rewrite runs, and its verdict can be
**Slower**; if it is, that is the answer.

## Trying your own queries

Any single `SELECT` works. Try one, then try something QueryLens must refuse (`DELETE FROM employees`, two statements separated
by `;`, `SELECT SLEEP(5)`). It will explain why and send nothing to MySQL.
