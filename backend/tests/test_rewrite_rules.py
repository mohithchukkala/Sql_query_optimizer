"""Rewrite rules on the syntax tree (pure logic). Equivalence on real data is tested in test_optimizations.py."""
import sqlglot

from app.optimizers.index_recommender import ColumnMeta, TableMeta
from app.optimizers.rewrite_rules import Catalog, RULES, generate_rewrites

CI = "utf8mb4_0900_ai_ci"


def table(name, cols):
    return TableMeta(name, [ColumnMeta(*c) for c in cols], [], 1000)


CATALOG = Catalog({
    "employees": table("employees", [
        ("employee_id", "int", None), ("name", "varchar(40)", CI), ("code", "varchar(10)", "utf8mb4_bin"),
        ("department_id", "int", None), ("salary", "decimal(10,2)", None), ("score", "double", None),
        ("joining_date", "date", None), ("created_at", "datetime", None),
    ]),
    "departments": table("departments", [("department_id", "int", None), ("dept_name", "varchar(40)", CI)]),
})


def run(sql, code=None):
    stmt = sqlglot.parse_one(sql, read="mysql")
    rewrites = generate_rewrites(stmt, CATALOG)
    if code is None:
        return rewrites
    return [r for r in rewrites if r.rule_codes == [code]]


def one(sql, code):
    found = run(sql, code)
    assert len(found) == 1, f"expected one {code} rewrite, got {len(found)}"
    return found[0].new_stmt.sql(dialect="mysql")


def none(sql, code):
    assert run(sql, code) == [], f"{code} should not apply to: {sql}"


# ---- YEAR / DATE ------------------------------------------------------------------------------

def test_year_equality_becomes_a_range():
    assert one("SELECT employee_id FROM employees WHERE YEAR(joining_date) = 2025", "REWRITE_YEAR") == (
        "SELECT employee_id FROM employees WHERE joining_date >= '2025-01-01' AND joining_date < '2026-01-01'")


def test_year_comparison_operators():
    base = "SELECT employee_id FROM employees WHERE YEAR(joining_date) {} 2025"
    assert one(base.format(">="), "REWRITE_YEAR").endswith("joining_date >= '2025-01-01'")
    assert one(base.format(">"), "REWRITE_YEAR").endswith("joining_date >= '2026-01-01'")
    assert one(base.format("<"), "REWRITE_YEAR").endswith("joining_date < '2025-01-01'")
    assert one(base.format("<="), "REWRITE_YEAR").endswith("joining_date < '2026-01-01'")
    assert one(base.format("<>"), "REWRITE_YEAR").endswith("(joining_date < '2025-01-01' OR joining_date >= '2026-01-01')")


def test_year_with_literal_on_the_left_is_flipped():
    assert one("SELECT 1 FROM employees WHERE 2025 < YEAR(joining_date)", "REWRITE_YEAR").endswith("joining_date >= '2026-01-01'")


def test_year_is_left_alone_when_it_is_not_safe():
    none("SELECT 1 FROM employees WHERE YEAR(name) = 2025", "REWRITE_YEAR")              # text column
    none("SELECT 1 FROM employees WHERE YEAR(joining_date) = department_id", "REWRITE_YEAR")  # not a literal
    none("SELECT 1 FROM employees WHERE YEAR(joining_date) = 99", "REWRITE_YEAR")        # not a real year
    none("SELECT 1 FROM employees WHERE YEAR(joining_date) = 2025 OR salary > 1", "REWRITE_YEAR")  # inside OR


def test_year_rewrite_keeps_the_other_conditions():
    sql = one("SELECT 1 FROM employees WHERE department_id = 3 AND YEAR(created_at) = 2024 AND salary > 5", "REWRITE_YEAR")
    assert sql == ("SELECT 1 FROM employees WHERE department_id = 3 AND created_at >= '2024-01-01' "
                   "AND created_at < '2025-01-01' AND salary > 5")


