"""Recommendation rules on synthetic metadata and statistics (pure logic, no database).

These fixtures stand in for what MySQL would report; the real-MySQL behaviour is covered in
test_recommendations.py.
"""
import pytest

from app.optimizers.index_candidates import JoinUse, Need
from app.optimizers.index_recommender import (
    ColumnMeta, IndexMeta, PlanContext, TableMeta, build_create_sql, create_sql_is_valid, estimate_index_bytes,
    make_index_name, recommend_for_need,
)
from app.optimizers.index_stats import TableStats
from app.schemas.plan import TableAccess
from app.schemas.recommendation import IndexColumn


def meta(table="employees", rows=200_000, indexes=None, columns=None):
    cols = columns or ["employee_id", "first_name", "email", "department_id", "salary", "joining_date", "status"]
    types = {"employee_id": "int", "first_name": "varchar(40)", "email": "varchar(80)", "salary": "decimal(10,2)",
             "joining_date": "date"}
    return TableMeta(
        table, [ColumnMeta(c, types.get(c, "int")) for c in cols],
        indexes if indexes is not None else [IndexMeta("PRIMARY", ["employee_id"], True, rows)], rows,
    )


def stats(rows=200_000, distinct=None, matched=None, measured=True):
    if not measured:
        return TableStats()
    return TableStats(rows=rows, distinct=distinct or {}, matched_rows=matched, source="measured with a read-only COUNT scan")


def need(**kw):
    base = dict(table="employees", alias="employees", scope=0)
    base.update(kw)
    return Need(**base)


def ta(table="employees", access="ALL", key=None, loops=1, join_buffer=None, rows=200_000, possible=None):
    return TableAccess(
        position=1, table=table, access_type=access, possible_keys=possible or [], key=key, used_key_parts=[], key_length=None,
        ref=[], est_rows_examined_per_scan=rows, est_rows_produced=rows, est_filtered_pct=100.0, est_loops=loops,
        read_cost=None, prefix_cost=None, attached_condition=None, covering_index=False, index_condition_pushdown=False,
        join_buffer=join_buffer, derived=False, in_dependent_subquery=False,
    )


def run(n, m=None, s=None, plan=None, composite=lambda cols: None):
    return recommend_for_need(n, m or meta(), s or stats(), plan, composite)


# ---- the basic recommendation -----------------------------------------------------------------

def test_selective_equality_filter_is_recommended_with_evidence():
    out = run(need(eq=["department_id"], local_predicates=["employees.department_id = 10"]),
              s=stats(distinct={"department_id": 20}, matched=9_900))
    r = out.recommendation
    assert r.create_sql == "CREATE INDEX `idx_employees_department_id` ON `employees` (`department_id`)"
    assert r.drop_sql == "DROP INDEX `idx_employees_department_id` ON `employees`"
    assert r.kind == "single" and r.rule_code == "INDEX_FILTER" and r.status == "PROPOSED"
    assert r.benefit.rows_before == 200_000 and r.benefit.rows_after == 9_900
    assert r.benefit.level == "medium"  # 4.95% of the table
    assert r.evidence.matched_rows == 9_900 and r.evidence.matched_pct == pytest.approx(4.95)
    assert "department_id" in r.explanation and "9,900" in r.explanation
    assert any("write overhead" in d for d in r.drawbacks) and any("storage" in d for d in r.drawbacks)
    assert r.storage_bytes_estimate > 0


def test_very_selective_filter_is_high_benefit():
    out = run(need(eq=["email"], local_predicates=["employees.email = 'x'"]),
              s=stats(distinct={"email": 200_000}, matched=1))
    assert out.recommendation.benefit.level == "high"


# ---- existing indexes ------------------------------------------------------------------------

@pytest.mark.parametrize("existing", [
    IndexMeta("idx_dept", ["department_id"]),
    IndexMeta("idx_dept_sal", ["department_id", "salary"]),   # leading column matches
    IndexMeta("IDX_UPPER", ["DEPARTMENT_ID"]),                # name case differs
])
def test_never_recommends_an_index_that_already_exists_or_is_a_leading_prefix(existing):
    m = meta(indexes=[IndexMeta("PRIMARY", ["employee_id"], True), existing])
    out = run(need(eq=["department_id"], local_predicates=["x"]), m=m, s=stats(distinct={"department_id": 20}, matched=9_900))
    assert out.recommendation is None
    assert out.skipped.code == "ALREADY_INDEXED" and existing.name in out.skipped.reason


def test_primary_key_counts_as_an_existing_index():
    out = run(need(eq=["employee_id"], local_predicates=["x"]), s=stats(distinct={"employee_id": 200_000}, matched=1))
    assert out.skipped.code == "ALREADY_INDEXED" and "PRIMARY" in out.skipped.reason


