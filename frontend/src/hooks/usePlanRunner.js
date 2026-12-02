import { useState } from 'react';
import { explainAnalyze, explainPlan } from '../services/api.js';
import { usePersistentState } from './usePersistentState.js';

/**
 * Runs EXPLAIN / EXPLAIN ANALYZE and remembers the latest result for this browser tab, so the
 * Query Analysis page and the Execution Plan page always show the same real plan.
 */
export function usePlanRunner({ sql, database, onUnauthorized }) {
  const [saved, setSaved] = usePersistentState('querylens_plan', null); // {sql, database, plan}
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirmGate, setConfirmGate] = useState(null);

  function fail(e) {
    if (e.status === 401) onUnauthorized?.();
    setError(e.message);
  }

  async function runExplain() {
    setBusy('explain'); setError(''); setSaved(null);
    try {
      setSaved({ sql, database, plan: await explainPlan(sql, database) });
    } catch (e) { fail(e); } finally { setBusy(''); }
  }

  async function runAnalyze(confirm = false) {
    setBusy('analyze'); setError('');
    try {
      setSaved({ sql, database, plan: await explainAnalyze(sql, database, confirm) });
      setConfirmGate(null);
    } catch (e) {
      if (e.status === 409 && e.data?.requires_confirmation) setConfirmGate(e.data);
      else { setConfirmGate(null); fail(e); }
    } finally { setBusy(''); }
  }

  return {
    plan: saved?.plan ?? null,
    planSql: saved?.sql ?? null,
    busy,
    error,
    confirmGate,
    cancelConfirm: () => setConfirmGate(null),
    runExplain,
    runAnalyze,
  };
}
