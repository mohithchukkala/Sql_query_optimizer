-- Run once as a MySQL admin (root):
--   mysql -u root -p < database/setup_mysql_users.sql
-- EDIT THE PASSWORDS BELOW FIRST, then put the same app password in backend/.env.

CREATE DATABASE IF NOT EXISTS querylens_meta CHARACTER SET utf8mb4;
CREATE DATABASE IF NOT EXISTS querylens_demo CHARACTER SET utf8mb4;

-- Metadata account: full rights only on QueryLens' own database.
CREATE USER IF NOT EXISTS 'querylens_app'@'localhost' IDENTIFIED BY 'change_me_app';
GRANT ALL PRIVILEGES ON querylens_meta.* TO 'querylens_app'@'localhost';

-- Analysis account for the demo database (least privilege):
-- SELECT to run queries, INDEX to create/drop indexes after user approval.
-- Enter this account in the QueryLens "Database Connection" page.
CREATE USER IF NOT EXISTS 'querylens_dev'@'localhost' IDENTIFIED BY 'change_me_dev';
GRANT SELECT, INDEX ON querylens_demo.* TO 'querylens_dev'@'localhost';

FLUSH PRIVILEGES;
