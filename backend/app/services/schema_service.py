from sqlalchemy import text

from app.database.session_store import TargetSession
from app.schemas.connection import ColumnInfo, IndexInfo, TableDetail, TableSummary

SYSTEM_SCHEMAS = {"information_schema", "mysql", "performance_schema", "sys"}


def list_databases(session: TargetSession) -> list[str]:
    with session.engine.connect() as conn:
        rows = conn.execute(text("SHOW DATABASES")).scalars().all()
    return sorted(r for r in rows if r.lower() not in SYSTEM_SCHEMAS)


def resolve_database(session: TargetSession, database: str | None) -> str:
    db = database or session.database
    if not db:
        raise ValueError("No database selected. Pass a database name.")
    if db.lower() in SYSTEM_SCHEMAS:
        raise ValueError("System schemas cannot be inspected.")
    return db


def list_tables(session: TargetSession, database: str) -> list[TableSummary]:
    sql = text(
        "SELECT TABLE_NAME AS name, ENGINE AS engine, TABLE_ROWS AS est_rows, "
        "DATA_LENGTH AS data_bytes, INDEX_LENGTH AS index_bytes "
        "FROM information_schema.TABLES "
        "WHERE TABLE_SCHEMA = :db AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME"
    )
    with session.engine.connect() as conn:
        rows = conn.execute(sql, {"db": database}).mappings().all()
    return [
        TableSummary(
            name=r["name"],
            engine=r["engine"],
            estimated_rows=int(r["est_rows"]) if r["est_rows"] is not None else None,
            data_bytes=int(r["data_bytes"]) if r["data_bytes"] is not None else None,
            index_bytes=int(r["index_bytes"]) if r["index_bytes"] is not None else None,
        )
        for r in rows
    ]


def table_detail(session: TargetSession, database: str, table: str) -> TableDetail | None:
    with session.engine.connect() as conn:
        meta = conn.execute(
            text(
                "SELECT TABLE_ROWS AS est_rows FROM information_schema.TABLES "
                "WHERE TABLE_SCHEMA = :db AND TABLE_NAME = :t AND TABLE_TYPE = 'BASE TABLE'"
            ),
            {"db": database, "t": table},
        ).mappings().first()
        if meta is None:
            return None
        cols = conn.execute(
            text(
                "SELECT COLUMN_NAME AS name, COLUMN_TYPE AS data_type, IS_NULLABLE AS nullable, "
                "COLUMN_KEY AS col_key, COLUMN_DEFAULT AS dflt, EXTRA AS extra, COLLATION_NAME AS collation "
                "FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :db AND TABLE_NAME = :t "
                "ORDER BY ORDINAL_POSITION"
            ),
            {"db": database, "t": table},
        ).mappings().all()
        idx = conn.execute(
            text(
                "SELECT INDEX_NAME AS name, COLUMN_NAME AS col, SEQ_IN_INDEX AS seq, "
                "NON_UNIQUE AS non_unique, INDEX_TYPE AS index_type, CARDINALITY AS card "
                "FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = :db AND TABLE_NAME = :t "
                "ORDER BY INDEX_NAME, SEQ_IN_INDEX"
            ),
            {"db": database, "t": table},
        ).mappings().all()

    indexes: dict[str, dict] = {}
    for r in idx:
        entry = indexes.setdefault(
            r["name"],
            {"columns": [], "unique": not r["non_unique"], "index_type": r["index_type"], "cardinality": None},
        )
        entry["columns"].append(r["col"])
        # Cardinality of the last column of the index = distinct values of the full key prefix.
        entry["cardinality"] = int(r["card"]) if r["card"] is not None else None

    return TableDetail(
        database=database,
        name=table,
        estimated_rows=int(meta["est_rows"]) if meta["est_rows"] is not None else None,
        columns=[
            ColumnInfo(
                name=c["name"],
                data_type=c["data_type"],
                nullable=c["nullable"] == "YES",
                key=c["col_key"] or "",
                default=None if c["dflt"] is None else str(c["dflt"]),
                extra=c["extra"] or "",
                collation=c["collation"],
            )
            for c in cols
        ],
        indexes=[IndexInfo(name=name, **info) for name, info in indexes.items()],
    )
