import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[2] / ".env")


@dataclass(frozen=True)
class Settings:
    meta_db_host: str
    meta_db_port: int
    meta_db_user: str
    meta_db_password: str
    meta_db_name: str
    query_timeout_seconds: int
    max_result_rows: int
    cors_origins: list[str]


def load_settings() -> Settings:
    return Settings(
        meta_db_host=os.getenv("META_DB_HOST", "127.0.0.1"),
        meta_db_port=int(os.getenv("META_DB_PORT", "3306")),
        meta_db_user=os.getenv("META_DB_USER", ""),
        meta_db_password=os.getenv("META_DB_PASSWORD", ""),
        meta_db_name=os.getenv("META_DB_NAME", "querylens_meta"),
        query_timeout_seconds=int(os.getenv("QUERY_TIMEOUT_SECONDS", "10")),
        max_result_rows=int(os.getenv("MAX_RESULT_ROWS", "1000")),
        cors_origins=[o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()],
    )


settings = load_settings()
