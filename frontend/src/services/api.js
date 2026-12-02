// Single place for backend calls. Base path is proxied by Vite in development.
const BASE = '/api';
const TOKEN_KEY = 'querylens_session_token';

// Only the opaque session token is kept in the browser. The database password never is.
export const getToken = () => sessionStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY));

export async function apiRequest(path, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers['X-Session-Token'] = token;
  const res = await fetch(`${BASE}${path}`, {
    method: options.method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(typeof data.detail === 'string' ? data.detail : `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const getHealth = () => apiRequest('/health');

export const testConnection = (creds) => apiRequest('/connections/test', { method: 'POST', body: creds });
export const connect = (creds) => apiRequest('/connections/connect', { method: 'POST', body: creds });
export const disconnect = () => apiRequest('/connections/disconnect', { method: 'POST' });
export const getCurrentConnection = () => apiRequest('/connections/current');

export const parseSql = (sql) => apiRequest('/query/parse', { method: 'POST', body: { sql } });
export const executeSql = (sql, database) => apiRequest('/query/execute', { method: 'POST', body: { sql, database } });
export const getLimits = () => apiRequest('/query/limits');

export const explainPlan = (sql, database) => apiRequest('/analyze/plan', { method: 'POST', body: { sql, database } });
export const explainAnalyze = (sql, database, confirm = false) =>
  apiRequest('/analyze/explain-analyze', { method: 'POST', body: { sql, database, confirm } });

export const getBenchmarkCandidates = () => apiRequest('/benchmarks/candidates');
export const getBenchmarkHistory = (optimizationId) => apiRequest(`/benchmarks?optimization_id=${optimizationId}`);
export const getBenchmark = (id) => apiRequest(`/benchmarks/${id}`);
export const runBenchmark = (optimizationId, runs, confirm = false) =>
  apiRequest('/benchmarks/run', { method: 'POST', body: { optimization_id: optimizationId, runs, confirm } });

export const getRewriteSuggestions = (sql, database) =>
  apiRequest('/optimizations/analyze', { method: 'POST', body: { sql, database } });
export const verifyRewrite = (id, confirm = false) =>
  apiRequest(`/optimizations/${id}/verify`, { method: 'POST', body: { confirm } });

export const getIndexRecommendations = (sql, database) =>
  apiRequest('/recommendations/indexes', { method: 'POST', body: { sql, database } });
export const setRecommendationDecision = (id, decision) =>
  apiRequest(`/recommendations/${id}/decision`, { method: 'POST', body: { decision } });

export const getDatabases =() => apiRequest('/schema/databases');
export const getTables = (db) => apiRequest(`/schema/tables?database=${encodeURIComponent(db)}`);
export const getTableDetail = (db, table) =>
  apiRequest(`/schema/tables/${encodeURIComponent(table)}?database=${encodeURIComponent(db)}`);

const withQuery = (params = {}) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== '' && v != null) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : '';
};
export const getHistory = (params) => apiRequest(`/history${withQuery(params)}`);
export const getHistoryFilters = () => apiRequest('/history/filters');
export const getHistoryDetail = (id) => apiRequest(`/history/${id}`);
export const getDashboard = (database) => apiRequest(`/dashboard${withQuery({ database })}`);

export const getSlowQueries = (params) => apiRequest(`/slow-queries${withQuery(params)}`);
export const setSlowThreshold = (thresholdMs) => apiRequest('/slow-queries/threshold', { method: 'PUT', body: { threshold_ms: thresholdMs } });

export const getSimulatorCandidates = () => apiRequest('/simulator/candidates');
export const getSimulatorPreview = (optimizationId) => apiRequest(`/simulator/preview?optimization_id=${optimizationId}`);
export const runSimulation = (optimizationId, runs, confirm = false) =>
  apiRequest('/simulator/run', { method: 'POST', body: { optimization_id: optimizationId, runs, confirm } });
export const dropSimulatedIndex = (optimizationId, confirm = false) =>
  apiRequest('/simulator/drop', { method: 'POST', body: { optimization_id: optimizationId, confirm } });
