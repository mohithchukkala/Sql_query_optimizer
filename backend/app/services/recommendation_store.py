"""Saves analyzed queries and their recommendations in the metadata database (never any password)."""
import hashlib
import json

from sqlalchemy import text

from app.database.meta import get_meta_engine
from app.database.session_store import TargetSession
from app.schemas.recommendation import Recommendation

DECISIONS = {"PROPOSED", "APPROVED", "REJECTED"}


def query_hash(normalized_sql: str, database: str) -> str:
    return hashlib.sha256(f"{database}\n{normalized_sql}".encode()).hexdigest()


def save_query(
    session: TargetSession, database: str, sql: str, normalized_sql: str, tables: list[str],
    parse_json: dict, plan_summary: dict | None,
) -> int:
    """Insert the analyzed query, or refresh the existing row for the same SQL on the same database."""
    h = query_hash(normalized_sql, database)
    plan = plan_summary or {}
    params = {
        "cid": session.connection_id, "db": database, "sql": sql, "hash": h,
        "tables": json.dumps(tables), "parse": json.dumps(parse_json),
        "cost": plan.get("est_cost"), "rows": plan.get("est_rows"),
        "used": plan.get("used_index"), "scan": plan.get("full_scan"),
    }
    with get_meta_engine().begin() as conn:
        existing = conn.execute(
            text("SELECT query_id FROM query_history WHERE query_hash = :hash AND database_name = :db LIMIT 1"), params
        ).scalar()
        if existing:
            conn.execute(
                text("UPDATE query_history SET query_text = :sql, analyzed_at = CURRENT_TIMESTAMP, tables_json = :tables, "
                     "parse_json = :parse, est_cost = :cost, est_rows = :rows, used_index = :used, full_scan = :scan "
                     "WHERE query_id = :qid"),
                {**params, "qid": existing},
            )
            return existing
        res = conn.execute(
            text("INSERT INTO query_history (connection_id, database_name, query_text, query_hash, statement_type, "
                 "tables_json, parse_json, est_cost, est_rows, used_index, full_scan) "
                 "VALUES (:cid, :db, :sql, :hash, 'SELECT', :tables, :parse, :cost, :rows, :used, :scan)"),
            params,
        )
        return int(res.lastrowid)


def save_recommendations(query_id: int, sql: str, recs: list[Recommendation]) -> None:
    """Upsert by (query, CREATE INDEX text). A decision already made (approved/rejected) is kept."""
    with get_meta_engine().begin() as conn:
        for rec in recs:
            details = json.dumps(rec.model_dump())
            row = conn.execute(
                text("SELECT optimization_id, status FROM optimization_history "
                     "WHERE query_id = :q AND kind = 'INDEX' AND suggested_sql = :s LIMIT 1"),
                {"q": query_id, "s": rec.create_sql},
            ).mappings().first()
            drawbacks = "\n".join(rec.drawbacks)
            if row:
                conn.execute(
                    text("UPDATE optimization_history SET explanation = :e, drawbacks = :d, details_json = :j "
                         "WHERE optimization_id = :id"),
                    {"e": rec.explanation, "d": drawbacks, "j": details, "id": row["optimization_id"]},
                )
                rec.id = row["optimization_id"]
                rec.status = row["status"]
            else:
                res = conn.execute(
                    text("INSERT INTO optimization_history (query_id, kind, rule_code, original_sql, suggested_sql, "
                         "explanation, drawbacks, details_json) VALUES (:q, 'INDEX', :rule, :o, :s, :e, :d, :j)"),
                    {"q": query_id, "rule": rec.rule_code, "o": sql, "s": rec.create_sql, "e": rec.explanation,
                     "d": drawbacks, "j": details},
                )
                rec.id = int(res.lastrowid)
                rec.status = "PROPOSED"


class UnknownRecommendation(Exception):
    pass


def load_index(optimization_id: int) -> dict:
    """One saved index recommendation with its query, parsed details and current status."""
    with get_meta_engine().connect() as conn:
        row = conn.execute(
            text("SELECT o.optimization_id, o.query_id, o.kind, o.status, o.original_sql, o.details_json, q.database_name "
                 "FROM optimization_history o JOIN query_history q ON q.query_id = o.query_id WHERE o.optimization_id = :id"),
            {"id": optimization_id},
        ).mappings().first()
    if row is None or row["kind"] != "INDEX":
        raise UnknownRecommendation()
    out = dict(row)
    out["details"] = json.loads(row["details_json"]) if row["details_json"] else {}
    return out


def set_applied(optimization_id: int, applied: bool) -> None:
    """Only the index simulator calls this: APPLIED means QueryLens created the index; back to APPROVED once it is dropped."""
    frm, to = (("APPROVED", "APPLIED") if applied else ("APPLIED", "APPROVED"))
    with get_meta_engine().begin() as conn:
        conn.execute(text("UPDATE optimization_history SET status = :to WHERE optimization_id = :id AND status IN (:a, :b)"),
                     {"to": to, "id": optimization_id, "a": frm, "b": to})


class DecisionNotAllowed(Exception):
    pass


def set_decision(optimization_id: int, decision: str) -> str:
    """Record approve/reject. This never touches the target database: no index is created here."""
    if decision not in DECISIONS:
        raise DecisionNotAllowed(f"Unknown decision {decision}.")
    with get_meta_engine().begin() as conn:
        row = conn.execute(
            text("SELECT status FROM optimization_history WHERE optimization_id = :id"),
            {"id": optimization_id},
        ).mappings().first()
        if row is None:
            raise UnknownRecommendation()
        if row["status"] == "APPLIED":
            raise DecisionNotAllowed("This recommendation was already applied and can no longer be changed.")
        conn.execute(text("UPDATE optimization_history SET status = :s WHERE optimization_id = :id"),
                     {"s": decision, "id": optimization_id})
    return decision
