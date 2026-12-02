-- QueryLens demo database: tables, generated data, and initial indexes.
-- Run as a MySQL admin (CREATE/INSERT rights are not given to querylens_dev):
--   mysql -u root -p < database/sample_data.sql
-- Safe to re-run, including after a failed or partial import: it drops and rebuilds the six demo
-- tables (and the tmp_nums helper) inside querylens_demo only.
-- Row counts: departments 20, employees 200,000, students 20,000,
--             customers 50,000, products 5,000, orders 500,000.
-- Data is generated with deterministic RAND(seed), so every run produces the same rows.
--
-- Deliberate design for the demo: foreign keys are NOT declared on employees.department_id,
-- orders.customer_id, orders.product_id or students.department_id (InnoDB would create
-- indexes for them automatically), and no index exists on salary, joining_date, order_date,
-- status, gpa or customers.city. These are the "missing index" opportunities QueryLens finds.

CREATE DATABASE IF NOT EXISTS querylens_demo CHARACTER SET utf8mb4;
USE querylens_demo;

SET SESSION cte_max_recursion_depth = 1000000;

DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS employees;
DROP TABLE IF EXISTS students;
DROP TABLE IF EXISTS customers;
DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS departments;
DROP TABLE IF EXISTS tmp_nums;

CREATE TABLE departments (
  department_id INT PRIMARY KEY,
  name          VARCHAR(60) NOT NULL,
  location      VARCHAR(60) NOT NULL
) ENGINE=InnoDB;

CREATE TABLE employees (
  employee_id   INT AUTO_INCREMENT PRIMARY KEY,
  first_name    VARCHAR(40) NOT NULL,
  last_name     VARCHAR(40) NOT NULL,
  email         VARCHAR(80) NOT NULL,
  department_id INT NOT NULL,
  job_title     VARCHAR(40) NOT NULL,
  salary        DECIMAL(10,2) NOT NULL,
  joining_date  DATE NOT NULL,
  UNIQUE KEY uq_emp_email (email)
) ENGINE=InnoDB;

CREATE TABLE students (
  student_id      INT AUTO_INCREMENT PRIMARY KEY,
  name            VARCHAR(80) NOT NULL,
  email           VARCHAR(80) NOT NULL,
  department_id   INT NOT NULL,
  enrollment_year SMALLINT NOT NULL,
  gpa             DECIMAL(4,2) NOT NULL,  -- 10-point scale, 4.00 to 10.00 (needs 4 digits for 10.00)
  city            VARCHAR(40) NOT NULL
) ENGINE=InnoDB;

CREATE TABLE customers (
  customer_id INT AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(80) NOT NULL,
  email       VARCHAR(80) NOT NULL,
  city        VARCHAR(40) NOT NULL,
  country     VARCHAR(40) NOT NULL,
  created_at  DATE NOT NULL
) ENGINE=InnoDB;

CREATE TABLE products (
  product_id INT AUTO_INCREMENT PRIMARY KEY,
  name       VARCHAR(80) NOT NULL,
  category   VARCHAR(30) NOT NULL,
  price      DECIMAL(10,2) NOT NULL,
  stock      INT NOT NULL
) ENGINE=InnoDB;

CREATE TABLE orders (
  order_id     INT AUTO_INCREMENT PRIMARY KEY,
  customer_id  INT NOT NULL,
  product_id   INT NOT NULL,
  quantity     INT NOT NULL,
  order_date   DATE NOT NULL,
  status       VARCHAR(12) NOT NULL,
  total_amount DECIMAL(12,2) NOT NULL
) ENGINE=InnoDB;

-- Helper sequence 1..500000 (dropped at the end)
CREATE TABLE tmp_nums (n INT PRIMARY KEY);
INSERT INTO tmp_nums
WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 500000)
SELECT n FROM s;

INSERT INTO departments (department_id, name, location)
SELECT n,
       ELT(n, 'Engineering','Sales','Marketing','Finance','HR','Support','Legal','Operations','Research','Design',
              'Quality Assurance','Data Science','Security','Procurement','Logistics','Training','Product','Admin','Facilities','Compliance'),
       ELT(1 + MOD(n, 5), 'Bengaluru','Hyderabad','Chennai','Mumbai','Delhi')
FROM tmp_nums WHERE n <= 20;

