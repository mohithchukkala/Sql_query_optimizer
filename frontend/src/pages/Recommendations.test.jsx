import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Recommendations from './Recommendations.jsx';
import * as api from '../services/api.js';
import { useConnection } from '../hooks/useConnection.js';

vi.mock('../services/api.js', () => ({
  getIndexRecommendations: vi.fn(), getRewriteSuggestions: vi.fn(), setRecommendationDecision: vi.fn(), verifyRewrite: vi.fn(),
}));
vi.mock('../hooks/useConnection.js', () => ({ useConnection: vi.fn() }));
// The cards have their own tests; these stand-ins expose the callbacks the page wires up.
vi.mock('../components/RecommendationCard.jsx', () => ({
  default: ({ rec, busy, onApprove, onReject, onReset }) => (
    <div data-testid={`index-${rec.id}`} data-status={rec.status} data-busy={String(busy)}>
      <button onClick={() => onApprove(rec)}>approve-index-{rec.id}</button>
      <button onClick={() => onReject(rec)}>reject-index-{rec.id}</button>
      <button onClick={() => onReset(rec)}>reset-index-{rec.id}</button>
    </div>
  ),
}));
vi.mock('../components/RewriteCard.jsx', () => ({
  default: ({ s, onVerify, onApprove, onReject }) => (
    <div data-testid={`rewrite-${s.id}`} data-status={s.status} data-equivalence={typeof s.equivalence === 'string' ? s.equivalence : s.equivalence?.status}>
      <button onClick={() => onVerify(s)}>verify-{s.id}</button>
      <button onClick={() => onApprove(s)}>approve-rewrite-{s.id}</button>
      <button onClick={() => onReject(s)}>reject-rewrite-{s.id}</button>
    </div>
  ),
}));

const SQL = 'SELECT * FROM students WHERE YEAR(joined) = 2025';
const dropConnection = vi.fn();

const rewrites = (o = {}) => ({
  database: 'd', notes: ['Rewrites were checked with EXPLAIN only.'], discarded: [],
  suggestions: [
    { id: 11, kind: 'rewrite', rule_code: 'YEAR_RANGE', status: 'PROPOSED', equivalence: 'UNCHECKED', suggested_sql: 'SELECT 1 /*rewrite*/' },
    { id: 12, kind: 'advice', rule_code: 'SELECT_STAR', status: 'PROPOSED', equivalence: 'UNCHECKED', suggested_sql: null },
  ],
  ...o,
});
const indexes = (o = {}) => ({
  database: 'd', stats_note: 'Selectivity was measured with read-only COUNT queries.', plan_used: true, notes: [], skipped: [],
  recommendations: [{ id: 21, index_name: 'idx_s_joined', status: 'PROPOSED', create_sql: 'CREATE INDEX idx_s_joined ON s (joined)' }],
  ...o,
});

const mount = () => render(<MemoryRouter><Recommendations /></MemoryRouter>);
const text = (c) => c.textContent;
const btn = (c, label) => [...c.querySelectorAll('button')].find((b) => b.textContent === label);
const type = (c, v = SQL) => fireEvent.change(c.querySelector('textarea'), { target: { value: v } });
async function analyzeIt(c) {
  type(c);
  fireEvent.click(btn(c, 'Analyze query'));
  await waitFor(() => expect(text(c)).toContain('SQL rewrites and advice'));
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  useConnection.mockReturnValue({ conn: { database: 'd' }, databases: ['d'], database: 'd', setDatabase: vi.fn(), dropConnection });
  api.getRewriteSuggestions.mockResolvedValue(rewrites());
  api.getIndexRecommendations.mockResolvedValue(indexes());
  api.setRecommendationDecision.mockImplementation(async (id, decision) => ({ status: decision }));
});
afterEach(cleanup);

