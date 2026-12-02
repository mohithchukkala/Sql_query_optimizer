"""Shared test setup.

Running a query through the API now saves it in the query history. Many tests use the metadata database itself as the
target, so without this the test suite would add its own throwaway queries to the real history on every run.
After the whole run, every history row the run created in the metadata database is removed again. Rows for any other
database (the user's own) are never touched, and neither is anything that existed before the run started.
"""
import pytest
from sqlalchemy import text

from app.database.config import settings
from app.database.meta import get_meta_engine


@pytest.fixture(scope="session", autouse=True)
def _remove_history_rows_created_by_the_test_run():
    if not settings.meta_db_user:
        yield
        return
    try:
        with get_meta_engine().connect() as conn:
            first_new_id = conn.execute(text("SELECT COALESCE(MAX(query_id), 0) FROM query_history")).scalar()
    except Exception:  # the metadata tables do not exist yet; the tests themselves will create them
        first_new_id = 0
    yield
    try:
        with get_meta_engine().begin() as conn:
            conn.execute(
                text("DELETE FROM query_history WHERE query_id > :first AND database_name = :db"),
                {"first": first_new_id, "db": settings.meta_db_name},
            )
    except Exception:
        pass
