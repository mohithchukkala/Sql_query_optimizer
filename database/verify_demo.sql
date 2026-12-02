-- Read-only check of the demo database. Run as querylens_dev (also proves its SELECT access):
--   cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u querylens_dev -p querylens_demo -t < database\verify_demo.sql'
-- Expected counts: departments 20, employees 200000, students 20000, customers 50000, products 5000, orders 500000.

SELECT 'departments' AS table_name, COUNT(*) AS row_count FROM departments
UNION ALL SELECT 'employees', COUNT(*) FROM employees
UNION ALL SELECT 'students',  COUNT(*) FROM students
UNION ALL SELECT 'customers', COUNT(*) FROM customers
UNION ALL SELECT 'products',  COUNT(*) FROM products
UNION ALL SELECT 'orders',    COUNT(*) FROM orders;

SELECT MIN(gpa) AS min_gpa, MAX(gpa) AS max_gpa FROM students;

-- Expected: PRIMARY on every table, plus uq_emp_email, idx_emp_last_name, idx_cust_email,
-- idx_prod_category, idx_stud_email. Nothing on employees.department_id or orders.customer_id.
SELECT TABLE_NAME AS table_name, INDEX_NAME AS index_name,
       GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS index_columns
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = 'querylens_demo'
GROUP BY TABLE_NAME, INDEX_NAME
ORDER BY TABLE_NAME, INDEX_NAME;
