import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import RecommendationCard from './RecommendationCard.jsx';

afterEach(cleanup);

const rec = (o = {}) => ({
  id: 7, table: 'employees', alias: 'employees', kind: 'single', rule_code: 'INDEX_FILTER',
  index_name: 'idx_employees_department_id',
  columns: [{ name: 'department_id', direction: 'ASC' }],
  reasons: [{ column: 'department_id', role: 'equality filter' }],
  create_sql: 'CREATE INDEX `idx_employees_department_id` ON `employees` (`department_id`)',
  drop_sql: 'DROP INDEX `idx_employees_department_id` ON `employees`',
  explanation: 'The query filters employees with equality on `department_id`.',
  benefit: { level: 'medium', summary: 'Rows examined could drop from about 200,000 to about 9,900.', rows_before: 200000, rows_after: 9900, basis: 'measured' },
  drawbacks: ['Uses roughly 4.1 MB of extra storage.', 'Every INSERT and DELETE must also update this index, which adds write overhead.'],
  storage_bytes_estimate: 4300000,
  evidence: { table_rows: 200000, distinct_values: { department_id: 20 }, matched_rows: 9900, matched_pct: 4.95, composite_distinct: null, source: 'measured with a read-only COUNT scan' },
  plan_note: 'The execution plan currently reads every row of employees (about 199,174 rows).',
  supersedes: [], status: 'PROPOSED', ...o,
});

const noop = () => {};

describe('RecommendationCard', () => {
  it('shows the explanation, evidence, benefit, drawbacks and the SQL', () => {
    const { container } = render(<RecommendationCard rec={rec()} onApprove={noop} onReject={noop} onReset={noop} />);
    const text = container.textContent;
    expect(text).toContain('employees (department_id)');
    expect(text).toContain('medium expected benefit');
    expect(text).toContain('The query filters employees');
    expect(text).toContain((200000).toLocaleString());
    expect(text).toContain((9900).toLocaleString());
    expect(text).toContain('4.95% of the table');
    expect(text).toContain('measured with a read-only COUNT scan');
    expect(text).toContain('write overhead');
    expect(text).toContain('CREATE INDEX `idx_employees_department_id` ON `employees` (`department_id`);');
    expect(text).toContain('does not');  // says that nothing is changed in the database
  });

  it('labels the benefit as an estimate', () => {
    const { container } = render(<RecommendationCard rec={rec()} onApprove={noop} onReject={noop} onReset={noop} />);
    expect(container.textContent).toContain('(estimate)');
  });

  it('calls the handlers with the recommendation when approving or rejecting', () => {
    const onApprove = vi.fn();
    const onReject = vi.fn();
    const r = rec();
    const { getByText } = render(<RecommendationCard rec={r} onApprove={onApprove} onReject={onReject} onReset={noop} />);
    fireEvent.click(getByText('Approve'));
    fireEvent.click(getByText('Reject'));
    expect(onApprove).toHaveBeenCalledWith(r);
    expect(onReject).toHaveBeenCalledWith(r);
  });

  it('shows the decision and offers a reset once decided', () => {
    const onReset = vi.fn();
    const { container, getByText } = render(<RecommendationCard rec={rec({ status: 'APPROVED' })} onApprove={noop} onReject={noop} onReset={onReset} />);
    expect(container.textContent).toContain('Approved');
    expect(getByText('Approve').disabled).toBe(true);
    fireEvent.click(getByText('Reset decision'));
    expect(onReset).toHaveBeenCalled();
  });

  it('cannot be approved when the run was not saved (no id)', () => {
    const { container, queryByText } = render(<RecommendationCard rec={rec({ id: null })} onApprove={noop} onReject={noop} onReset={noop} />);
    expect(queryByText('Approve')).toBeNull();
    expect(container.textContent).toContain("can't be saved");
  });

  it('shows composite columns with their roles and DESC markers', () => {
    const r = rec({
      kind: 'composite',
      columns: [{ name: 'department_id', direction: 'ASC' }, { name: 'salary', direction: 'DESC' }],
      reasons: [{ column: 'department_id', role: 'equality filter' }, { column: 'salary', role: 'order by' }],
    });
    const { container } = render(<RecommendationCard rec={r} onApprove={noop} onReject={noop} onReset={noop} />);
    expect(container.textContent).toContain('composite');
    expect(container.textContent).toContain('salary DESC');
    expect(container.textContent).toContain('order by');
  });

  describe('copy buttons', () => {
    beforeEach(() => {
      Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue() } });
    });

    it('copies the CREATE INDEX statement (with semicolon) and confirms', async () => {
      const { getByText } = render(<RecommendationCard rec={rec()} onApprove={noop} onReject={noop} onReset={noop} />);
      fireEvent.click(getByText('Copy CREATE INDEX'));
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith('CREATE INDEX `idx_employees_department_id` ON `employees` (`department_id`);');
      await waitFor(() => expect(getByText('Copied!')).toBeTruthy());
    });

    it('copies the undo statement', () => {
      const { getByText } = render(<RecommendationCard rec={rec()} onApprove={noop} onReject={noop} onReset={noop} />);
      fireEvent.click(getByText('Copy DROP INDEX (undo)'));
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith('DROP INDEX `idx_employees_department_id` ON `employees`;');
    });

    it('tells the user when the browser blocks copying', async () => {
      navigator.clipboard.writeText = vi.fn().mockRejectedValue(new Error('blocked'));
      const { getByText, container } = render(<RecommendationCard rec={rec()} onApprove={noop} onReject={noop} onReset={noop} />);
      fireEvent.click(getByText('Copy CREATE INDEX'));
      await waitFor(() => expect(container.textContent).toContain('copy it manually'));
    });
  });
});