def test_column_that_is_not_the_leading_index_column_still_needs_an_index():
    m = meta(indexes=[IndexMeta("PRIMARY", ["employee_id"], True), IndexMeta("idx_sal_dept", ["salary", "department_id"])])
    out = run(need(eq=["department_id"], local_predicates=["x"]), m=m, s=stats(distinct={"department_id": 20}, matched=9_900))
    assert out.recommendation is not None


def test_equality_columns_match_an_existing_index_in_any_order():
    m = meta(indexes=[IndexMeta("PRIMARY", ["employee_id"], True), IndexMeta("idx_ab", ["salary", "department_id"])])
    n = need(eq=["department_id", "salary"], local_predicates=["x"])
    out = run(n, m=m, s=stats(distinct={"department_id": 20, "salary": 90_000}, matched=2),
              composite=lambda cols: 150_000)
    assert out.skipped.code == "ALREADY_INDEXED"


def test_range_key_requires_matching_order_in_existing_index():
    m = meta(indexes=[IndexMeta("PRIMARY", ["employee_id"], True), IndexMeta("idx_ab", ["salary", "department_id"])])
    n = need(eq=["department_id"], range=["salary"], local_predicates=["x"])
    out = run(n, m=m, s=stats(distinct={"department_id": 20, "salary": 90_000}, matched=50), composite=lambda c: 100_000)
    assert out.recommendation is not None  # (department_id, salary) is a different index from (salary, department_id)


def test_existing_prefix_index_is_reported_as_superseded():
    m = meta(indexes=[IndexMeta("PRIMARY", ["employee_id"], True), IndexMeta("idx_dept", ["department_id"])])
    n = need(eq=["department_id"], range=["salary"], local_predicates=["x"])
    out = run(n, m=m, s=stats(distinct={"department_id": 20, "salary": 90_000}, matched=50), composite=lambda c: 100_000)
    assert out.recommendation.supersedes == ["idx_dept"]
    assert any("redundant" in d for d in out.recommendation.drawbacks)


def test_existing_index_ignored_by_optimizer_is_explained():
    m = meta(indexes=[IndexMeta("PRIMARY", ["employee_id"], True), IndexMeta("idx_dept", ["department_id"])])
    plan = PlanContext([ta(possible=["idx_dept"])])
    out = run(need(eq=["department_id"], local_predicates=["x"]), m=m, plan=plan,
              s=stats(distinct={"department_id": 20}, matched=9_900))
    assert "optimizer still chose a full scan" in out.skipped.reason


# ---- size and selectivity gates -------------------------------------------------------------

def test_small_table_is_skipped():
    out = run(need(eq=["department_id"], local_predicates=["x"]), m=meta(rows=20),
              s=stats(rows=20, distinct={"department_id": 5}, matched=4))
    assert out.skipped.code == "SMALL_TABLE"


def test_filter_matching_most_of_the_table_is_skipped():
    out = run(need(eq=["status"], local_predicates=["employees.status = 1"]),
              s=stats(distinct={"status": 4}, matched=50_000))  # 25%
    assert out.recommendation is None and out.skipped.code == "LOW_SELECTIVITY"
    assert "25.0%" in out.skipped.reason


def test_filter_just_under_the_limit_is_recommended_as_low_benefit():
    out = run(need(eq=["status"], local_predicates=["x"]), s=stats(distinct={"status": 5}, matched=38_000))  # 19%
    assert out.recommendation.benefit.level == "low"
    assert any("may sometimes prefer a scan" in d for d in out.recommendation.drawbacks)


def test_without_a_measurable_filter_selectivity_comes_from_distinct_counts():
    low = run(need(eq=["status"]), s=stats(distinct={"status": 3}))          # 1/3 of the table per value
    assert low.skipped.code == "LOW_SELECTIVITY"
    ok = run(need(eq=["department_id"]), s=stats(distinct={"department_id": 500}))  # 0.2% per value
    assert ok.recommendation.benefit.rows_after == 400 and ok.recommendation.benefit.level == "high"


def test_unmeasured_statistics_use_index_cardinality_and_warn():
    m = meta(indexes=[IndexMeta("PRIMARY", ["employee_id"], True), IndexMeta("idx_x", ["salary", "department_id"], False, 80_000)])
    out = run(need(eq=["salary"]), m=m, s=stats(measured=False))
    r = out.skipped or out.recommendation
    assert out.recommendation is None  # leading column of idx_x -> already indexed
    out = run(need(eq=["department_id"]), m=m, s=stats(measured=False))
    assert out.recommendation.benefit.level == "low"
    assert any("could not be measured" in d for d in out.recommendation.drawbacks)
    assert "not measured" in out.recommendation.evidence.source


# ---- composite design ------------------------------------------------------------------------

