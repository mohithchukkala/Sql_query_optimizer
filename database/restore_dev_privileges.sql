-- Return querylens_dev to least privilege on the demo database. Run as root:
--   cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p < "database\restore_dev_privileges.sql"'
-- SELECT lets QueryLens run read-only queries; INDEX lets it create/drop indexes after user approval.

REVOKE ALL PRIVILEGES, GRANT OPTION FROM 'querylens_dev'@'localhost';
GRANT SELECT, INDEX ON querylens_demo.* TO 'querylens_dev'@'localhost';
FLUSH PRIVILEGES;

SHOW GRANTS FOR 'querylens_dev'@'localhost';
