import { useCallback, useEffect, useState } from 'react';
import {
  connect, disconnect, getCurrentConnection, getDatabases, getTableDetail, getTables,
  getToken, setToken, testConnection,
} from '../services/api.js';

const EMPTY_FORM = { host: '127.0.0.1', port: 3306, username: '', password: '', database: '' };

const fmtBytes = (n) => (n == null ? '—' : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1024).toFixed(0)} KB`);
const fmtNum = (n) => (n == null ? '—' : n.toLocaleString());

export default function DatabaseConnection() {
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState(null); // {type: 'ok'|'error', text}
  const [conn, setConn] = useState(null);

  const [databases, setDatabases] = useState([]);
  const [selectedDb, setSelectedDb] = useState('');
  const [tables, setTables] = useState([]);
  const [selectedTable, setSelectedTable] = useState('');
  const [detail, setDetail] = useState(null);
  const [loadingSchema, setLoadingSchema] = useState(false);

  const update = (k) => (e) => setForm({ ...form, [k]: k === 'port' ? Number(e.target.value) : e.target.value });
  const payload = () => ({ ...form, database: form.database.trim() || null });

  const loadDatabase = useCallback(async (db) => {
    setSelectedDb(db);
    setSelectedTable('');
    setDetail(null);
    setLoadingSchema(true);
    try {
      setTables(await getTables(db));
    } catch (e) {
      setTables([]);
      setNotice({ type: 'error', text: e.message });
    } finally {
      setLoadingSchema(false);
    }
  }, []);

  const loadConnected = useCallback(async (info) => {
    setConn(info);
    try {
      const dbs = await getDatabases();
      setDatabases(dbs);
      const first = info.database && dbs.includes(info.database) ? info.database : dbs[0];
      if (first) await loadDatabase(first);
    } catch (e) {
      setNotice({ type: 'error', text: e.message });
    }
  }, [loadDatabase]);

  // Restore an existing session after a page refresh.
  useEffect(() => {
    if (!getToken()) return;
    getCurrentConnection().then(loadConnected).catch(() => setToken(null));
  }, [loadConnected]);

  async function onTest() {
    setBusy('test');
    setNotice(null);
    try {
      const r = await testConnection(payload());
      setNotice({ type: r.ok ? 'ok' : 'error', text: r.message });
    } catch (e) {
      setNotice({ type: 'error', text: e.message });
    } finally {
      setBusy('');
    }
  }

  async function onConnect(e) {
    e.preventDefault();
    setBusy('connect');
    setNotice(null);
    try {
      const info = await connect(payload());
      setToken(info.session_token);
      setForm({ ...form, password: '' }); // do not keep the password in the page after connecting
      setNotice({ type: 'ok', text: `Connected to MySQL ${info.server_version} as ${info.username}.` });
      await loadConnected(info);
    } catch (err) {
      setNotice({ type: 'error', text: err.message });
    } finally {
      setBusy('');
    }
  }

  async function onDisconnect() {
    try {
      await disconnect();
    } catch { /* token already invalid */ }
    setToken(null);
    setConn(null);
    setDatabases([]);
    setTables([]);
    setDetail(null);
    setSelectedDb('');
    setSelectedTable('');
    setNotice({ type: 'ok', text: 'Disconnected.' });
  }

  async function openTable(name) {
    setSelectedTable(name);
    setDetail(null);
    try {
      setDetail(await getTableDetail(selectedDb, name));
    } catch (e) {
      setNotice({ type: 'error', text: e.message });
    }
  }

  return (
    <>
      <div className="page-header">
        <h1>Database Connection</h1>
        <p>Connect to a MySQL database, then browse its tables, columns and indexes. Use a development database.</p>
      </div>

      {notice && <div className={`alert alert-${notice.type}`} role="status">{notice.text}</div>}

      {!conn ? (
        <form className="card" onSubmit={onConnect}>
          <div className="card-title">Connection details</div>
          <div className="form-grid">
            <label className="field">Host
              <input required value={form.host} onChange={update('host')} />
            </label>
            <label className="field">Port
              <input required type="number" min="1" max="65535" value={form.port} onChange={update('port')} />
            </label>
            <label className="field">Username
              <input required value={form.username} onChange={update('username')} autoComplete="off" />
            </label>
            <label className="field">Password
              <input type="password" value={form.password} onChange={update('password')} autoComplete="new-password" />
            </label>
            <label className="field field-wide">Database name
              <input value={form.database} onChange={update('database')} placeholder="e.g. querylens_demo (optional)" />
            </label>
          </div>
          <p className="muted small">The password is sent once to the QueryLens server and is never stored or returned.</p>
          <div className="btn-row">
            <button type="button" className="btn" onClick={onTest} disabled={!!busy || !form.username}>
              {busy === 'test' ? 'Testing…' : 'Test connection'}
            </button>
            <button type="submit" className="btn btn-primary" disabled={!!busy || !form.username}>
              {busy === 'connect' ? 'Connecting…' : 'Connect'}
            </button>
          </div>
        </form>
      ) : (
        <div className="card connected-bar">
          <div>
            <span className="badge badge-ok">Connected</span>{' '}
            <strong>{conn.username}@{conn.host}:{conn.port}</strong>{' '}
            <span className="muted">MySQL {conn.server_version}</span>
            {!conn.supports_explain_analyze && <span className="badge badge-warn">EXPLAIN ANALYZE unavailable</span>}
          </div>
          <button className="btn" onClick={onDisconnect}>Disconnect</button>
        </div>
      )}

      {conn && (
        <div className="split">
          <div className="card">
            <div className="card-title">Databases</div>
            {databases.length === 0 && <p className="muted">No accessible databases.</p>}
            <ul className="pick-list">
              {databases.map((d) => (
                <li key={d}>
                  <button className={`pick${d === selectedDb ? ' active' : ''}`} onClick={() => loadDatabase(d)}>{d}</button>
                </li>
              ))}
            </ul>
          </div>

          <div className="card">
            <div className="card-title">Tables{selectedDb && ` in ${selectedDb}`}</div>
            {loadingSchema && <p className="muted">Loading…</p>}
            {!loadingSchema && selectedDb && tables.length === 0 && <p className="muted">This database has no tables.</p>}
            {tables.length > 0 && (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>Table</th><th>Est. rows</th><th>Data</th><th>Indexes</th></tr>
                  </thead>
                  <tbody>
                    {tables.map((t) => (
                      <tr key={t.name} className={t.name === selectedTable ? 'row-active' : ''}>
                        <td><button className="link-btn" onClick={() => openTable(t.name)}>{t.name}</button></td>
                        <td>{fmtNum(t.estimated_rows)}</td>
                        <td>{fmtBytes(t.data_bytes)}</td>
                        <td>{fmtBytes(t.index_bytes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted small">Row counts are the storage engine's estimates, not exact counts.</p>
          </div>
        </div>
      )}

      {detail && (
        <div className="card">
          <div className="card-title">Structure of {detail.database}.{detail.name}</div>
          <h3 className="sub-title">Columns</h3>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Column</th><th>Type</th><th>Null</th><th>Key</th><th>Default</th><th>Extra</th></tr></thead>
              <tbody>
                {detail.columns.map((c) => (
                  <tr key={c.name}>
                    <td><code>{c.name}</code></td><td>{c.data_type}</td><td>{c.nullable ? 'YES' : 'NO'}</td>
                    <td>{c.key}</td><td>{c.default ?? 'NULL'}</td><td>{c.extra}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3 className="sub-title">Indexes</h3>
          {detail.indexes.length === 0 ? (
            <p className="muted">No indexes on this table.</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Name</th><th>Columns</th><th>Unique</th><th>Type</th><th>Cardinality</th></tr></thead>
                <tbody>
                  {detail.indexes.map((i) => (
                    <tr key={i.name}>
                      <td><code>{i.name}</code></td><td>{i.columns.join(', ')}</td>
                      <td>{i.unique ? 'YES' : 'NO'}</td><td>{i.index_type}</td><td>{fmtNum(i.cardinality)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </>
  );
}