def test_date_function_becomes_a_range():
    assert one("SELECT 1 FROM employees WHERE DATE(created_at) = '2025-03-04'", "REWRITE_DATE").endswith(
        "created_at >= '2025-03-04' AND created_at < '2025-03-05'")
    assert one("SELECT 1 FROM employees WHERE DATE(created_at) = '2025-12-31'", "REWRITE_DATE").endswith(
        "created_at < '2026-01-01'")  # crosses the year boundary correctly


def test_date_function_not_rewritten_for_bad_input():
    none("SELECT 1 FROM employees WHERE DATE(created_at) = '2025-02-30'", "REWRITE_DATE")  # impossible date
    none("SELECT 1 FROM employees WHERE DATE(created_at) = 'yesterday'", "REWRITE_DATE")
    none("SELECT 1 FROM employees WHERE DATE(name) = '2025-01-01'", "REWRITE_DATE")


# ---- arithmetic and case -----------------------------------------------------------------------

def test_arithmetic_is_moved_across_the_comparison():
    assert one("SELECT 1 FROM employees WHERE salary + 1000 > 50000", "REWRITE_ARITHMETIC").endswith("salary > 49000")
    assert one("SELECT 1 FROM employees WHERE salary - 5 = 10", "REWRITE_ARITHMETIC").endswith("salary = 15")
    assert one("SELECT 1 FROM employees WHERE salary + 0.5 > 10", "REWRITE_ARITHMETIC").endswith("salary > 9.5")
    assert one("SELECT 1 FROM employees WHERE 100 + department_id <= 150", "REWRITE_ARITHMETIC").endswith("department_id <= 50")


def test_arithmetic_not_rewritten_for_floats_or_text():
    none("SELECT 1 FROM employees WHERE score + 1 > 5", "REWRITE_ARITHMETIC")  # DOUBLE: rounding makes it inexact
    none("SELECT 1 FROM employees WHERE name + 1 > 5", "REWRITE_ARITHMETIC")
    none("SELECT 1 FROM employees WHERE salary + department_id > 5", "REWRITE_ARITHMETIC")


def test_lower_and_upper_dropped_only_for_case_insensitive_columns():
    assert one("SELECT 1 FROM employees WHERE LOWER(name) = 'abc'", "REWRITE_CASE").endswith("name = 'abc'")
    assert one("SELECT 1 FROM employees WHERE UPPER(name) = 'ABC'", "REWRITE_CASE").endswith("name = 'ABC'")
    none("SELECT 1 FROM employees WHERE LOWER(code) = 'abc'", "REWRITE_CASE")      # binary collation: case matters
    none("SELECT 1 FROM employees WHERE LOWER(name) = 'ABC'", "REWRITE_CASE")      # could never match
    none("SELECT 1 FROM employees WHERE LOWER(name) = department_id", "REWRITE_CASE")


# ---- OR -> IN ----------------------------------------------------------------------------------

def test_or_chain_on_one_column_becomes_in():
    assert one("SELECT 1 FROM employees WHERE department_id = 1 OR department_id = 2 OR department_id = 3", "REWRITE_OR_TO_IN") == (
        "SELECT 1 FROM employees WHERE department_id IN (1, 2, 3)")


def test_or_to_in_inside_and_and_with_duplicates():
    sql = one("SELECT 1 FROM employees WHERE (department_id = 1 OR department_id = 1 OR 2 = department_id) AND salary > 5", "REWRITE_OR_TO_IN")
    assert sql == "SELECT 1 FROM employees WHERE department_id IN (1, 2) AND salary > 5"


def test_or_to_in_not_applied_when_it_would_change_meaning():
    none("SELECT 1 FROM employees WHERE department_id = 1 OR salary = 2", "REWRITE_OR_TO_IN")           # two columns
    none("SELECT 1 FROM employees WHERE department_id = 1 OR department_id > 2", "REWRITE_OR_TO_IN")     # not equality
    none("SELECT 1 FROM employees WHERE name = 'a' OR name = 1", "REWRITE_OR_TO_IN")                      # mixed literal kinds
    none("SELECT 1 FROM employees WHERE department_id = 1", "REWRITE_OR_TO_IN")


# ---- HAVING -> WHERE ---------------------------------------------------------------------------

