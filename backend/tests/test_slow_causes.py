"""Cause rules for slow queries. Pure: each rule fires on its evidence, and only then. Real parser output, no database."""
import pytest

from app.analyzers.sql_parser import extract, parse_sql
from app.optimizers.slow_causes import LARGE_ESTIMATE_ROWS, causes_for


def parsed_of(sql):
    return extract(parse_sql(sql).statements[0]).model_dump()


def codes(sql=None, *, full_scan=None, used_index=None, est_rows=None, ms=900.0, source="RUN", parsed=None):
    parsed = parsed if parsed is not None else (parsed_of(sql) if sql else None)
    return [c.code for c in causes_for(parsed, full_scan=full_scan, used_index=used_index, est_rows=est_rows, time_ms=ms, time_source=source)]


def test_a_query_with_nothing_to_report_has_no_causes():
    assert codes("SELECT id FROM t WHERE id = 5 LIMIT 1", full_scan=False, used_index=True, est_rows=1) == []


def test_without_a_saved_plan_no_plan_cause_is_invented():
    assert codes("SELECT id FROM t WHERE id = 5") == []
    assert codes(None) == []


def test_a_full_table_scan_is_reported_once_and_mentions_a_missing_index():
    got = causes_for(None, full_scan=True, used_index=False, est_rows=None, time_ms=900, time_source="RUN")
    assert [c.code for c in got] == ["FULL_TABLE_SCAN"]
    assert "no index is used at all" in got[0].evidence
    only_scan = causes_for(None, full_scan=True, used_index=True, est_rows=None, time_ms=900, time_source="RUN")
    assert "no index is used" not in only_scan[0].evidence


def test_no_index_is_reported_only_when_there_is_no_full_scan_to_blame():
    assert codes(full_scan=False, used_index=False) == ["NO_INDEX"]
    assert codes(full_scan=True, used_index=False) == ["FULL_TABLE_SCAN"]
    assert codes(full_scan=False, used_index=True) == []


@pytest.mark.parametrize("rows,expected", [(LARGE_ESTIMATE_ROWS - 1, []), (LARGE_ESTIMATE_ROWS, ["LARGE_ESTIMATE"]), (None, [])])
def test_a_large_row_estimate_is_labelled_as_an_estimate(rows, expected):
    assert codes(est_rows=rows) == expected
    if expected:
        assert "estimate" in causes_for(None, full_scan=None, used_index=None, est_rows=rows, time_ms=1, time_source="RUN")[0].evidence


def test_select_star():
    assert codes("SELECT * FROM t") == ["SELECT_STAR"]
    assert codes("SELECT a FROM t") == []


def test_a_function_on_a_filtered_column_names_the_condition():
    got = causes_for(parsed_of("SELECT a FROM t WHERE YEAR(d) = 2022"), full_scan=None, used_index=None, est_rows=None, time_ms=1, time_source="RUN")
    assert [c.code for c in got] == ["FUNCTION_ON_COLUMN"]
    assert "YEAR(d) = 2022" in got[0].evidence
    assert codes("SELECT a FROM t WHERE d >= '2022-01-01'") == []


def test_or_is_not_mistaken_for_a_function_but_a_real_function_inside_an_or_is_found():
    assert "FUNCTION_ON_COLUMN" not in codes("SELECT a FROM t WHERE a = 1 OR b = 2")
    assert "FUNCTION_ON_COLUMN" in codes("SELECT a FROM t WHERE YEAR(d) = 2022 OR b = 2")
    assert "FUNCTION_ON_COLUMN" in codes("SELECT a FROM t WHERE LOWER(name) = 'x'")
    assert "FUNCTION_ON_COLUMN" in codes("SELECT a FROM t WHERE CAST(a AS CHAR) = '5'")


def test_a_function_inside_a_subquery_is_not_a_function_on_the_outer_column():
    assert "FUNCTION_ON_COLUMN" not in codes("SELECT s.a FROM t s WHERE s.a > (SELECT AVG(a) FROM t WHERE g = s.g)")


def test_a_leading_wildcard_is_found_but_a_trailing_one_is_not():
    assert codes("SELECT a FROM t WHERE name LIKE '%son'") == ["LEADING_WILDCARD"]
    assert codes("SELECT a FROM t WHERE name LIKE 'son%'") == []
    assert codes("SELECT a FROM t WHERE name LIKE '%son%'") == ["LEADING_WILDCARD"]


def test_or_in_the_filter():
    assert codes("SELECT a FROM t WHERE a = 1 OR b = 2") == ["OR_CONDITIONS"]
    assert codes("SELECT a FROM t WHERE a = 1 AND b = 2") == []


def test_only_a_correlated_subquery_counts():
    assert codes("SELECT s.a FROM t s WHERE s.a > (SELECT AVG(a) FROM t WHERE g = s.g)") == ["CORRELATED_SUBQUERY"]
    assert codes("SELECT a FROM t WHERE a > (SELECT AVG(a) FROM t)") == []


def test_order_by_without_a_limit_but_not_with_one():
    assert codes("SELECT a FROM t ORDER BY a") == ["ORDER_WITHOUT_LIMIT"]
    assert codes("SELECT a FROM t ORDER BY a LIMIT 10") == []


def test_many_joins_starts_at_three_main_joins():
    two = "SELECT 1 FROM a JOIN b ON a.i = b.i JOIN c ON b.i = c.i"
    three = two + " JOIN d ON c.i = d.i"
    assert codes(two) == []
    assert codes(three) == ["MANY_JOINS"]


def test_a_timeout_says_the_real_time_is_unknown_and_comes_first():
    got = causes_for(parsed_of("SELECT * FROM t"), full_scan=True, used_index=False, est_rows=None, time_ms=10000, time_source="TIMEOUT")
    assert [c.code for c in got] == ["TIMED_OUT", "FULL_TABLE_SCAN", "SELECT_STAR"]
    assert "10,000 ms" in got[0].evidence and "unknown" in got[0].evidence
    assert "TIMED_OUT" not in codes("SELECT * FROM t", source="RUN")


def test_several_causes_keep_a_stable_order():
    sql = "SELECT * FROM t WHERE YEAR(d) = 2022 OR a = 1 ORDER BY a"
    assert codes(sql, full_scan=True, used_index=False, est_rows=LARGE_ESTIMATE_ROWS) == [
        "FULL_TABLE_SCAN", "LARGE_ESTIMATE", "SELECT_STAR", "FUNCTION_ON_COLUMN", "OR_CONDITIONS", "ORDER_WITHOUT_LIMIT"]


def test_every_cause_names_evidence_and_a_hint():
    sql = "SELECT * FROM t WHERE YEAR(d) = 2022 AND name LIKE '%x' OR a > (SELECT AVG(a) FROM t t2 WHERE t2.g = t.g) ORDER BY a"
    for c in causes_for(parsed_of(sql), full_scan=True, used_index=False, est_rows=10**6, time_ms=10000, time_source="TIMEOUT"):
        assert c.title and c.evidence and c.hint, c.code