def test_equality_columns_come_before_the_range_column():
    n = need(eq=["department_id"], range=["salary"], local_predicates=["x"])
    out = run(n, s=stats(distinct={"department_id": 20, "salary": 90_000}, matched=300), composite=lambda c: 100_000)
    r = out.recommendation
    assert [c.name for c in r.columns] == ["department_id", "salary"]
    assert r.kind == "composite" and r.rule_code == "INDEX_COMPOSITE"
    assert [(x.column, x.role) for x in r.reasons] == [("department_id", "equality filter"), ("salary", "range filter")]
    assert "leftmost" in " ".join(r.drawbacks) and "range" in r.explanation


def test_equality_columns_are_ordered_most_selective_first():
    n = need(eq=["department_id", "email"], local_predicates=["x"])
    out = run(n, s=stats(distinct={"department_id": 20, "email": 200_000}, matched=1), composite=lambda c: 200_000)
    assert [c.name for c in out.recommendation.columns] == ["email", "department_id"]


def test_only_one_range_column_is_used_and_the_most_selective_wins():
    n = need(range=["department_id", "salary"], local_predicates=["x"])
    out = run(n, s=stats(distinct={"department_id": 20, "salary": 90_000}, matched=500))
    assert [c.name for c in out.recommendation.columns] == ["salary"]


def test_order_by_with_limit_is_appended_after_equality_columns():
    n = need(eq=["department_id"], order=[("salary", True)], has_limit=True, local_predicates=["x"])
    out = run(n, s=stats(distinct={"department_id": 500}, matched=400), composite=lambda c: 100_000)
    r = out.recommendation
    assert [c.name for c in r.columns] == ["department_id", "salary"]
    assert r.reasons[1].role == "order by" and r.columns[1].direction == "ASC"  # a uniform DESC can be read backwards


def test_mixed_order_directions_are_written_into_the_index():
    n = need(eq=["department_id"], order=[("salary", True), ("joining_date", False)], has_limit=True, local_predicates=["x"])
    out = run(n, s=stats(distinct={"department_id": 500}, matched=400), composite=lambda c: 100_000)
    assert [(c.name, c.direction) for c in out.recommendation.columns] == [
        ("department_id", "ASC"), ("salary", "DESC"), ("joining_date", "ASC")]
    assert "`salary` DESC" in out.recommendation.create_sql


def test_order_by_is_not_appended_without_limit_or_after_a_range():
    n = need(eq=["department_id"], order=[("salary", False)], has_limit=False, local_predicates=["x"])
    assert [c.name for c in run(n, s=stats(distinct={"department_id": 500}, matched=400)).recommendation.columns] == ["department_id"]
    n = need(eq=["department_id"], range=["joining_date"], order=[("salary", False)], has_limit=True, local_predicates=["x"])
    out = run(n, s=stats(distinct={"department_id": 500, "joining_date": 3650}, matched=40), composite=lambda c: 90_000)
    assert [c.name for c in out.recommendation.columns] == ["department_id", "joining_date"]


def test_order_by_alone_needs_a_limit():
    out = run(need(order=[("salary", False)], has_limit=False))
    assert out.skipped.code == "ORDER_WITHOUT_LIMIT"
    out = run(need(order=[("salary", False)], has_limit=True), s=stats(distinct={"salary": 90_000}))
    assert out.recommendation.rule_code == "INDEX_ORDER" and out.recommendation.benefit.level == "low"


def test_group_by_index_only_when_the_plan_shows_a_temporary_table_or_sort():
    n = need(group=["department_id"])
    bad = run(n, s=stats(distinct={"department_id": 20}), plan=PlanContext([ta()], uses_temporary_table=True))
    assert bad.recommendation.rule_code == "INDEX_GROUP" and bad.recommendation.benefit.level == "low"
    fine = run(n, s=stats(distinct={"department_id": 20}), plan=PlanContext([ta()]))
    assert fine.skipped.code == "GROUP_NO_PROBLEM"


def test_key_is_capped_at_four_columns():
    n = need(eq=["a", "b", "c", "d", "e"], local_predicates=["x"])
    m = meta(columns=["employee_id", "a", "b", "c", "d", "e"])
    out = run(n, m=m, s=stats(distinct={"a": 100, "b": 90, "c": 80, "d": 70, "e": 60}, matched=1), composite=lambda c: 200_000)
    assert len(out.recommendation.columns) == 4 and "limited to 4 columns" in out.recommendation.explanation


# ---- joins -------------------------------------------------------------------------------------

def join_need():
    return need(table="orders", alias="o", join=[JoinUse("customer_id", "c", "customers", "customer_id")])


def orders_meta():
    return meta(table="orders", rows=500_000, columns=["order_id", "customer_id", "status"],
                indexes=[IndexMeta("PRIMARY", ["order_id"], True, 500_000)])


