"""Create QueryLens' metadata tables from database/schema.sql using the credentials in backend/.env.

Run from the backend folder:  .venv\\Scripts\\python scripts\\init_meta.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.database.meta import get_meta_engine  # noqa: E402

SCHEMA = Path(__file__).resolve().parents[2] / "database" / "schema.sql"


def split_statements(sql: str) -> list[str]:
    lines = [ln for ln in sql.splitlines() if not ln.strip().startswith("--")]
    return [s.strip() for s in "\n".join(lines).split(";") if s.strip()]


# Columns added after the first release. CREATE TABLE IF NOT EXISTS does not alter an existing table,
# and MySQL has no ADD COLUMN IF NOT EXISTS, so each one is checked in information_schema first.
COLUMN_MIGRATIONS = [
    ("optimization_history", "details_json", "ALTER TABLE optimization_history ADD COLUMN details_json JSON NULL AFTER status"),
    ("performance_metrics", "details_json", "ALTER TABLE performance_metrics ADD COLUMN details_json JSON NULL AFTER improvement_pct"),
    ("query_history", "actual_time_source", "ALTER TABLE query_history ADD COLUMN actual_time_source VARCHAR(20) NULL AFTER actual_rows"),
    ("query_history", "executed_at", "ALTER TABLE query_history ADD COLUMN executed_at TIMESTAMP NULL AFTER actual_time_source"),
    ("query_history", "query_kind", "ALTER TABLE query_history ADD COLUMN query_kind VARCHAR(20) NULL AFTER executed_at"),
]


def migrate(engine) -> int:
    added = 0
    with engine.begin() as conn:
        for table, column, ddl in COLUMN_MIGRATIONS:
            exists = conn.exec_driver_sql(
                "SELECT COUNT(*) FROM information_schema.COLUMNS "
                "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = %s AND COLUMN_NAME = %s",
                (table, column),
            ).scalar()
            if not exists:
                conn.exec_driver_sql(ddl)
                added += 1
    return added


def main() -> None:
    statements = split_statements(SCHEMA.read_text(encoding="utf-8"))
    engine = get_meta_engine()
    with engine.begin() as conn:
        for stmt in statements:
            conn.exec_driver_sql(stmt)
    added = migrate(engine)
    from app.services.history_store import backfill_kinds  # noqa: E402  (needs the new column to exist)
    classified = backfill_kinds()
    print(f"Applied {len(statements)} statements to the metadata database ({added} column migration(s) applied, "
          f"{classified} saved quer{'y' if classified == 1 else 'ies'} classified).")


if __name__ == "__main__":
    main()
