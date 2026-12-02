"""Persistence for SQL rewrite suggestions (rows of optimization_history with kind = 'REWRITE')."""
import json

from sqlalchemy import text

from app.database.meta import get_meta_engine
from app.schemas.optimization import Equivalence, Suggestion


def save_rewrites(query_id: int, suggestions: list[Suggestion]) -> None:
    """Upsert by (query, suggested SQL). Decision and equivalence result already stored are kept."""
    with get_meta_engine().begin() as conn:
        for s in suggestions:
            if s.kind != "rewrite" or not s.suggested_sql:
                continue
            row = conn.execute(
                text("SELECT optimization_id, status, equivalence, details_json FROM optimization_history "
                     "WHERE query_id = :q AND kind = 'REWRITE' AND suggested_sql = :s LIMIT 1"),
                {"q": query_id, "s": s.suggested_sql},
            ).mappings().first()
            if row:
                s.id = row["optimization_id"]
                s.status = row["status"]
                if row["equivalence"] in ("VERIFIED", "MISMATCH"):
                    previous = json.loads(row["details_json"]) if row["details_json"] else {}
                    detail = (previous.get("equivalence") or {}).get("detail")
                    s.equivalence = Equivalence(status=row["equivalence"], detail=detail)
                conn.execute(
                    text("UPDATE optimization_history SET explanation = :e, details_json = :j WHERE optimization_id = :id"),
                    {"e": s.explanation, "j": json.dumps(s.model_dump()), "id": s.id},
                )
            else:
                res = conn.execute(
                    text("INSERT INTO optimization_history (query_id, kind, rule_code, original_sql, suggested_sql, "
                         "explanation, details_json) VALUES (:q, 'REWRITE', :rule, :o, :s, :e, :j)"),
                    {"q": query_id, "rule": s.rule_code, "o": s.original_sql, "s": s.suggested_sql,
                     "e": s.explanation, "j": json.dumps(s.model_dump())},
                )
                s.id = int(res.lastrowid)


class UnknownSuggestion(Exception):
    pass


def load_rewrite(optimization_id: int) -> dict:
    with get_meta_engine().connect() as conn:
        row = conn.execute(
            text("SELECT o.optimization_id, o.query_id, o.original_sql, o.suggested_sql, o.kind, o.status, o.equivalence, "
                 "o.details_json, q.database_name, q.query_text "
                 "FROM optimization_history o JOIN query_history q ON q.query_id = o.query_id "
                 "WHERE o.optimization_id = :id"),
            {"id": optimization_id},
        ).mappings().first()
    if row is None or row["kind"] != "REWRITE" or not row["suggested_sql"]:
        raise UnknownSuggestion()
    return dict(row)


def save_equivalence(optimization_id: int, result: Equivalence) -> None:
    """Only a definite answer is stored. An inconclusive check leaves the stored status untouched."""
    if result.status not in ("VERIFIED", "MISMATCH"):
        return
    with get_meta_engine().begin() as conn:
        details = conn.execute(
            text("SELECT details_json FROM optimization_history WHERE optimization_id = :id"), {"id": optimization_id}
        ).scalar()
        data = json.loads(details) if details else {}
        data["equivalence"] = result.model_dump()
        conn.execute(
            text("UPDATE optimization_history SET equivalence = :e, details_json = :j WHERE optimization_id = :id"),
            {"e": result.status, "j": json.dumps(data), "id": optimization_id},
        )
