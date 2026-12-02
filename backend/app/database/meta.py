from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL, Engine

from app.database.config import settings

_engine: Engine | None = None


def get_meta_engine() -> Engine:
    global _engine
    if _engine is None:
        url = URL.create(
            "mysql+pymysql",
            username=settings.meta_db_user,
            password=settings.meta_db_password,
            host=settings.meta_db_host,
            port=settings.meta_db_port,
            database=settings.meta_db_name,
        )
        _engine = create_engine(url, pool_pre_ping=True)
    return _engine


def check_meta_db() -> dict:
    """Return connectivity status of the metadata DB without leaking credentials."""
    try:
        with get_meta_engine().connect() as conn:
            version = conn.execute(text("SELECT VERSION()")).scalar()
        return {"ok": True, "mysql_version": version}
    except Exception as exc:  # report class only; message may contain host details
        return {"ok": False, "error": type(exc).__name__}
