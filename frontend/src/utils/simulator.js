// Display logic for the Index Impact Simulator. Pure functions: they only describe what the backend measured.

export const STATUS_LABEL = { APPROVED: 'Approved, not created', APPLIED: 'Created by QueryLens', PROPOSED: 'Not approved', REJECTED: 'Rejected' };

export function candidateLabel(c) {
  return `#${c.optimization_id} · ${c.index_name} on ${c.table} (${c.columns.join(', ')}) · ${c.database}`;
}

/**
 * Turns a failed API call into the message to show and what is now true in the database.
 * `indexCreated` is true/false when the server knows, and null when it does not (so the page never guesses).
 */
export function describeFailure(err) {
  const data = err?.data ?? {};
  if (data.reason === 'failed') {
    return { tone: 'alert-error', text: err.message, indexCreated: data.index_created ?? null };
  }
  if (data.reason === 'busy') return { tone: 'alert-warn', text: err.message, indexCreated: false };
  if (err?.status === 409) return { tone: 'alert-warn', text: err.message, indexCreated: false };
  return { tone: 'alert-error', text: err?.message ?? 'Something went wrong.', indexCreated: null };
}

const hasScan = (side) => side.full_table_scans.length > 0;

/** One sentence on whether the plan changed, from the measured before/after plans. Never claims the index was used unless the plan says so. */
export function describePlanChange(result) {
  const { original: before, optimized: after, index_name: name } = result;
  const used = after.access.some((a) => a.key && a.key.toLowerCase() === String(name).toLowerCase());
  if (after.access.length === 0 && before.access.length === 0) {
    return { tone: 'badge-warn', text: 'The execution plans could not be read, so it is not confirmed whether MySQL used the index.' };
  }
  if (!used) {
    return { tone: 'badge-warn', text: `MySQL did not use the new index "${name}" for this query, so it cannot explain any difference in time.` };
  }
  if (hasScan(before) && !hasScan(after)) {
    return { tone: 'badge-ok', text: `The full table scan on ${before.full_table_scans.join(', ')} was replaced by a lookup using "${name}".` };
  }
  return { tone: 'badge-ok', text: `MySQL used "${name}" after it was created. The plan before did not have a full table scan, so the change is smaller.` };
}

export function resultsBadge(result) {
  if (result.results_identical === true) return { tone: 'badge-ok', label: 'Same results before and after' };
  if (result.results_identical === false) return { tone: 'badge-error', label: 'Different results' };
  return { tone: 'badge-warn', label: 'Results not compared in full' };
}

/** The button the page offers for an index that exists, depending on what the live database says. */
export function dropButtonLabel(preview) {
  return preview.index_exists_now ? 'Drop index' : 'Reset status';
}
