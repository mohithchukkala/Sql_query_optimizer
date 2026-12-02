from sqlalchemy import text

from app.database.meta import get_meta_engine


def get_int_setting(key: str, default: int) -> int:
    """Read an integer from app_settings. Falls back to `default` if the metadata DB or key is unavailable."""
    try:
        with get_meta_engine().connect() as conn:
            value = conn.execute(
                text("SELECT setting_value FROM app_settings WHERE setting_key = :k"), {"k": key}
            ).scalar()
        return int(value) if value is not None else default
    except Exception:
        return default


def set_int_setting(key: str, value: int) -> None:
    """Save an integer to app_settings (insert or update). Only QueryLens's own metadata is written."""
    with get_meta_engine().begin() as conn:
        conn.execute(
            text("INSERT INTO app_settings (setting_key, setting_value) VALUES (:k, :v) "
                 "ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)"),
            {"k": key, "v": str(int(value))},
        )
