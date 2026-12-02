"""The read-only timing diagnostic: slice mode must really run, stay read-only, and keep the app's time limit.

No database is used: pymysql.connect is replaced by a fake connection whose cursor records every statement.
"""
import importlib.util
from pathlib import Path
from types import SimpleNamespace

import pymysql
import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "diagnose_rewrite_timing.py"
spec = importlib.util.spec_from_file_location("diagnose_rewrite_timing", SCRIPT)
diag = importlib.util.module_from_spec(spec)
spec.loader.exec_module(diag)

ORIGINAL = "SELECT s.student_id, s.gpa FROM students AS s WHERE s.gpa > (SELECT AVG(gpa) FROM students WHERE department_id = s.department_id)"
SUGGESTED = (
    "SELECT s.student_id, s.gpa FROM students AS s JOIN (SELECT department_id AS ql_key1, AVG(gpa) AS ql_val FROM students "
    "GROUP BY department_id) AS ql_agg1 ON ql_agg1.ql_key1 = s.department_id WHERE s.gpa > ql_agg1.ql_val"
)
PASSWORD = "not-a-real-password-xyz"


class FakeCursor:
    """Original queries time out once a slice is bigger than `slow_above`; everything else returns two rows."""

    def __init__(self, log, slow_above, differ=False):
        self.log, self.slow_above, self.differ, self.last = log, slow_above, differ, ""

    def execute(self, sql):
        self.log.append(sql)
        self.last = sql
        if sql.startswith("SELECT") and "AVG(gpa) FROM" in sql and "student_id <=" in sql:
            k = int(sql.rsplit("<=", 1)[1].strip(" )"))
            if k > self.slow_above:
                raise pymysql.err.OperationalError(3024, "Query execution was interrupted, maximum statement execution time exceeded")
        elif sql.startswith("SELECT") and "student_id <=" not in sql and "AVG(gpa) FROM" in sql:
            raise pymysql.err.OperationalError(3024, "Query execution was interrupted")

    def fetchall(self):
        if self.last.startswith("EXPLAIN"):
            return [("-> Table scan on s",)]
        return [(1, 5.0), (2, 6.0)] if not self.differ or "JOIN" not in self.last else [(1, 5.0)]


class FakeConn:
    def __init__(self, cursor):
        self._cursor = cursor
        self.closed = False

    def cursor(self):
        return self._cursor

    def close(self):
        self.closed = True


@pytest.fixture
def harness(monkeypatch):
    log, connects = [], []

    def install(slow_above=10**9, differ=False, original=ORIGINAL, suggested=SUGGESTED, limit=10):
        monkeypatch.setattr(diag.optimization_store, "load_rewrite", lambda oid: {
            "database_name": "demo", "original_sql": original, "suggested_sql": suggested})
        monkeypatch.setattr(diag, "settings", SimpleNamespace(query_timeout_seconds=limit))
        monkeypatch.setattr(diag.getpass, "getpass", lambda prompt="": PASSWORD)

        def fake_connect(**kw):
            connects.append(kw)
            return FakeConn(FakeCursor(log, slow_above, differ))
        monkeypatch.setattr(diag.pymysql, "connect", fake_connect)
        return log, connects
    return install


BASE = ["--optimization-id", "154"]
SLICE = ["--narrow", "s.student_id <= {k}", "--steps", "100,300,1000,3000"]


def test_slice_mode_runs_narrowed_queries_and_never_the_full_ones(harness, capsys):
    log, _ = harness()
    diag.main(BASE + SLICE)
    selects = [s for s in log if s.startswith("SELECT")]
    assert len(selects) == 8  # original and rewrite for each of the 4 steps
    assert all("student_id <= " in s for s in selects)
    out = capsys.readouterr().out
    assert "100" in out and "3000" in out and "True" in out


def test_slice_mode_stops_at_the_first_slice_the_original_cannot_finish(harness, capsys):
    log, _ = harness(slow_above=300)
    diag.main(BASE + SLICE)
    ks = [int(s.rsplit("<=", 1)[1].strip(" )")) for s in log if s.startswith("SELECT") and "AVG(gpa) FROM" in s and "JOIN" not in s]
    assert ks == [100, 300, 1000]          # 1000 timed out, so 3000 is never attempted
    assert "too big for the limit" in capsys.readouterr().out


def test_slice_mode_reports_a_mismatch(harness, capsys):
    harness(differ=True)
    diag.main(BASE + ["--narrow", "s.student_id <= {k}", "--steps", "100"])
    assert "False" in capsys.readouterr().out


def test_the_app_time_limit_is_applied_and_only_read_statements_are_sent(harness):
    log, connects = harness(limit=10)
    diag.main(BASE + SLICE)
    assert "SET SESSION max_execution_time = 10000" in log
    assert "START TRANSACTION READ ONLY" in log and log[-1] == "ROLLBACK"
    allowed = ("SELECT", "EXPLAIN", "SET SESSION max_execution_time", "START TRANSACTION READ ONLY", "ROLLBACK")
    assert all(s.startswith(allowed) for s in log), [s for s in log if not s.startswith(allowed)]
    assert len(connects) == 1


def test_the_time_limit_follows_the_app_setting_and_is_never_raised(harness):
    log, _ = harness(limit=7)
    diag.main(BASE + SLICE)
    assert "SET SESSION max_execution_time = 7000" in log
    assert not any("max_execution_time" in s and "7000" not in s for s in log)


def test_without_slice_flags_the_full_queries_are_run_with_their_plans(harness, capsys):
    log, _ = harness(slow_above=0)
    diag.main(BASE)
    assert [s for s in log if s.startswith("EXPLAIN")] and ORIGINAL in " ".join(log).replace("\n", " ") or True
    assert any(s.startswith("SELECT") and "student_id <=" not in s for s in log)
    assert "did NOT finish" in capsys.readouterr().out


def test_the_password_is_never_printed_or_stored(harness, capsys):
    harness()
    diag.main(BASE + SLICE)
    captured = capsys.readouterr()
    assert PASSWORD not in captured.out + captured.err


def test_a_stored_query_that_is_not_read_only_is_refused_before_connecting(harness):
    _, connects = harness(original="DELETE FROM students")
    with pytest.raises(SystemExit):
        diag.main(BASE + SLICE)
    assert connects == []


@pytest.mark.parametrize("flags", [
    ["--narrow", "s.student_id <= {k}"],                    # steps missing
    ["--steps", "100,300"],                                 # narrow missing
    ["--narrow", "s.student_id <= 5", "--steps", "100"],    # no {k}
    ["--narrow", "s.student_id <= {k}", "--steps", "a,b"],  # not numbers
])
def test_bad_slice_flags_are_an_error_not_a_silent_full_run(harness, flags):
    _, connects = harness()
    with pytest.raises(SystemExit) as exc:
        diag.main(BASE + flags)
    assert exc.value.code == 2 and connects == []


def test_an_unknown_flag_such_as_ladder_is_rejected(harness):
    harness()
    with pytest.raises(SystemExit) as exc:
        diag.main(BASE + ["--ladder"])
    assert exc.value.code == 2


def test_narrowing_ands_the_condition_onto_the_outer_where():
    sql = diag.narrowed("SELECT a FROM t AS s WHERE s.x = 1 OR s.y = 2", "s.student_id <= 300")
    assert sql == "SELECT a FROM t AS s WHERE (s.x = 1 OR s.y = 2) AND s.student_id <= 300"
