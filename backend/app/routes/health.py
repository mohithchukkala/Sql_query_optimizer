from fastapi import APIRouter

from app.database.meta import check_meta_db

router = APIRouter(tags=["health"])


@router.get("/health")
def health():
    meta = check_meta_db()
    return {"status": "ok" if meta["ok"] else "degraded", "api": "up", "metadata_db": meta}