def test_group_column_condition_moves_from_having_to_where():
    sql = one("SELECT department_id, COUNT(*) AS n FROM employees GROUP BY department_id HAVING department_id = 5 AND COUNT(*) > 2",
              "REWRITE_HAVING_TO_WHERE")
    assert sql == "SELECT department_id, COUNT(*) AS n FROM employees WHERE department_id = 5 GROUP BY department_id HAVING COUNT(*) > 2"


def test_having_removed_entirely_when_everything_moves():
    sql = one("SELECT department_id FROM employees GROUP BY department_id HAVING department_id > 3", "REWRITE_HAVING_TO_WHERE")
    assert "HAVING" not in sql and "WHERE department_id > 3" in sql


def test_existing_where_is_combined_with_the_moved_condition():
    sql = one("SELECT department_id FROM employees WHERE salary > 1 GROUP BY department_id HAVING department_id > 3", "REWRITE_HAVING_TO_WHERE")
    assert "WHERE salary > 1 AND department_id > 3" in sql


def test_having_with_aggregates_aliases_or_rollup_is_untouched():
    none("SELECT department_id, COUNT(*) AS n FROM employees GROUP BY department_id HAVING COUNT(*) > 2", "REWRITE_HAVING_TO_WHERE")
    none("SELECT department_id, COUNT(*) AS n FROM employees GROUP BY department_id HAVING n > 2", "REWRITE_HAVING_TO_WHERE")
    none("SELECT department_id FROM employees GROUP BY department_id WITH ROLLUP HAVING department_id = 1", "REWRITE_HAVING_TO_WHERE")
    none("SELECT department_id FROM employees GROUP BY department_id HAVING salary > 1", "REWRITE_HAVING_TO_WHERE")


# ---- correlated aggregate subquery --------------------------------------------------------------

def test_correlated_aggregate_becomes_a_join_to_grouped_results():
    sql = one(
        "SELECT e.employee_id, e.salary FROM employees e WHERE e.salary > "
        "(SELECT AVG(salary) FROM employees WHERE department_id = e.department_id)", "REWRITE_CORRELATED_SUBQUERY")
    assert sql == (
        "SELECT e.employee_id, e.salary FROM employees AS e JOIN (SELECT department_id AS ql_key1, AVG(salary) AS ql_val "
        "FROM employees GROUP BY department_id) AS ql_agg1 ON ql_agg1.ql_key1 = e.department_id WHERE e.salary > ql_agg1.ql_val"
    )


def test_correlated_rewrite_keeps_local_predicates_and_star_columns():
    sql = one(
        "SELECT * FROM employees e WHERE e.salary >= "
        "(SELECT MAX(x.salary) FROM employees x WHERE x.department_id = e.department_id AND x.salary > 0)", "REWRITE_CORRELATED_SUBQUERY")
    assert "SELECT e.*" in sql and "WHERE x.salary > 0 GROUP BY x.department_id" in sql
    assert "e.salary >= ql_agg1.ql_val" in sql


def test_correlated_rewrite_not_used_when_semantics_would_differ():
    outer = "SELECT e.employee_id FROM employees e WHERE e.salary > ({})"
    none(outer.format("SELECT COUNT(*) FROM employees WHERE department_id = e.department_id"), "REWRITE_CORRELATED_SUBQUERY")  # COUNT of nothing is 0, not NULL
    none(outer.format("SELECT AVG(salary) FROM employees WHERE department_id > e.department_id"), "REWRITE_CORRELATED_SUBQUERY")  # not equality
    none(outer.format("SELECT AVG(salary) FROM employees"), "REWRITE_CORRELATED_SUBQUERY")  # not correlated
    none(outer.format("SELECT AVG(salary) FROM employees WHERE department_id = e.department_id LIMIT 1"), "REWRITE_CORRELATED_SUBQUERY")
    none("SELECT e.employee_id FROM employees e WHERE e.salary > 1 OR e.salary > (SELECT AVG(salary) FROM employees WHERE department_id = e.department_id)",
         "REWRITE_CORRELATED_SUBQUERY")  # inside OR


