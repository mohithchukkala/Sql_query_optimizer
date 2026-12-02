import pytest

from app.analyzers.validator import validate_sql


def check(sql):
    return validate_sql(sql)[1]


@pytest.mark.parametrize("sql", [
    "SELECT * FROM employees",
    "SELECT * FROM employees;",
    "select a from t union all select b from u",
    "WITH c AS (SELECT 1 AS a) SELECT * FROM c",
    "SELECT * FROM employees WHERE email LIKE '%x%'",
    "-- a comment\nSELECT 1",
    "SELECT 'DROP TABLE x' AS text",
])
def test_safe_selects_are_executable(sql):
    assert check(sql).executable is True


@pytest.mark.parametrize("sql,kind", [
    ("DELETE FROM employees", "DELETE"),
    ("UPDATE employees SET salary = 0", "UPDATE"),
    ("INSERT INTO departments VALUES (99, 'x', 'y')", "INSERT"),
    ("DROP TABLE employees", "DROP"),
    ("TRUNCATE TABLE orders", "TRUNCATE"),
    ("CREATE TABLE t (a INT)", "CREATE"),
    ("ALTER TABLE employees ADD COLUMN x INT", "ALTER"),
    ("SHOW TABLES", "SHOW"),
    ("EXPLAIN SELECT 1", "EXPLAIN/DESCRIBE"),
])
def test_non_select_statements_are_rejected(sql, kind):
    v = check(sql)
    assert v.executable is False
    assert kind in v.problems[0]


def test_stacked_statements_are_rejected():
    v = check("SELECT 1; DROP TABLE employees")
    assert v.executable is False
    assert any("one statement" in p for p in v.problems)


def test_locking_clause_rejected():
    assert check("SELECT * FROM employees FOR UPDATE").executable is False
    assert check("SELECT * FROM employees LOCK IN SHARE MODE").executable is False


def test_select_into_outfile_rejected():
    assert check("SELECT * FROM employees INTO OUTFILE '/tmp/x'").executable is False


@pytest.mark.parametrize("fn", ["SLEEP(10)", "BENCHMARK(100000000, MD5('a'))", "LOAD_FILE('/etc/passwd')", "GET_LOCK('a', 10)"])
def test_dangerous_functions_rejected(fn):
    v = check(f"SELECT {fn}")
    assert v.executable is False
    assert "not allowed" in v.problems[0]


def test_dangerous_function_hidden_in_subquery_or_where_is_rejected():
    assert check("SELECT * FROM employees WHERE employee_id = (SELECT SLEEP(5))").executable is False
    assert check("SELECT * FROM employees WHERE SLEEP(1) = 0").executable is False


def test_executable_comment_rejected():
    assert check("SELECT /*!50000 SLEEP(5) */ 1").executable is False


def test_syntax_error_is_not_executable():
    v = check("SELECT * FROM")
    assert v.executable is False


def test_no_limit_gives_warning_but_stays_executable():
    v = check("SELECT * FROM employees")
    assert v.executable and any("LIMIT" in w for w in v.warnings)
    assert not check("SELECT * FROM employees LIMIT 5").warnings
