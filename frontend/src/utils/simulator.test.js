import { describe, expect, it } from 'vitest';
import { SERIES, SERIES_INDEX, meanTimeRows, seriesOf } from './benchmarkChart.js';
import { candidateLabel, describeFailure, describePlanChange, dropButtonLabel, resultsBadge } from './simulator.js';
import { comparisonRows } from '../components/DashboardCharts.jsx';

const side = (o = {}) => ({ full_table_scans: [], access: [], indexes_used: [], stats: { mean_ms: 5 }, ...o });
const result = (before, after, extra = {}) => ({ kind: 'INDEX', index_name: 'idx_orders_customer_id', original: side(before), optimized: side(after), ...extra });

describe('candidateLabel', () => {
  it('names the index, table, columns and database', () => {
    expect(candidateLabel({ optimization_id: 7, index_name: 'idx_a_b', table: 'a', columns: ['x', 'y'], database: 'shop' })).toBe('#7 · idx_a_b on a (x, y) · shop');
  });
});

describe('describeFailure', () => {
  const err = (status, message, data) => Object.assign(new Error(message), { status, data });

  it('passes on what the server knows about the index after a failure around CREATE INDEX', () => {
    const f = describeFailure(err(502, 'The index was created, but measuring failed.', { reason: 'failed', index_created: true }));
    expect(f).toEqual({ tone: 'alert-error', text: 'The index was created, but measuring failed.', indexCreated: true });
    expect(describeFailure(err(502, 'x', { reason: 'failed', index_created: false })).indexCreated).toBe(false);
  });

  it('keeps "unknown" as unknown instead of guessing', () => {
    expect(describeFailure(err(502, 'x', { reason: 'failed', index_created: null })).indexCreated).toBeNull();
    expect(describeFailure(err(500, 'boom', {})).indexCreated).toBeNull();
    expect(describeFailure(undefined).text).toBe('Something went wrong.');
  });

  it('treats gate refusals and a busy server as warnings where nothing changed', () => {
    expect(describeFailure(err(409, 'Approve it first', { reason: 'not_approved' }))).toMatchObject({ tone: 'alert-warn', indexCreated: false });
    expect(describeFailure(err(409, 'busy', { reason: 'busy' }))).toMatchObject({ tone: 'alert-warn', indexCreated: false });
  });
});

describe('describePlanChange', () => {
  const used = [{ table: 'orders', access_type: 'ref', key: 'idx_orders_customer_id' }];
  const scan = [{ table: 'orders', access_type: 'ALL', key: null }];

  it('says the full scan was replaced only when the plan after really uses the index', () => {
    const c = describePlanChange(result({ full_table_scans: ['orders'], access: scan }, { access: used }));
    expect(c.tone).toBe('badge-ok');
    expect(c.text).toContain('full table scan on orders was replaced');
  });

  it('says plainly when MySQL did not use the new index', () => {
    const c = describePlanChange(result({ full_table_scans: ['orders'], access: scan }, { full_table_scans: ['orders'], access: scan }));
    expect(c.tone).toBe('badge-warn');
    expect(c.text).toContain('did not use the new index');
    expect(c.text).toContain('cannot explain any difference');
  });

  it('does not claim a big change when there was no full scan before', () => {
    const c = describePlanChange(result({ access: [{ table: 'orders', access_type: 'index', key: 'PRIMARY' }] }, { access: used }));
    expect(c.text).toContain('smaller');
  });

  it('says so when the plans could not be read', () => {
    expect(describePlanChange(result({}, {})).text).toContain('could not be read');
  });

  it('matches the index name ignoring case', () => {
    const c = describePlanChange(result({ full_table_scans: ['orders'], access: scan }, { access: [{ table: 'orders', access_type: 'ref', key: 'IDX_ORDERS_CUSTOMER_ID' }] }));
    expect(c.tone).toBe('badge-ok');
  });
});

describe('resultsBadge and dropButtonLabel', () => {
  it('never turns an unchecked comparison into a pass', () => {
    expect(resultsBadge({ results_identical: true }).tone).toBe('badge-ok');
    expect(resultsBadge({ results_identical: false })).toEqual({ tone: 'badge-error', label: 'Different results' });
    expect(resultsBadge({ results_identical: null }).tone).toBe('badge-warn');
    expect(resultsBadge({}).label).toContain('not compared in full');
  });

  it('offers Reset status, not Drop, when the index is already gone', () => {
    expect(dropButtonLabel({ index_exists_now: true })).toBe('Drop index');
    expect(dropButtonLabel({ index_exists_now: false })).toBe('Reset status');
  });
});

describe('series naming', () => {
  it('names the two sides of an index simulation Before index and After index, and rewrites Original and Optimized', () => {
    expect(seriesOf({ kind: 'INDEX' })).toBe(SERIES_INDEX);
    expect(seriesOf({ kind: 'REWRITE' })).toBe(SERIES);
    expect(seriesOf({})).toBe(SERIES);
    const stats = { mean_ms: 1, stdev_ms: 0, min_ms: 1, max_ms: 1, runs_ms: [1] };
    const rows = meanTimeRows({ kind: 'INDEX', original: { stats }, optimized: { stats } });
    expect(rows.map((r) => r.name)).toEqual(['Before index', 'After index']);
    expect(meanTimeRows({ original: { stats }, optimized: { stats } }).map((r) => r.name)).toEqual(['Original query', 'Optimized query']);
  });

  it('keeps the colours the same for both kinds so the palette stays validated', () => {
    expect(SERIES_INDEX.original.color).toBe(SERIES.original.color);
    expect(SERIES_INDEX.optimized.color).toBe(SERIES.optimized.color);
  });

  it('carries the kind into the Dashboard rows, defaulting old data to a rewrite', () => {
    const rows = comparisonRows([
      { optimization_id: 1, label: 'Index idx_a on t', kind: 'INDEX', original_mean_ms: 9, optimized_mean_ms: 1, verdict: 'faster', improvement_pct: 88 },
      { optimization_id: 2, label: 'Replace it', original_mean_ms: 9, optimized_mean_ms: 20, verdict: 'slower', improvement_pct: -122 },
    ]);
    expect(rows.map((r) => r.kind)).toEqual(['INDEX', 'REWRITE']);
    expect(rows[1].result).toBe('122% slower');
  });
});
