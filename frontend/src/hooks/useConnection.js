import { useCallback, useEffect, useState } from 'react';
import { getCurrentConnection, getDatabases, getToken, setToken } from '../services/api.js';
import { usePersistentState } from './usePersistentState.js';

/** Restores the live connection (if any), the databases it can see, and the selected database. */
export function useConnection() {
  const [conn, setConn] = useState(null);
  const [databases, setDatabases] = useState([]);
  const [database, setDatabase] = usePersistentState('querylens_db', '');

  useEffect(() => {
    if (!getToken()) return;
    getCurrentConnection()
      .then(async (info) => {
        setConn(info);
        const dbs = await getDatabases();
        setDatabases(dbs);
        setDatabase((cur) => (dbs.includes(cur) ? cur : info.database && dbs.includes(info.database) ? info.database : dbs[0] || ''));
      })
      .catch(() => setToken(null));
  }, [setDatabase]);

  // Called when the server says the session is gone (HTTP 401).
  const dropConnection = useCallback(() => {
    setToken(null);
    setConn(null);
  }, []);

  return { conn, databases, database, setDatabase, dropConnection };
}
