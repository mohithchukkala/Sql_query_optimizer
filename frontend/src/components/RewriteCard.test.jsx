import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import RewriteCard from './RewriteCard.jsx';

afterEach(cleanup);

const digest = (rows, scans = [], idx = []) => ({
  est_cost: 2037.4, est_rows_examined: rows, full_table_scans: scans, full_index_scans: [], indexes_used: idx,
  uses_filesort: false, uses_temporary_table: false,
  access: [{ table: 'employees', access_type: scans.length ? 'ALL' : 'range', key: idx.length ? 'idx_joining' : null }],
});

const rewrite = (o = {}) => ({
  id: 11, kind: 'rewrite', rule_code: 'REWRITE_YEAR', severity: 'medium',
  title: 'Compare the date column to a range instead of using YEAR()',
  explanation: 'YEAR(col) must be computed for every row, so MySQL cannot use an index on the column.',
  original_sql: 'SELECT id\nFROM employees\nWHERE YEAR(joining_date) = 2025',
  suggested_sql: "SELECT id\nFROM employees\nWHERE joining_date >= '2025-01-01' AND joining_date < '2026-01-01'",
  changes: [{ before: 'YEAR(joining_date) = 2025', after: "joining_date >= '2025-01-01' AND joining_date < '2026-01-01'" }],
  assumptions: ['Works because the column is a DATE/DATETIME/TIMESTAMP.'],
  validation: { syntax_ok: true, read_only_select: true, mysql_accepts: true, problems: [] },
  plan_comparison: {
    original: digest(199174, ['employees']), suggested: digest(20000, [], ['employees.idx_joining']),
    verdict: 'lower_estimate', note: 'The optimizer estimates it will examine fewer rows (20,000 instead of 199,174). These are estimates, not measurements: a lower estimate suggests, but does not prove, less work.',
  },
  equivalence: { status: 'NOT_CHECKED', detail: null }, status: 'PROPOSED', ...o,
});

const advice = (o = {}) => ({
  id: null, kind: 'advice', rule_code: 'ADVICE_LEADING_WILDCARD', severity: 'medium', title: "LIKE '%99' starts with a wildcard",
  explanation: 'It cannot use a normal B-tree index because the start of the value is unknown.',
  original_sql: 'SELECT 1', suggested_sql: null, changes: [], assumptions: [], validation: null, plan_comparison: null,
  equivalence: { status: 'NOT_CHECKED', detail: null }, status: 'PROPOSED', ...o,
});

const noop = () => {};
const props = (o = {}) => ({ busy: false, onVerify: noop, onApprove: noop, onReject: noop, onReset: noop, ...o });

describe('RewriteCard (rewrite)', () => {
  it('shows original and suggested SQL, what changes, and why', () => {
    const { container } = render(<RewriteCard s={rewrite()} {...props()} />);
    const text = container.textContent;
    expect(text).toContain('Original query');
    expect(text).toContain('Suggested query');
    expect(text).toContain('WHERE YEAR(joining_date) = 2025');
    expect(text).toContain("joining_date >= '2025-01-01'");
    expect(text).toContain('What changes');
    expect(text).toContain('YEAR(col) must be computed for every row');
    expect(text).toContain('This is only equivalent because');
  });

  it('shows what was checked before presenting it', () => {
    const { container } = render(<RewriteCard s={rewrite()} {...props()} />);
    expect(container.textContent).toContain('valid SQL syntax');
    expect(container.textContent).toContain('accepted by MySQL (EXPLAIN, not run)');
  });

  it('labels plan numbers as estimates and never says the query is optimized', () => {
    const { container } = render(<RewriteCard s={rewrite()} {...props()} />);
    const text = container.textContent;
    expect(text).toContain('(not measurements)');
    expect(text).toContain('Lower estimate');
    expect(text).toContain((199174).toLocaleString());
    expect(text).toContain('does not prove');
    expect(text.toLowerCase()).not.toContain('optimized!');
    expect(text).toContain('does not call a query "optimized" unless measurements show it');
  });

  it('does not claim equivalence before it is checked', () => {
    const { container } = render(<RewriteCard s={rewrite()} {...props()} />);
    expect(container.textContent).toContain('Equivalence not checked yet');
    expect(container.textContent).toContain('does not claim this rewrite is correct until you check it');
  });

  it('asks the page to start the equivalence check, never runs it itself', () => {
    const onVerify = vi.fn();
    const s = rewrite();
    const { getByText } = render(<RewriteCard s={s} {...props({ onVerify })} />);
    fireEvent.click(getByText('Check equivalence'));
    expect(onVerify).toHaveBeenCalledWith(s);
  });

  it.each([
    ['VERIFIED', 'Same results on current data', 'Check again'],
    ['MISMATCH', 'Different results', 'Check again'],
    ['INCONCLUSIVE', 'Check inconclusive', 'Check equivalence'],
  ])('shows the %s outcome with its detail', (status, label, button) => {
    const s = rewrite({ equivalence: { status, detail: 'Detail text for the outcome.' } });
    const { container, getByText } = render(<RewriteCard s={s} {...props()} />);
    expect(container.textContent).toContain(label);
    expect(container.textContent).toContain('Detail text for the outcome.');
    expect(getByText(button)).toBeTruthy();
  });

  it('calls approve/reject/reset handlers and shows the decision', () => {
    const onApprove = vi.fn();
    const onReject = vi.fn();
    const onReset = vi.fn();
    const s = rewrite({ status: 'REJECTED' });
    const { getByText, container } = render(<RewriteCard s={s} {...props({ onApprove, onReject, onReset })} />);
    expect(container.textContent).toContain('Rejected');
    expect(getByText('Reject').disabled).toBe(true);
    fireEvent.click(getByText('Approve'));
    fireEvent.click(getByText('Reset decision'));
    expect(onApprove).toHaveBeenCalledWith(s);
    expect(onReset).toHaveBeenCalledWith(s);
  });

  it('disables checking and deciding when the run was not saved', () => {
    const { getByText, container } = render(<RewriteCard s={rewrite({ id: null })} {...props()} />);
    expect(getByText('Check equivalence').disabled).toBe(true);
    expect(container.textContent).toContain("can't be saved");
  });

  describe('copy', () => {
    beforeEach(() => { Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue() } }); });

    it('copies the suggested SQL with a semicolon', async () => {
      const s = rewrite();
      const { getByText } = render(<RewriteCard s={s} {...props()} />);
      fireEvent.click(getByText('Copy suggested SQL'));
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${s.suggested_sql};`);
      await waitFor(() => expect(getByText('Copied!')).toBeTruthy());
    });

    it('tells the user when the browser blocks copying', async () => {
      navigator.clipboard.writeText = vi.fn().mockRejectedValue(new Error('blocked'));
      const { getByText, container } = render(<RewriteCard s={rewrite()} {...props()} />);
      fireEvent.click(getByText('Copy suggested SQL'));
      await waitFor(() => expect(container.textContent).toContain('copy it manually'));
    });
  });
});

describe('RewriteCard (advice)', () => {
  it('shows a warning without any SQL or buttons that run something', () => {
    const { container, queryByText } = render(<RewriteCard s={advice()} {...props()} />);
    expect(container.textContent).toContain("LIKE '%99' starts with a wildcard");
    expect(container.textContent).toContain('no automatic rewrite');
    expect(queryByText('Check equivalence')).toBeNull();
    expect(queryByText('Approve')).toBeNull();
    expect(queryByText('Copy suggested SQL')).toBeNull();
  });
});
