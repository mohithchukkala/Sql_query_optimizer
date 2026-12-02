from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.database.config import settings
from app.routes import analyze, benchmarks, connections, health, history, optimizations, query, recommendations, schema, simulator, slow_queries

app = FastAPI(title="QueryLens API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router, prefix="/api")
app.include_router(connections.router, prefix="/api")
app.include_router(schema.router, prefix="/api")
app.include_router(query.router, prefix="/api")
app.include_router(analyze.router, prefix="/api")
app.include_router(recommendations.router, prefix="/api")
app.include_router(optimizations.router, prefix="/api")
app.include_router(benchmarks.router, prefix="/api")
app.include_router(history.router, prefix="/api")
app.include_router(slow_queries.router, prefix="/api")
app.include_router(simulator.router, prefix="/api")
