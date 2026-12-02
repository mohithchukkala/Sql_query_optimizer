"""Estimated rows examined must count repeated subquery runs and must not over-count hash-joined tables.

Pure tests on EXPLAIN FORMAT=JSON documents; no database. They guard a real regression: a correlated subquery
(re-run for every outer row) was counted as one scan, and a hash-joined table was counted once per row of the
derived table, so a rewrite that is far cheaper was reported as "estimated to examine more rows".
"""
from types import SimpleNamespace

from app.analyzers.plan_analyzer import parse_json_plan
from app.services.optimization_service import compare_plans, plan_digest

# Produced by MySQL 8.0 for: SELECT s.query_id FROM t s WHERE s.query_id > 0 AND s.est_cost >
#   (SELECT AVG(est_cost) FROM t WHERE database_name = s.database_name)       (11 outer rows)
CORRELATED = {"query_block": {"select_id": 1, "cost_info": {"query_cost": "2.47"}, "table": {
    "table_name": "s", "access_type": "range", "possible_keys": ["PRIMARY"], "key": "PRIMARY", "used_key_parts": ["query_id"],
    "rows_examined_per_scan": 11, "rows_produced_per_join": 11, "filtered": "100.00",
    "cost_info": {"read_cost": "1.37", "eval_cost": "1.10", "prefix_cost": "2.47", "data_read_per_join": "9K"},
    "attached_condition": "((`d`.`s`.`query_id` > 0) and (`d`.`s`.`est_cost` > (/* select#2 */ select avg(`d`.`t`.`est_cost`) from `d`.`t`)))",
    "attached_subqueries": [{"dependent": True, "cacheable": False, "query_block": {
        "select_id": 2, "cost_info": {"query_cost": "1.35"}, "table": {
            "table_name": "t", "access_type": "ALL", "rows_examined_per_scan": 11, "rows_produced_per_join": 1, "filtered": "10.00",
            "cost_info": {"read_cost": "0.25", "eval_cost": "0.11", "prefix_cost": "1.35", "data_read_per_join": "924"},
            "attached_condition": "(`d`.`t`.`database_name` = `d`.`s`.`database_name`)"}}}]}}}

STUDENTS = 20050
GROUPS = 200


def rewrite_plan(join_buffer):
    """ql_agg1 (materialized GROUP BY over students) joined to s, as in the student-GPA rewrite."""
    s = {"table_name": "s", "access_type": "ALL", "rows_examined_per_scan": STUDENTS, "rows_produced_per_join": 66, "filtered": "0.33",
         "cost_info": {"read_cost": "10.1", "eval_cost": "6.7", "prefix_cost": "2093", "data_read_per_join": "1K"}}
    if join_buffer:
        s["using_join_buffer"] = join_buffer
    agg = {"table_name": "ql_agg1", "access_type": "ref", "key": "<auto_key0>", "rows_examined_per_scan": GROUPS,
           "rows_produced_per_join": GROUPS, "filtered": "100.00", "using_index": True,
           "cost_info": {"read_cost": "0.35", "eval_cost": "20", "prefix_cost": "70", "data_read_per_join": "3K"},
           "materialized_from_subquery": {"using_temporary_table": True, "dependent": False, "cacheable": True, "query_block": {
               "select_id": 2, "grouping_operation": {"using_temporary_table": True, "using_filesort": False, "table": {
                   "table_name": "students", "access_type": "ALL", "rows_examined_per_scan": STUDENTS,
                   "rows_produced_per_join": STUDENTS, "filtered": "100.00",
                   "cost_info": {"read_cost": "225", "eval_cost": "2005", "prefix_cost": "2029", "data_read_per_join": "9M"}}}}}}
    return {"query_block": {"select_id": 1, "cost_info": {"query_cost": "2093"}, "nested_loop": [{"table": agg}, {"table": s}]}}


def test_a_correlated_subquery_is_counted_once_per_outer_row():
    parsed = parse_json_plan(CORRELATED)
    assert [t.table for t in parsed["tables"]] == ["s", "t"]
    assert parsed["tables"][1].in_dependent_subquery
    assert parsed["tables"][1].est_loops == 11
    assert parsed["rows_examined"] == 11 + 11 * 11
    assert parsed["subqueries"] == [{"dependent": True, "cacheable": False, "optimized_away": False}]


def test_a_cacheable_subquery_is_counted_once():
    plan = {"query_block": {**CORRELATED["query_block"], "table": {**CORRELATED["query_block"]["table"], "attached_subqueries": [
        {"dependent": False, "cacheable": True, "query_block": CORRELATED["query_block"]["table"]["attached_subqueries"][0]["query_block"]}]}}}
    parsed = parse_json_plan(plan)
    assert parsed["rows_examined"] == 11 + 11
    assert parsed["tables"][1].est_loops == 1 and not parsed["tables"][1].in_dependent_subquery


def test_a_hash_joined_table_is_read_once_not_once_per_outer_row():
    parsed = parse_json_plan(rewrite_plan("hash join"))
    s = [t for t in parsed["tables"] if t.table == "s"][0]
    assert s.est_loops == 1
    assert parsed["rows_examined"] == GROUPS + STUDENTS + STUDENTS


def test_a_table_without_a_join_buffer_is_still_multiplied_by_the_outer_rows():
    parsed = parse_json_plan(rewrite_plan(None))
    s = [t for t in parsed["tables"] if t.table == "s"][0]
    assert s.est_loops == GROUPS
    assert parsed["rows_examined"] == GROUPS + STUDENTS + STUDENTS * GROUPS


def test_block_nested_loop_buffer_also_reads_the_table_once():
    assert parse_json_plan(rewrite_plan("Block Nested Loop"))["rows_examined"] == GROUPS + STUDENTS + STUDENTS


def digest(plan):
    """Build the PlanDigest the app compares, from a JSON plan (plan_digest only reads these attributes)."""
    parsed = parse_json_plan(plan)
    fake = SimpleNamespace(
        estimated=SimpleNamespace(query_cost=parsed["query_cost"], rows_examined=parsed["rows_examined"]),
        summary=SimpleNamespace(full_table_scans=[], full_index_scans=[], indexes_used=[], uses_filesort=False, uses_temporary_table=True),
        tables=parsed["tables"],
    )
    return plan_digest(fake)


def test_the_correlated_original_is_no_longer_reported_as_cheaper_than_its_rewrite():
    """The student-GPA case: ~201 outer rows each re-scanning 20,050 students versus one grouped hash join."""
    original = digest({"query_block": {"select_id": 1, "cost_info": {"query_cost": "2029"}, "table": {
        **CORRELATED["query_block"]["table"], "rows_examined_per_scan": STUDENTS, "rows_produced_per_join": 201,
        "attached_subqueries": [{"dependent": True, "cacheable": False, "query_block": {"select_id": 2, "table": {
            "table_name": "students", "access_type": "ALL", "rows_examined_per_scan": STUDENTS, "rows_produced_per_join": 2005}}}]}}})
    rewrite = digest(rewrite_plan("hash join"))
    assert original.est_rows_examined == STUDENTS + 201 * STUDENTS
    assert rewrite.est_rows_examined == GROUPS + 2 * STUDENTS
    comparison = compare_plans(original, rewrite)
    assert comparison.verdict == "lower_estimate"
    assert "may not help" not in comparison.note
