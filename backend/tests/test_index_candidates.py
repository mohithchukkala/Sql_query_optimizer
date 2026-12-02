"""Candidate extraction from the SQL syntax tree. Pure logic: no database needed."""
import sqlglot

from app.optimizers.index_candidates import SchemaNames, analyze_scopes

NAMES = SchemaNames({
    "employees": ["employee_id", "first_name", "last_name", "email", "department_id", "job_title", "salary", "joining_date"],
    "departments": ["department_id", "name", "location"],
    "customers": ["customer_id", "name", "email", "city", "country", "created_at"],
    "orders": ["order_id", "customer_id", "product_id", "quantity", "order_date", "status", "total_amount"],
    "products": ["product_id", "name", "category", "price", "stock"],
})


def needs(sql):
    stmt = sqlglot.parse_one(sql, read="mysql")
    return {(n.alias, n.scope): n for n in analyze_scopes(stmt, NAMES)}


def only(sql):
    result = needs(sql)
    assert len(result) == 1, result
    return next(iter(result.values()))


def test_equality_filter_and_measurable_predicate():
    n = only("SELECT * FROM employees WHERE department_id = 10")
    assert n.table == "employees" and n.eq == ["department_id"] and n.range == []
    assert n.local_predicates == ["employees.department_id = 10"]


def test_alias_is_kept_in_predicate_sql():
    n = only("SELECT * FROM employees e WHERE e.department_id = 10 AND e.salary > 50000")
    assert n.alias == "e" and n.eq == ["department_id"] and n.range == ["salary"]
    assert n.local_predicates == ["e.department_id = 10", "e.salary > 50000"]


def test_range_between_and_prefix_like():
    n = only("SELECT * FROM orders WHERE order_date BETWEEN '2024-01-01' AND '2024-02-01' AND total_amount >= 5")
    assert n.range == ["order_date", "total_amount"]
    n = only("SELECT * FROM customers WHERE name LIKE 'Aar%'")
    assert n.range == ["name"] and n.blocked == []


def test_leading_wildcard_like_is_blocked_not_indexed():
    n = only("SELECT * FROM customers WHERE email LIKE '%shop.test'")
    assert n.range == [] and n.eq == []
    assert "starts with a wildcard" in n.blocked[0]


def test_in_list_and_is_null_are_equality_like():
    n = only("SELECT * FROM orders WHERE status IN ('PENDING','SHIPPED') AND product_id IS NULL")
    assert n.eq == ["status", "product_id"]
    assert len(n.local_predicates) == 2


def test_in_subquery_is_equality_like_but_not_measurable():
    needs_ = needs("SELECT name FROM customers WHERE customer_id IN (SELECT customer_id FROM orders WHERE total_amount > 990)")
    outer = needs_[("customers", 0)]
    assert outer.eq == ["customer_id"] and outer.local_predicates == []
    inner = [n for n in needs_.values() if n.table == "orders"][0]
    assert inner.range == ["total_amount"]


def test_function_on_column_blocks_the_index():
    n = only("SELECT * FROM employees WHERE YEAR(joining_date) = 2022")
    assert n.eq == [] and n.range == []
    assert "YEAR()" in n.blocked[0] and "joining_date" in n.blocked[0]


def test_arithmetic_on_column_blocks_the_index():
    n = only("SELECT * FROM employees WHERE salary + 1 = 50000")
    assert n.eq == [] and "expression on" in n.blocked[0]


def test_or_across_columns_is_blocked():
    n = only("SELECT * FROM employees WHERE department_id = 1 OR salary > 100000")
    assert n.eq == [] and n.range == [] and "OR" in n.blocked[0]


def test_not_equal_and_not_in_are_ignored():
    n = needs("SELECT * FROM orders WHERE status <> 'X' AND product_id NOT IN (1, 2)")
    assert n == {}


def test_join_creates_symmetric_join_uses():
    result = needs("SELECT * FROM customers c JOIN orders o ON o.customer_id = c.customer_id WHERE c.city = 'Chennai'")
    c, o = result[("c", 0)], result[("o", 0)]
    assert [(j.column, j.other_alias, j.other_column) for j in o.join] == [("customer_id", "c", "customer_id")]
    assert [(j.column, j.other_alias, j.other_column) for j in c.join] == [("customer_id", "o", "customer_id")]
    assert c.eq == ["city"]


def test_comma_join_with_where_equality_is_a_join_pair():
    result = needs("SELECT * FROM customers c, orders o WHERE o.customer_id = c.customer_id")
    assert result[("o", 0)].join[0].column == "customer_id"


def test_using_clause_is_a_join_pair():
    result = needs("SELECT * FROM orders o JOIN products p USING (product_id)")
    assert result[("o", 0)].join[0].column == "product_id"
    assert result[("p", 0)].join[0].column == "product_id"


def test_unqualified_ambiguous_column_is_ignored():
    # customer_id exists in both tables, so an unqualified reference cannot be assigned to one table
    assert needs("SELECT * FROM customers c JOIN orders o ON o.customer_id = c.customer_id WHERE customer_id = 5").get(("o", 0)).eq == []


def test_unqualified_unique_column_is_resolved():
    result = needs("SELECT * FROM customers c JOIN orders o ON o.customer_id = c.customer_id WHERE total_amount > 10")
    assert result[("o", 0)].range == ["total_amount"]


def test_correlated_subquery_uses_outer_value_as_lookup_key():
    result = needs(
        "SELECT e.employee_id FROM employees e WHERE e.salary > "
        "(SELECT AVG(salary) FROM employees WHERE department_id = e.department_id)"
    )
    inner = [n for n in result.values() if n.scope != 0][0]
    assert inner.eq == ["department_id"] and inner.correlated == ["department_id"]
    assert inner.local_predicates == []  # depends on the outer row: cannot be counted once


def test_group_by_and_order_by_on_single_table():
    n = only("SELECT department_id, COUNT(*) FROM employees GROUP BY department_id")
    assert n.group == ["department_id"]
    n = only("SELECT * FROM orders WHERE customer_id = 5 ORDER BY order_date DESC, quantity LIMIT 10")
    assert n.order == [("order_date", True), ("quantity", False)] and n.has_limit is True
    assert only("SELECT * FROM orders ORDER BY order_date").has_limit is False


def test_group_and_order_over_a_join_are_not_analyzed():
    result = needs("SELECT c.city FROM customers c JOIN orders o ON o.customer_id = c.customer_id GROUP BY c.city ORDER BY c.city")
    c = result[("c", 0)]
    assert c.group == [] and c.order == []
    assert any("join" in note for note in c.notes)


def test_order_by_alias_or_expression_is_ignored():
    n = only("SELECT salary AS s FROM employees WHERE department_id = 1 ORDER BY s")
    assert n.order == []


def test_same_table_twice_gives_separate_needs_per_alias():
    result = needs("SELECT * FROM employees a JOIN employees b ON b.department_id = a.department_id WHERE a.salary > 1")
    assert ("a", 0) in result and ("b", 0) in result
    assert result[("a", 0)].range == ["salary"]


def test_unknown_tables_and_cte_names_are_skipped():
    assert needs("SELECT * FROM no_such_table WHERE x = 1") == {}
    result = needs("WITH big AS (SELECT * FROM orders WHERE total_amount > 900) SELECT * FROM big WHERE order_id = 1")
    assert [n.table for n in result.values()] == ["orders"]


def test_column_to_column_comparison_in_same_table_is_ignored():
    assert needs("SELECT * FROM orders WHERE quantity = total_amount") == {}