describe('Recommendations', () => {
  it('needs a connection and SQL before it will analyze', () => {
    useConnection.mockReturnValue({ conn: null, databases: [], database: '', setDatabase: vi.fn(), dropConnection });
    const { container } = mount();
    type(container);
    expect(text(container)).toContain('Not connected.');
    expect(btn(container, 'Analyze query').disabled).toBe(true);
  });

  it('asks for rewrites and index recommendations together and counts them', async () => {
    const { container } = mount();
    await analyzeIt(container);
    expect(api.getRewriteSuggestions).toHaveBeenCalledWith(SQL, 'd');
    expect(api.getIndexRecommendations).toHaveBeenCalledWith(SQL, 'd');
    await waitFor(() => expect(container.querySelector('[data-testid="index-21"]')).toBeTruthy());
    const metrics = [...container.querySelectorAll('.metric')].map((m) => m.textContent);
    expect(metrics).toContain('1rewrite suggestion');
    expect(metrics).toContain('1warning');
    expect(metrics).toContain('0rewrites discarded');
    expect(metrics).toContain('1index recommendation');
    expect(text(container)).toContain('The current execution plan was also used.');
    expect(container.querySelector('[data-testid="rewrite-11"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="rewrite-12"]')).toBeTruthy();
  });

  it('shows one half when the other fails, with its own error', async () => {
    api.getIndexRecommendations.mockRejectedValue(new Error('Index analysis failed.'));
    const { container } = mount();
    await analyzeIt(container);
    await waitFor(() => expect(text(container)).toContain('Index analysis failed.'));
    expect(container.querySelector('[data-testid="rewrite-11"]')).toBeTruthy();
    expect(container.querySelector('[data-testid^="index-"]')).toBeNull();
  });

  it('treats a 401 from either call as a lost session', async () => {
    api.getRewriteSuggestions.mockRejectedValue(Object.assign(new Error('Not connected.'), { status: 401 }));
    const { container } = mount();
    await analyzeIt(container);
    expect(dropConnection).toHaveBeenCalled();
  });

  it('says that no result is a valid result, for both kinds', async () => {
    api.getRewriteSuggestions.mockResolvedValue(rewrites({ suggestions: [] }));
    api.getIndexRecommendations.mockResolvedValue(indexes({ recommendations: [], skipped: [
      { code: 'LOW_SELECTIVITY', table: 's', columns: ['gender'], reason: 'Only two distinct values.' },
      { code: 'ALREADY_COVERED', table: 's', columns: [], reason: 'An index already exists.' },
    ] }));
    const { container } = mount();
    await analyzeIt(container);
    await waitFor(() => expect(text(container)).toContain('No index is recommended for this query'));
    expect(text(container)).toContain('No rewrite or warning applies');
    expect(text(container)).toContain('(gender)');
    expect(text(container)).toContain('Only two distinct values.');
    expect(text(container)).toContain('already covered'); // no columns: the code is shown in words
  });

  it('lists rewrites that were generated but discarded, and says none reached the user', async () => {
    api.getRewriteSuggestions.mockResolvedValue(rewrites({ discarded: [{ rule_code: 'IN_TO_JOIN', reason: 'MySQL rejected it.' }] }));
    const { container } = mount();
    await analyzeIt(container);
    expect(text(container)).toContain('IN_TO_JOIN:');
    expect(text(container)).toContain('MySQL rejected it.');
    expect(text(container)).toContain('none of these reached you');
  });

  it('approving an index only records the decision, after a confirmation that shows the exact statement', async () => {
    const { container } = mount();
    await analyzeIt(container);
    await waitFor(() => expect(btn(container, 'approve-index-21')).toBeTruthy());
    fireEvent.click(btn(container, 'approve-index-21'));
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain('CREATE INDEX idx_s_joined ON s (joined);');
    expect(dialog.textContent).toContain('Your database is not modified and nothing is run.');
    expect(dialog.textContent).toContain('Index Impact Simulator');
    expect(api.setRecommendationDecision).not.toHaveBeenCalled();
    fireEvent.click(btn(container, 'Approve'));
    await waitFor(() => expect(container.querySelector('[data-testid="index-21"]').dataset.status).toBe('APPROVED'));
    expect(api.setRecommendationDecision).toHaveBeenCalledWith(21, 'APPROVED');
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('cancelling the approval records nothing', async () => {
    const { container } = mount();
    await analyzeIt(container);
    await waitFor(() => expect(btn(container, 'approve-rewrite-11')).toBeTruthy());
    fireEvent.click(btn(container, 'approve-rewrite-11'));
    expect(container.querySelector('[role="dialog"]').textContent).toContain('SELECT 1 /*rewrite*/');
    fireEvent.click(btn(container, 'Cancel'));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(api.setRecommendationDecision).not.toHaveBeenCalled();
  });

  it('rejects and resets without a dialog, updating only the card that changed', async () => {
    const { container } = mount();
    await analyzeIt(container);
    await waitFor(() => expect(btn(container, 'reject-index-21')).toBeTruthy());
    fireEvent.click(btn(container, 'reject-index-21'));
    await waitFor(() => expect(container.querySelector('[data-testid="index-21"]').dataset.status).toBe('REJECTED'));
    expect(container.querySelector('[data-testid="rewrite-11"]').dataset.status).toBe('PROPOSED');
    fireEvent.click(btn(container, 'reset-index-21'));
    await waitFor(() => expect(container.querySelector('[data-testid="index-21"]').dataset.status).toBe('PROPOSED'));
    expect(api.setRecommendationDecision.mock.calls.map((c) => c[1])).toEqual(['REJECTED', 'PROPOSED']);
  });

  it('shows the server message when a decision is refused and keeps the old status', async () => {
    api.setRecommendationDecision.mockRejectedValue(new Error('An applied index cannot be changed.'));
    const { container } = mount();
    await analyzeIt(container);
    await waitFor(() => expect(btn(container, 'reject-index-21')).toBeTruthy());
    fireEvent.click(btn(container, 'reject-index-21'));
    await waitFor(() => expect(container.querySelector('.alert-error').textContent).toContain('An applied index cannot be changed.'));
    expect(container.querySelector('[data-testid="index-21"]').dataset.status).toBe('PROPOSED');
  });

  it('verifies equivalence only after confirming that both queries will be run, then shows the answer', async () => {
    api.verifyRewrite.mockResolvedValue({ status: 'VERIFIED' });
    const { container } = mount();
    await analyzeIt(container);
    await waitFor(() => expect(btn(container, 'verify-11')).toBeTruthy());
    fireEvent.click(btn(container, 'verify-11'));
    expect(container.querySelector('[role="dialog"]').textContent).toContain('will run both the original query and the suggested one');
    expect(api.verifyRewrite).not.toHaveBeenCalled();
    fireEvent.click(btn(container, 'Run the check'));
    await waitFor(() => expect(container.querySelector('[data-testid="rewrite-11"]').dataset.equivalence).toBe('VERIFIED'));
    expect(api.verifyRewrite).toHaveBeenCalledWith(11, true);
  });

  it('shows why a check failed, and treats 401 as a lost session', async () => {
    api.verifyRewrite.mockRejectedValue(Object.assign(new Error('Not connected.'), { status: 401 }));
    const { container } = mount();
    await analyzeIt(container);
    await waitFor(() => expect(btn(container, 'verify-11')).toBeTruthy());
    fireEvent.click(btn(container, 'verify-11'));
    fireEvent.click(btn(container, 'Run the check'));
    await waitFor(() => expect(container.querySelector('.alert-error').textContent).toContain('Not connected.'));
    expect(dropConnection).toHaveBeenCalled();
    expect(container.querySelector('[data-testid="rewrite-11"]').dataset.equivalence).toBe('UNCHECKED');
  });

  it('warns that the results belong to an earlier query once the SQL changes', async () => {
    const { container } = mount();
    await analyzeIt(container);
    expect(text(container)).not.toContain('These results are for an earlier query.');
    type(container, 'SELECT 2');
    expect(text(container)).toContain('These results are for an earlier query.');
  });
});
