import { describe, expect, it } from 'vitest';
import { MAX_THRESHOLD_MS, SLOW_PAGE_SIZE, overThreshold, parseThreshold, remeasureMessage, slowParams } from './slowQueries.js';
import { timeText } from './history.js';

describe('parseThreshold', () => {
  it('accepts whole milliseconds from 1 to one hour, with surrounding spaces', () => {
    expect(parseThreshold('500')).toEqual({ value: 500 });
    expect(parseThreshold(' 1 ')).toEqual({ value: 1 });
    expect(parseThreshold(String(MAX_THRESHOLD_MS))).toEqual({ value: MAX_THRESHOLD_MS });
    expect(parseThreshold(250)).toEqual({ value: 250 });
  });

  it.each(['', '  ', 'abc', '1.5', '-5', '5 ms', '1e3', '0x10', '0', '3600001', null, undefined])('refuses %j with a message', (raw) => {
    const r = parseThreshold(raw);
    expect(r.value).toBeUndefined();
    expect(r.problem).toBeTruthy();
  });
});

describe('slowParams', () => {
  it('maps the page to an offset', () => {
    expect(slowParams('shop', 'actual_time_ms', 'desc', 2)).toEqual({ database: 'shop', sort: 'actual_time_ms', order: 'desc', limit: SLOW_PAGE_SIZE, offset: 2 * SLOW_PAGE_SIZE });
  });
});

describe('overThreshold', () => {
  it('says "at least" for a query that was stopped by the time limit', () => {
    expect(overThreshold({ times_threshold: 4, lower_bound: false })).toBe('4×');
    expect(overThreshold({ times_threshold: 20, lower_bound: true })).toBe('at least 20×');
    expect(overThreshold({ times_threshold: 1234.5, lower_bound: false })).toBe('1,234.5×');
  });
});

describe('timeText', () => {
  it('shows a stopped query as a lower bound and everything else as a measurement', () => {
    expect(timeText(10000, 'TIMEOUT')).toBe('at least 10,000 ms');
    expect(timeText(30.8, 'BENCHMARK')).toBe('30.8 ms');
    expect(timeText(156, 'RUN')).toBe('156 ms');
    expect(timeText(null, null)).toBeNull();
    expect(timeText(30.8, null)).toBe('30.8 ms');
  });
});

describe('remeasureMessage', () => {
  const result = (o = {}) => ({ elapsed_ms: 800, truncated: false, limits: { max_rows: 1000, timeout_seconds: 10 }, ...o });

  it('says it is still slow when the new time is above the threshold', () => {
    const m = remeasureMessage(result(), 500);
    expect(m.tone).toBe('alert-warn');
    expect(m.text).toContain('Measured 800 ms');
    expect(m.text).toContain('still above the 500 ms threshold');
  });

  it('says it left the list when the new time is not above the threshold, including exactly at it', () => {
    expect(remeasureMessage(result({ elapsed_ms: 12.3 }), 500).text).toContain('no longer above');
    expect(remeasureMessage(result({ elapsed_ms: 500 }), 500).tone).toBe('alert-ok');
  });

  it('mentions the row cap when only part of the result was fetched', () => {
    expect(remeasureMessage(result({ truncated: true }), 500).text).toContain('first 1,000 rows');
    expect(remeasureMessage(result(), 500).text).not.toContain('first');
  });
});
