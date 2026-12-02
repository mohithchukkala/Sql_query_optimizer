-- QueryLens metadata schema. Applied to the existing `querylens_meta` database
-- (created by setup_mysql_users.sql) with:  python backend/scripts/init_meta.py
-- Safe to re-run: every statement is idempotent. No passwords are stored anywhere.

CREATE TABLE IF NOT EXISTS database_connections (
  connection_id INT AUTO_INCREMENT PRIMARY KEY,
  label         VARCHAR(150) NOT NULL,
  host          VARCHAR(255) NOT NULL,
  port          INT NOT NULL DEFAULT 3306,
  username      VARCHAR(100) NOT NULL,
  database_name VARCHAR(100) NOT NULL DEFAULT '',
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  last_used_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_connection (host, port, username, database_name)
);

CREATE TABLE IF NOT EXISTS query_history (
  query_id       BIGINT AUTO_INCREMENT PRIMARY KEY,
  connection_id  INT NULL,
  database_name  VARCHAR(100) NOT NULL,
  query_text     TEXT NOT NULL,
  query_hash     CHAR(64) NOT NULL,
  statement_type VARCHAR(20) NOT NULL,
  tables_json    JSON NULL,
  parse_json     JSON NULL,
  plan_json      JSON NULL,
  est_cost       DECIMAL(14,2) NULL,
  est_rows       BIGINT NULL,
  actual_time_ms DECIMAL(12,3) NULL,
  actual_rows    BIGINT NULL,
  actual_time_source VARCHAR(20) NULL,   -- where actual_time_ms came from: RUN, EXPLAIN_ANALYZE or BENCHMARK
  executed_at    TIMESTAMP NULL,         -- when that time was measured
  query_kind     VARCHAR(20) NULL,       -- SIMPLE, JOIN, SUBQUERY, AGGREGATE or SET_OPERATION (from the parse)
  used_index     BOOLEAN NULL,
  full_scan      BOOLEAN NULL,
  analyzed_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_qh_conn FOREIGN KEY (connection_id)
    REFERENCES database_connections(connection_id) ON DELETE SET NULL,
  KEY idx_qh_hash (query_hash),
  KEY idx_qh_time (analyzed_at),
  KEY idx_qh_exec (actual_time_ms),
  KEY idx_qh_type (statement_type)
);

CREATE TABLE IF NOT EXISTS optimization_history (
  optimization_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  query_id        BIGINT NOT NULL,
  kind            ENUM('INDEX','REWRITE') NOT NULL,
  rule_code       VARCHAR(50) NOT NULL,
  original_sql    TEXT NULL,
  suggested_sql   TEXT NULL,
  explanation     TEXT NOT NULL,
  drawbacks       TEXT NULL,
  equivalence     ENUM('NOT_CHECKED','VERIFIED','MISMATCH') NOT NULL DEFAULT 'NOT_CHECKED',
  status          ENUM('PROPOSED','APPROVED','REJECTED','APPLIED') NOT NULL DEFAULT 'PROPOSED',
  details_json    JSON NULL,
  created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_oh_query FOREIGN KEY (query_id)
    REFERENCES query_history(query_id) ON DELETE CASCADE,
  KEY idx_oh_query (query_id),
  KEY idx_oh_status (status)
);

CREATE TABLE IF NOT EXISTS performance_metrics (
  metric_id        BIGINT AUTO_INCREMENT PRIMARY KEY,
  optimization_id  BIGINT NOT NULL,
  runs             INT NOT NULL,
  orig_avg_ms      DECIMAL(12,3), orig_median_ms DECIMAL(12,3), orig_stdev_ms DECIMAL(12,3),
  opt_avg_ms       DECIMAL(12,3), opt_median_ms  DECIMAL(12,3), opt_stdev_ms  DECIMAL(12,3),
  orig_est_rows    BIGINT, opt_est_rows BIGINT,
  orig_actual_rows BIGINT, opt_actual_rows BIGINT,
  orig_used_index  BOOLEAN, opt_used_index BOOLEAN,
  orig_plan_json   JSON NULL, opt_plan_json JSON NULL,
  improvement_pct  DECIMAL(7,2) NULL,
  details_json     JSON NULL,
  measured_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_pm_opt FOREIGN KEY (optimization_id)
    REFERENCES optimization_history(optimization_id) ON DELETE CASCADE,
  KEY idx_pm_opt (optimization_id),
  KEY idx_pm_time (measured_at)
);

CREATE TABLE IF NOT EXISTS app_settings (
  setting_key   VARCHAR(50) PRIMARY KEY,
  setting_value VARCHAR(255) NOT NULL
);

INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES
  ('slow_threshold_ms', '500'),
  ('benchmark_runs', '5'),
  ('explain_analyze_row_limit', '200000');
