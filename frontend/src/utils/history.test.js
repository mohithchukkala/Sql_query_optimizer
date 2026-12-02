import { afterEach, describe, expect, it } from 'vitest';
import {
  EMPTY_FILTERS, PAGE_SIZE, describeBenchmark, filterProblem, hasFilters, historyParams, indexLabel, shorten, stashForReopen,
} from './history.js';

afterEach(() => sessionStorage.clear());

describe('shorten', () => {
  it('collapses whitespace and cuts long SQL with an ellipsis', () => {
    expect(shorten('SELECT  a\n  FROM   t')).toBe('SELECT a FROM t');
    const long = shorten(`SELECT ${'x, '.repeat(100)}y FROM t`, 40);
    expect(long.length).toBe(40);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('indexLabel', () => {
  it('says what the saved plan says, and keeps unknown as unknown', () => {
    expect(indexLabel({ full_scan: true, used_index: true }).text).toBe('Full table scan');
    expect(indexLabel({ full_scan: false, used_index: true }).text).toBe('Uses an index');
    expect(indexLabel({ full_scan: false, used_index: false }).text).toBe('No index needed');
    expect(indexLabel({ full_scan: null, used_index: null }).text).toBe('Not known');
    expect(indexLabel({ full_scan: false, used_index: null }).text).toBe('Not known');
  });
});

describe('historyParams', () => {
  it('maps the filter form to request parameters and pages by the page size', () => {
    const p = historyParams({ ...EMPTY_FILTERS, search: '  join ', kind: 'JOIN', minMs: '10', maxMs: '500', measured: 'yes', database: 'shop' }, 'actual_time_ms', 'asc', 2);
    expect(p).toEqual({
      search: 'join', kind: 'JOIN', database: 'shop', min_ms: '10', max_ms: '500', measured: 'yes',
      sort: 'actual_time_ms', order: 'asc', limit: PAGE_SIZE, offset: 2 * PAGE_SIZE,
    });
  });
});

describe('filters', () => {
  it('knows when any filter is set', () => {
    expect(hasFilters(EMPTY_FILTERS)).toBe(false);
    expect(hasFilters({ ...EMPTY_FILTERS, search: ' ' })).toBe(false);
    expect(hasFilters({ ...EMPTY_FILTERS, kind: 'JOIN' })).toBe(true);
  });

  it('rejects a time range that makes no sense instead of sending it', () => {
    expect(filterProblem(EMPTY_FILTERS)).toBe('');
    expect(filterProblem({ ...EMPTY_FILTERS, minMs: '5', maxMs: '10' })).toBe('');
    expect(filterProblem({ ...EMPTY_FILTERS, minMs: '10', maxMs: '5' })).toMatch(/larger than the maximum/);
    expect(filterProblem({ ...EMPTY_FILTERS, minMs: '-1' })).toMatch(/0 or more/);
    expect(filterProblem({ ...EMPTY_FILTERS, maxMs: 'abc' })).toMatch(/number of milliseconds/);
  });
});

describe('describeBenchmark', () => {
  it('words the result from the verdict, so a slower result can never read as an improvement', () => {
    expect(describeBenchmark({ verdict: 'faster', improvement_pct: 90 })).toBe('90% faster');
    expect(describeBenchmark({ verdict: 'slower', improvement_pct: -406.5 })).toBe('406.5% slower');
    expect(describeBenchmark({ verdict: 'slower', improvement_pct: -406.5 })).not.toMatch(/faster/);
    expect(describeBenchmark({ verdict: 'no_clear_difference', improvement_pct: 3 })).toBe('no clear difference');
    expect(describeBenchmark({ verdict: 'insufficient_data', improvement_pct: null })).toBe('not enough data');
    expect(describeBenchmark({ verdict: null, improvement_pct: 50 })).toBe('not enough data');
  });
});

describe('stashForReopen', () => {
  it('stores the SQL, database and benchmark selection where the pages restore them from', () => {
    stashForReopen({ sql: 'SELECT 1', database: 'shop', optimizationId: 7 });
    expect(JSON.parse(sessionStorage.getItem('querylens_sql'))).toBe('SELECT 1');
    expect(JSON.parse(sessionStorage.getItem('querylens_db'))).toBe('shop');
    expect(JSON.parse(sessionStorage.getItem('querylens_bench_sel'))).toBe(7);
  });

  it('leaves everything else alone when only some values are given', () => {
    sessionStorage.setItem('querylens_db', JSON.stringify('keep'));
    stashForReopen({ sql: 'SELECT 2' });
    expect(JSON.parse(sessionStorage.getItem('querylens_db'))).toBe('keep');
    expect(sessionStorage.getItem('querylens_bench_sel')).toBeNull();
  });
});