def test_distinct_inside_the_aggregate_is_preserved():
    sql = one("SELECT e.employee_id FROM employees e WHERE e.salary > "
              "(SELECT AVG(DISTINCT salary) FROM employees WHERE department_id = e.department_id)", "REWRITE_CORRELATED_SUBQUERY")
    assert "AVG(DISTINCT salary) AS ql_val" in sql


# ---- SELECT * ------------------------------------------------------------------------------------

def test_select_star_single_table_lists_columns_unqualified():
    sql = one("SELECT * FROM departments", "REWRITE_SELECT_STAR")
    assert sql == "SELECT department_id, dept_name FROM departments"


def test_select_star_over_a_join_qualifies_columns():
    sql = one("SELECT * FROM departments d JOIN employees e ON e.department_id = d.department_id", "REWRITE_SELECT_STAR")
    assert sql.startswith("SELECT d.department_id, d.dept_name, e.employee_id, e.name")


def test_table_star_expands_only_that_table():
    sql = one("SELECT d.* FROM departments d JOIN employees e ON e.department_id = d.department_id", "REWRITE_SELECT_STAR")
    assert sql.startswith("SELECT d.department_id, d.dept_name FROM")


def test_select_star_not_expanded_when_columns_are_unknown():
    none("SELECT * FROM (SELECT department_id FROM employees) t", "REWRITE_SELECT_STAR")
    none("SELECT COUNT(*) FROM employees", "REWRITE_SELECT_STAR")
    none("SELECT * FROM no_such_table", "REWRITE_SELECT_STAR")


# ---- combining and stability ---------------------------------------------------------------------

def test_every_site_gets_its_own_suggestion_and_a_combined_one():
    sql = "SELECT * FROM employees WHERE YEAR(joining_date) = 2025 AND LOWER(name) = 'abc'"
    rewrites = run(sql)
    codes = [r.rule_codes for r in rewrites]
    assert ["REWRITE_SELECT_STAR"] in codes and ["REWRITE_YEAR"] in codes and ["REWRITE_CASE"] in codes
    combined = rewrites[-1]
    assert len(combined.rule_codes) == 3
    text = combined.new_stmt.sql(dialect="mysql")
    assert "YEAR(" not in text and "LOWER(" not in text and "*" not in text and "joining_date >= '2025-01-01'" in text


def test_no_rewrite_for_an_already_good_query():
    assert run("SELECT employee_id FROM employees WHERE department_id = 3") == []


def test_rewritten_queries_have_nothing_left_to_rewrite():
    sqls = [
        "SELECT * FROM employees WHERE YEAR(joining_date) = 2025 AND LOWER(name) = 'abc' AND salary + 1 > 10",
        "SELECT department_id FROM employees GROUP BY department_id HAVING department_id = 2",
        "SELECT e.employee_id FROM employees e WHERE e.salary > (SELECT AVG(salary) FROM employees WHERE department_id = e.department_id)",
        "SELECT 1 FROM employees WHERE department_id = 1 OR department_id = 2",
    ]
    for sql in sqls:
        combined = run(sql)[-1].new_stmt
        again = generate_rewrites(sqlglot.parse_one(combined.sql(dialect="mysql"), read="mysql"), CATALOG)
        assert again == [], f"not stable: {combined.sql(dialect='mysql')}"


def test_every_generated_rewrite_parses_back_as_a_single_select():
    for sql in [
        "SELECT * FROM employees e WHERE YEAR(e.joining_date) = 2025 OR e.salary > 1",
        "SELECT e.employee_id FROM employees e WHERE e.salary > (SELECT AVG(salary) FROM employees WHERE department_id = e.department_id)",
    ]:
        for rw in run(sql):
            parsed = sqlglot.parse(rw.new_stmt.sql(dialect="mysql", pretty=True), read="mysql")
            assert len(parsed) == 1 and parsed[0].key == "select"


def test_rules_registry_has_unique_codes():
    codes = [c for c, _ in RULES]
    assert len(codes) == len(set(codes)) and all(c.startswith("REWRITE_") for c in codes)
