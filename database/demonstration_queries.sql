-- Demonstration queries for the querylens_demo database. Paste them into the QueryLens editor.
-- Which plan each one gets depends on the real optimizer; check it with EXPLAIN rather than trusting these labels.

USE querylens_demo;

-- 1. Full table scan: department_id has no index
SELECT * FROM employees WHERE department_id = 10;

-- 2. Index lookup: unique email index
SELECT * FROM employees WHERE email = 'emp1500@querylens.test';

-- 3. Index lookup on an initial index
SELECT employee_id, first_name, salary FROM employees WHERE last_name = 'Sharma';

-- 4. Non-sargable condition: function on joining_date prevents index use
SELECT employee_id, joining_date FROM employees WHERE YEAR(joining_date) = 2022;

-- 5. Same intent as 4, written as a range (benefits once joining_date is indexed)
SELECT employee_id, joining_date FROM employees
WHERE joining_date >= '2022-01-01' AND joining_date < '2023-01-01';

-- 6. SELECT * over a large table
SELECT * FROM orders WHERE status = 'PENDING';

-- 7. JOIN without an index on the join column (orders.customer_id)
SELECT c.name, o.order_id, o.total_amount
FROM customers c JOIN orders o ON o.customer_id = c.customer_id
WHERE c.city = 'Chennai';

-- 8. JOIN with a primary-key lookup on the other side
SELECT o.order_id, p.name, p.category
FROM orders o JOIN products p ON p.product_id = o.product_id
WHERE o.order_date >= '2024-06-01' AND o.order_date < '2024-07-01';

-- 9. Sorting without a supporting index
SELECT employee_id, salary FROM employees ORDER BY salary DESC LIMIT 100;

-- 10. GROUP BY with aggregate
SELECT department_id, COUNT(*) AS headcount, AVG(salary) AS avg_salary
FROM employees GROUP BY department_id;

-- 11. Aggregate over a filtered range
SELECT customer_id, SUM(total_amount) AS spent
FROM orders WHERE order_date >= '2024-01-01' GROUP BY customer_id ORDER BY spent DESC LIMIT 20;

-- 12. Subquery in WHERE (IN)
SELECT name FROM customers
WHERE customer_id IN (SELECT customer_id FROM orders WHERE total_amount > 990);

-- 13. Correlated subquery
SELECT e.employee_id, e.salary
FROM employees e
WHERE e.salary > (SELECT AVG(salary) FROM employees WHERE department_id = e.department_id)
LIMIT 50;

-- 14. Leading-wildcard LIKE (cannot use a B-tree index)
SELECT student_id, name FROM students WHERE email LIKE '%college.test';

-- 15. Multi-condition filter (candidate for a composite index)
SELECT student_id, gpa FROM students WHERE department_id = 5 AND enrollment_year = 2021 ORDER BY gpa DESC;