def test_join_key_recommended_for_the_table_the_plan_scans_repeatedly():
    plan = PlanContext([ta("o", "ALL", loops=12, join_buffer="hash join", rows=500_000)])
    out = run(join_need(), m=orders_meta(), s=stats(500_000, {"customer_id": 50_000}), plan=plan)
    r = out.recommendation
    assert r.rule_code == "INDEX_JOIN" and r.reasons[0].role == "join key"
    assert r.benefit.rows_after == 10 and "per lookup" in r.benefit.summary
    assert "customers.customer_id" in r.explanation
    assert "join buffer" in r.plan_note


def test_join_key_not_recommended_when_the_plan_reads_the_table_once_as_the_first_table():
    plan = PlanContext([ta("o", "ALL", loops=1, rows=500_000)])
    out = run(join_need(), m=orders_meta(), s=stats(500_000, {"customer_id": 50_000}), plan=plan)
    assert out.skipped.code == "JOIN_NOT_REPEATED" and "would not be used by this plan" in out.skipped.reason


def test_join_key_recommended_without_a_plan():
    out = run(join_need(), m=orders_meta(), s=stats(500_000, {"customer_id": 50_000}), plan=None)
    assert out.recommendation.rule_code == "INDEX_JOIN"


def test_low_cardinality_join_key_is_skipped():
    plan = PlanContext([ta("o", "ALL", loops=12, join_buffer="hash join", rows=500_000)])
    out = run(join_need(), m=orders_meta(), s=stats(500_000, {"customer_id": 3}), plan=plan)
    assert out.skipped.code == "LOW_SELECTIVITY"


def test_correlated_lookup_key_uses_per_lookup_selectivity():
    n = need(eq=["department_id"], correlated=["department_id"])
    out = run(n, s=stats(distinct={"department_id": 20}, matched=None))
    assert out.recommendation.benefit.rows_after == 10_000 and "per lookup" in out.recommendation.benefit.summary
    assert out.recommendation.evidence.matched_rows is None


# ---- blocked conditions and unusable candidates --------------------------------------------

def test_function_on_column_gives_no_index_and_says_why():
    out = run(need(blocked=["`YEAR(joining_date) = 2022` puts YEAR() around column `joining_date`, which prevents index use."]))
    assert out.recommendation is None and out.skipped.code == "NON_SARGABLE" and "YEAR()" in out.skipped.reason


def test_blocked_conditions_are_mentioned_when_another_column_is_indexable():
    n = need(eq=["department_id"], local_predicates=["x"], blocked=["`YEAR(joining_date) = 2022` ... prevents index use."])
    out = run(n, s=stats(distinct={"department_id": 500}, matched=400))
    assert "prevents index use" in out.recommendation.explanation


def test_nothing_to_index():
    assert run(need()).skipped.code == "NOTHING_TO_INDEX"


# ---- generated SQL ---------------------------------------------------------------------------

def test_index_names_avoid_collisions_and_respect_the_length_limit():
    assert make_index_name("employees", ["department_id"], set()) == "idx_employees_department_id"
    assert make_index_name("employees", ["department_id"], {"idx_employees_department_id"}) == "idx_employees_department_id_2"
    long = make_index_name("a" * 40, ["b" * 30, "c" * 30], set())
    assert len(long) <= 64 and long.startswith("idx_")
    assert make_index_name("odd table", ["we-ird"], set()) == "idx_odd_table_we_ird"


def test_create_sql_is_validated_by_parsing_it():
    cols = [IndexColumn(name="department_id"), IndexColumn(name="salary", direction="DESC")]
    sql = build_create_sql("idx_x", "employees", cols)
    assert sql == "CREATE INDEX `idx_x` ON `employees` (`department_id`, `salary` DESC)"
    assert create_sql_is_valid(sql, "employees", cols)
    assert not create_sql_is_valid(sql, "orders", cols)
    assert not create_sql_is_valid("CREATE INDEX idx_x ON employees (", "employees", cols)
    assert not create_sql_is_valid("DROP INDEX idx_x ON employees", "employees", cols)
    assert not create_sql_is_valid("SELECT 1", "employees", cols)


def test_identifiers_with_backticks_are_escaped():
    sql = build_create_sql("idx`x", "t`b", [IndexColumn(name="c`d")])
    assert sql == "CREATE INDEX `idx``x` ON `t``b` (`c``d`)"


def test_storage_estimate_grows_with_rows_and_column_width():
    m = meta()
    small = estimate_index_bytes(m, ["department_id"], 1_000, {})
    big = estimate_index_bytes(m, ["department_id"], 100_000, {})
    wide = estimate_index_bytes(m, ["department_id", "email"], 100_000, {"email": 30.0})
    assert 0 < small < big < wide
