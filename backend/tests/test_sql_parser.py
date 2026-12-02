from app.analyzers.sql_parser import extract, parse_sql


def parsed(sql):
    outcome = parse_sql(sql)
    assert not outcome.errors, outcome.errors
    return extract(outcome.statements[0])


def test_statement_type_and_tables_with_alias():
    p = parsed("SELECT c.name FROM customers c WHERE c.city = 'Chennai'")
    assert p.statement_type == "SELECT"
    assert [(t.name, t.alias) for t in p.tables] == [("customers", "c")]


def test_where_conditions_split_on_and():
    p = parsed("SELECT * FROM students WHERE department_id = 5 AND enrollment_year >= 2021 AND city LIKE 'C%'")
    assert [c.operator for c in p.where] == ["=", ">=", "LIKE"]
    assert p.where[0].columns == ["department_id"]
    assert p.where_has_or is False


def test_function_on_column_is_detected():
    p = parsed("SELECT * FROM employees WHERE YEAR(joining_date) = 2022 AND salary > 50000")
    assert p.where[0].functions_on_columns == ["YEAR"]
    assert p.where[1].functions_on_columns == []


def test_or_condition_flagged():
    p = parsed("SELECT * FROM employees WHERE department_id = 1 OR salary > 100000")
    assert p.where_has_or is True
    assert p.where[0].operator == "OR"


def test_not_in_operator():
    p = parsed("SELECT * FROM employees WHERE department_id NOT IN (1, 2)")
    assert p.where[0].operator == "NOT IN"


def test_join_extraction_with_equalities():
    p = parsed(
        "SELECT c.name, o.order_id FROM customers c "
        "LEFT JOIN orders o ON o.customer_id = c.customer_id JOIN products p ON p.product_id = o.product_id"
    )
    assert [(j.table, j.kind) for j in p.joins] == [("o", "LEFT JOIN"), ("p", "INNER JOIN")]
    assert p.joins[0].equalities[0].left == "o.customer_id"
    assert {t.name for t in p.tables} == {"customers", "orders", "products"}


def test_comma_join_is_reported_as_cross():
    p = parsed("SELECT * FROM a, b WHERE a.x = b.x")
    assert p.joins[0].kind.startswith("CROSS JOIN")


def test_order_group_having_limit_aggregates():
    p = parsed(
        "SELECT department_id, COUNT(*) AS n, AVG(salary) FROM employees "
        "GROUP BY department_id HAVING COUNT(*) > 10 ORDER BY n DESC, department_id LIMIT 5"
    )
    assert p.group_by == ["department_id"]
    assert [(o.expression, o.descending) for o in p.order_by] == [("n", True), ("department_id", False)]
    assert p.having is not None and "COUNT" in p.having
    assert p.limit == 5
    assert p.aggregates == ["AVG", "COUNT"]


def test_select_star_detection():
    assert parsed("SELECT * FROM employees").select_star is True
    assert parsed("SELECT e.* FROM employees e").select_star is True
    assert parsed("SELECT COUNT(*) FROM employees").select_star is False


def test_in_subquery_and_correlated_subquery():
    p = parsed("SELECT name FROM customers WHERE customer_id IN (SELECT customer_id FROM orders WHERE total_amount > 990)")
    assert [(s.location, s.correlated) for s in p.subqueries] == [("IN subquery", False)]

    p = parsed(
        "SELECT e.employee_id FROM employees e WHERE e.salary > "
        "(SELECT AVG(salary) FROM employees WHERE department_id = e.department_id)"
    )
    assert p.subqueries[0].correlated is True
    assert p.where[0].functions_on_columns == []  # AVG belongs to the subquery, not to the filtered column


def test_derived_table_and_cte():
    p = parsed("SELECT * FROM (SELECT department_id FROM employees) d")
    assert p.subqueries[0].location == "derived table (FROM/JOIN)"
    p = parsed("WITH big AS (SELECT * FROM orders WHERE total_amount > 900) SELECT * FROM big")
    assert p.ctes == ["big"]
    assert [t.name for t in p.tables] == ["orders"]


def test_union_is_a_select_with_set_operation():
    p = parsed("SELECT name FROM customers UNION SELECT name FROM products")
    assert p.statement_type == "SELECT"
    assert p.set_operation == "UNION"
    assert {t.name for t in p.tables} == {"customers", "products"}


def test_non_select_types():
    assert parsed("DELETE FROM employees").statement_type == "DELETE"
    assert parsed("DROP TABLE employees").statement_type == "DROP"
    assert parsed("UPDATE employees SET salary = 1").statement_type == "UPDATE"


def test_syntax_error_has_line_and_column():
    outcome = parse_sql("SELECT *\nFROM employees\nWHERE")
    assert outcome.errors
    assert outcome.errors[0].line == 3


def test_empty_input_is_an_error():
    assert parse_sql("   ").errors