INSERT INTO employees (first_name, last_name, email, department_id, job_title, salary, joining_date)
SELECT ELT(1 + MOD(n, 10), 'Aarav','Diya','Rohan','Ananya','Vikram','Priya','Karan','Meera','Arjun','Sneha'),
       ELT(1 + MOD(n DIV 10, 10), 'Sharma','Verma','Reddy','Iyer','Nair','Gupta','Singh','Patel','Rao','Das'),
       CONCAT('emp', n, '@querylens.test'),
       1 + FLOOR(RAND(n * 3 + 1) * 20),
       ELT(1 + MOD(n, 6), 'Engineer','Senior Engineer','Analyst','Manager','Associate','Lead'),
       ROUND(30000 + RAND(n * 3 + 2) * 90000, 2),
       DATE_ADD('2015-01-01', INTERVAL FLOOR(RAND(n * 3 + 3) * 3650) DAY)
FROM tmp_nums WHERE n <= 200000;

INSERT INTO students (name, email, department_id, enrollment_year, gpa, city)
SELECT CONCAT(ELT(1 + MOD(n, 10), 'Aarav','Diya','Rohan','Ananya','Vikram','Priya','Karan','Meera','Arjun','Sneha'), ' ',
              ELT(1 + MOD(n DIV 10, 10), 'Sharma','Verma','Reddy','Iyer','Nair','Gupta','Singh','Patel','Rao','Das')),
       CONCAT('stu', n, '@college.test'),
       1 + FLOOR(RAND(n * 4 + 1) * 20),
       2018 + FLOOR(RAND(n * 4 + 2) * 8),
       ROUND(4 + RAND(n * 4 + 3) * 6, 2),
       ELT(1 + MOD(n, 8), 'Bengaluru','Hyderabad','Chennai','Mumbai','Delhi','Pune','Kochi','Jaipur')
FROM tmp_nums WHERE n <= 20000;

INSERT INTO customers (name, email, city, country, created_at)
SELECT CONCAT(ELT(1 + MOD(n, 10), 'Aarav','Diya','Rohan','Ananya','Vikram','Priya','Karan','Meera','Arjun','Sneha'), ' ',
              ELT(1 + MOD(n DIV 10, 10), 'Sharma','Verma','Reddy','Iyer','Nair','Gupta','Singh','Patel','Rao','Das')),
       CONCAT('cust', n, '@shop.test'),
       ELT(1 + MOD(n, 8), 'Bengaluru','Hyderabad','Chennai','Mumbai','Delhi','Pune','Kochi','Jaipur'),
       ELT(1 + MOD(n, 3), 'India','India','Singapore'),
       DATE_ADD('2020-01-01', INTERVAL FLOOR(RAND(n * 2 + 1) * 1800) DAY)
FROM tmp_nums WHERE n <= 50000;

INSERT INTO products (name, category, price, stock)
SELECT CONCAT(ELT(1 + MOD(n, 6), 'Basic','Pro','Ultra','Mini','Max','Lite'), ' ',
              ELT(1 + MOD(n DIV 6, 8), 'Keyboard','Mouse','Monitor','Laptop','Headset','Webcam','Dock','Charger'), ' ', n),
       ELT(1 + MOD(n, 8), 'Electronics','Accessories','Office','Gaming','Audio','Storage','Networking','Power'),
       ROUND(5 + RAND(n * 2 + 1) * 995, 2),
       FLOOR(RAND(n * 2 + 2) * 500)
FROM tmp_nums WHERE n <= 5000;

INSERT INTO orders (customer_id, product_id, quantity, order_date, status, total_amount)
SELECT 1 + FLOOR(RAND(n * 5 + 1) * 50000),
       1 + FLOOR(RAND(n * 5 + 2) * 5000),
       1 + FLOOR(RAND(n * 5 + 3) * 10),
       DATE_ADD('2022-01-01', INTERVAL FLOOR(RAND(n * 5 + 4) * 1095) DAY),
       ELT(1 + FLOOR(RAND(n * 5 + 5) * 4), 'PENDING','SHIPPED','DELIVERED','CANCELLED'),
       ROUND(5 + RAND(n * 5 + 6) * 995, 2)
FROM tmp_nums WHERE n <= 500000;

DROP TABLE tmp_nums;

-- Initial indexes (primary keys and the unique employee email already exist)
CREATE INDEX idx_emp_last_name   ON employees (last_name);
CREATE INDEX idx_cust_email      ON customers (email);
CREATE INDEX idx_prod_category   ON products (category);
CREATE INDEX idx_stud_email      ON students (email);

ANALYZE TABLE departments, employees, students, customers, products, orders;
