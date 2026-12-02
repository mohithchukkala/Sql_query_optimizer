"""Advisories: warnings with no automatic rewrite (pure logic)."""
import sqlglot

from app.optimizers.advisories import advise
from app.optimizers.index_recommender import ColumnMeta, TableMeta
from app.optimizers.rewrite_rules import Catalog
from app.schemas.plan import TableAccess


def table(name, cols):
    return TableMeta(name, [ColumnMeta(*c) for c in cols], [], 1000)


CATALOG = Catalog({
    "employees": table("employees", [("employee_id", "int", None), ("email", "varchar(80)", None), ("department_id", "int", None),
                                     ("joining_date", "date", None), ("badge", "varchar(10)", None)]),
    "departments": table("departments", [("department_id", "int", None), ("name", "varchar(40)", None)]),
})


def codes(sql, plan=None):
    return {a.rule_code for a in advise(sqlglot.parse_one(sql, read="mysql"), CATALOG, plan)}


def access(table="employees", access_type="ALL", loops=1, rows=50_000, join_buffer=None, cond=None):
    return TableAccess(
        position=1, table=table, access_type=access_type, possible_keys=[], key=None, used_key_parts=[], key_length=None, ref=[],
        est_rows_examined_per_scan=rows, est_rows_produced=rows, est_filtered_pct=10.0, est_loops=loops, read_cost=None,
        prefix_cost=None, attached_condition=cond, covering_index=False, index_condition_pushdown=False, join_buffer=join_buffer,
        derived=False, in_dependent_subquery=False,
    )


def test_leading_wildcard_like():
    assert "ADVICE_LEADING_WILDCARD" in codes("SELECT * FROM employees WHERE email LIKE '%@x.com'")
    assert "ADVICE_LEADING_WILDCARD" not in codes("SELECT * FROM employees WHERE email LIKE 'abc%'")


def test_not_in_subquery_but_not_not_in_list():
    assert "ADVICE_NOT_IN_SUBQUERY" in codes("SELECT * FROM employees WHERE department_id NOT IN (SELECT department_id FROM departments)")
    assert "ADVICE_NOT_IN_SUBQUERY" not in codes("SELECT * FROM employees WHERE department_id NOT IN (1, 2)")


def test_union_distinct_but_not_union_all():
    assert "ADVICE_UNION_DISTINCT" in codes("SELECT email FROM employees UNION SELECT name FROM departments")
    assert "ADVICE_UNION_DISTINCT" not in codes("SELECT email FROM employees UNION ALL SELECT name FROM departments")


def test_large_offset():
    assert "ADVICE_LARGE_OFFSET" in codes("SELECT employee_id FROM employees ORDER BY employee_id LIMIT 20 OFFSET 50000")
    assert "ADVICE_LARGE_OFFSET" not in codes("SELECT employee_id FROM employees ORDER BY employee_id LIMIT 20 OFFSET 40")


def test_cartesian_join_is_detected_in_both_syntaxes():
    assert "ADVICE_CARTESIAN_JOIN" in codes("SELECT * FROM employees e, departments d")
    assert "ADVICE_CARTESIAN_JOIN" in codes("SELECT * FROM employees e CROSS JOIN departments d")
    assert "ADVICE_CARTESIAN_JOIN" not in codes("SELECT * FROM employees e JOIN departments d ON d.department_id = e.department_id")
    assert "ADVICE_CARTESIAN_JOIN" not in codes("SELECT * FROM employees e, departments d WHERE d.department_id = e.department_id")
    assert "ADVICE_CARTESIAN_JOIN" not in codes("SELECT * FROM employees e JOIN departments d USING (department_id)")


def test_function_in_join_condition():
    assert "ADVICE_JOIN_EXPRESSION" in codes(
        "SELECT * FROM employees e JOIN departments d ON LOWER(d.name) = LOWER(e.email)")


def test_join_columns_of_different_types():
    assert "ADVICE_JOIN_TYPE_MISMATCH" in codes("SELECT * FROM employees e JOIN departments d ON d.department_id = e.badge")
    assert "ADVICE_JOIN_TYPE_MISMATCH" not in codes("SELECT * FROM employees e JOIN departments d ON d.department_id = e.department_id")


def test_plan_pointers_use_the_real_plan_and_a_size_threshold():
    sql = "SELECT * FROM employees WHERE department_id = 3"
    assert "ADVICE_SCAN_NEEDS_INDEX" in codes(sql, [access(cond="(department_id = 3)")])
    assert "ADVICE_SCAN_NEEDS_INDEX" not in codes(sql, [access(rows=100, cond="(department_id = 3)")])
    assert "ADVICE_SCAN_NEEDS_INDEX" not in codes(sql, [access(access_type="ref")])
    assert "ADVICE_JOIN_NEEDS_INDEX" in codes(sql, [access(join_buffer="hash join", loops=10)])
    assert "ADVICE_JOIN_NEEDS_INDEX" not in codes(sql, None)


def test_advice_has_text_and_a_severity_and_is_deduplicated():
    found = advise(sqlglot.parse_one("SELECT * FROM employees WHERE email LIKE '%a' OR email LIKE '%b'", read="mysql"), CATALOG, None)
    assert len([a for a in found if a.rule_code == "ADVICE_LEADING_WILDCARD"]) == 2  # two different patterns
    for a in found:
        assert a.severity in ("high", "medium", "low") and a.title and len(a.explanation) > 40


def test_clean_query_has_no_advice():
    assert codes("SELECT employee_id FROM employees WHERE department_id = 3") == set()
