import { useCallback, useEffect, useState } from 'react';
import { getHealth } from '../services/api.js';

export default function SystemStatus() {
  const [health, setHealth] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setHealth(await getHealth());
    } catch (e) {
      setHealth(null);
      setError(`Cannot reach the QueryLens API: ${e.message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <div className="page-header">
        <h1>System Status</h1>
        <p>Checks that the API and the QueryLens metadata database are reachable.</p>
      </div>

      <div className="card">
        <div className="card-title">Backend</div>
        {loading && <p className="muted">Checking…</p>}
        {error && <div className="alert alert-error">{error}</div>}
        {health && (
          <table className="table">
            <tbody>
              <tr>
                <td>API</td>
                <td><span className="badge badge-ok">{health.api}</span></td>
              </tr>
              <tr>
                <td>Metadata database</td>
                <td>
                  {health.metadata_db.ok ? (
                    <span className="badge badge-ok">connected · MySQL {health.metadata_db.mysql_version}</span>
                  ) : (
                    <span className="badge badge-error">unreachable ({health.metadata_db.error})</span>
                  )}
                </td>
              </tr>
            </tbody>
          </table>
        )}
        <button className="btn btn-primary" onClick={load} disabled={loading}>
          Re-check
        </button>
      </div>
    </>
  );
}
