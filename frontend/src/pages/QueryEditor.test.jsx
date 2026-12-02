import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import QueryEditor from './QueryEditor.jsx';
import * as api from '../services/api.js';

vi.mock('../services/api.js', () => ({
  executeSql: vi.fn(), getCurrentConnection: vi.fn(), getDatabases: vi.fn(), getLimits: vi.fn(), getTableDetail: vi.fn(),
  getTables: vi.fn(), getToken: vi.fn(), parseSql: vi.fn(), setToken: vi.fn(),
}));
// CodeMirror needs a real layout engine; a plain textarea exercises the same props.
vi.mock('../components/SqlEditor.jsx', () => ({
  default: ({ value, onChange, onRun }) => (
    <textarea data-testid="sql" value={value} onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => { if (e.ctrlKey && e.key === 'Enter') onRun(); }} />
  ),
}));

const parsedOk = (o = {}) => ({ ok: true, syntax_errors: [], validation: { executable: true, problems: [], warnings: [] }, parsed: null, ...o });
const executed = (o = {}) => ({
  row_count: 2, elapsed_ms: 12.34, elapsed_note: 'wall-clock', database: 'querylens_demo', truncated: false,
  limits: { max_rows: 1000, timeout_seconds: 10 }, columns: ['id'], rows: [[1], [2]], ...o,
});
const info = { session_token: 't', database: 'querylens_demo', username: 'u', host: 'h', port: 3306 };

const mount = () => render(<MemoryRouter><QueryEditor /></MemoryRouter>);
const text = (c) => c.textContent;
const btn = (c, label) => [...c.querySelectorAll('button')].find((b) => b.textContent === label);
const type = (c, value) => fireEvent.change(c.querySelector('[data-testid="sql"]'), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  api.getToken.mockReturnValue(null);
  api.getLimits.mockResolvedValue({ max_rows: 1000, timeout_seconds: 10 });
  api.getDatabases.mockResolvedValue(['querylens_demo']);
  api.getTables.mockResolvedValue([]);
  api.parseSql.mockResolvedValue(parsedOk());
});
afterEach(cleanup);

function connected() {
  api.getToken.mockReturnValue('t');
  api.getCurrentConnection.mockResolvedValue(info);
}

describe('QueryEditor', () => {
  it('shows the safety limits and, without a connection, says Analyze works but Execute needs one', async () => {
    const { container } = mount();
    await waitFor(() => expect(text(container)).toContain('read-only SELECT · 10s timeout · max 1,000 rows'));
    expect(text(container)).toContain('Not connected.');
    expect(container.querySelector('select').disabled).toBe(true);
  });

  it('keeps Execute and Analyze off for an empty editor', () => {
    const { container } = mount();
    expect(btn(container, 'Execute').disabled).toBe(true);
    expect(btn(container, 'Analyze').disabled).toBe(true);
    type(container, 'SELECT 1');
    expect(btn(container, 'Execute').disabled).toBe(false);
  });

  it('refuses to execute while not connected and never calls the execute endpoint', async () => {
    const { container } = mount();
    type(container, 'SELECT 1');
    fireEvent.click(btn(container, 'Execute'));
    await waitFor(() => expect(container.querySelector('.alert-error').textContent).toContain('Connect to a database first'));
    expect(api.executeSql).not.toHaveBeenCalled();
  });

  it('shows the line and column of a syntax error and does not execute', async () => {
    connected();
    api.parseSql.mockResolvedValue({ ok: false, syntax_errors: [{ line: 1, col: 8, message: 'Expected FROM' }], validation: null, parsed: null });
    const { container } = mount();
    await waitFor(() => expect(api.getDatabases).toHaveBeenCalled());
    type(container, 'SELECT * FRM t');
    fireEvent.click(btn(container, 'Execute'));
    await waitFor(() => expect(text(container)).toContain('Line 1, column 8: Expected FROM'));
    expect(api.executeSql).not.toHaveBeenCalled();
  });

  it('lists why a statement cannot be executed and does not send it', async () => {
    connected();
    api.parseSql.mockResolvedValue(parsedOk({ validation: { executable: false, problems: ['Only SELECT statements can be run.'], warnings: [] } }));
    const { container } = mount();
    await waitFor(() => expect(api.getDatabases).toHaveBeenCalled());
    type(container, 'DELETE FROM t');
    fireEvent.click(btn(container, 'Execute'));
    await waitFor(() => expect(text(container)).toContain('This statement cannot be executed'));
    expect(text(container)).toContain('Only SELECT statements can be run.');
    expect(api.executeSql).not.toHaveBeenCalled();
  });

  it('runs a valid SELECT on the chosen database and shows rows, time and database', async () => {
    connected();
    api.executeSql.mockResolvedValue(executed());
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('select').disabled).toBe(false));
    type(container, 'SELECT id FROM t');
    fireEvent.click(btn(container, 'Execute'));
    await waitFor(() => expect(text(container)).toContain('rows returned'));
    expect(api.executeSql).toHaveBeenCalledWith('SELECT id FROM t', 'querylens_demo');
    expect(text(container)).toContain('12.3 ms');
    expect(text(container)).toContain('not the optimizer');
  });

  it('warns when the result was cut at the row limit', async () => {
    connected();
    api.executeSql.mockResolvedValue(executed({ truncated: true }));
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('select').disabled).toBe(false));
    type(container, 'SELECT id FROM t');
    fireEvent.click(btn(container, 'Execute'));
    await waitFor(() => expect(text(container)).toContain('Showing the first 1,000 rows'));
  });

  it('shows the server reason for a failed query and treats a 401 as a lost session', async () => {
    connected();
    api.executeSql.mockRejectedValue(Object.assign(new Error('Not connected. Connect to a database first.'), { status: 401 }));
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('select').disabled).toBe(false));
    type(container, 'SELECT 1');
    fireEvent.click(btn(container, 'Execute'));
    await waitFor(() => expect(container.querySelector('.alert-error').textContent).toContain('Not connected'));
    expect(api.setToken).toHaveBeenCalledWith(null);
    expect(text(container)).toContain('Not connected.'); // the banner is back
  });

  it('analyzes without running', async () => {
    const { container } = mount();
    type(container, 'SELECT 1');
    fireEvent.click(btn(container, 'Analyze'));
    await waitFor(() => expect(api.parseSql).toHaveBeenCalledWith('SELECT 1'));
    expect(api.executeSql).not.toHaveBeenCalled();
  });

  it('loads an example, runs on Ctrl+Enter, and clears everything', async () => {
    connected();
    api.executeSql.mockResolvedValue(executed());
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('select').disabled).toBe(false));
    const examples = container.querySelectorAll('select')[1];
    fireEvent.change(examples, { target: { value: '0' } });
    expect(container.querySelector('[data-testid="sql"]').value).toContain('SELECT * FROM employees WHERE department_id = 10');
    fireEvent.keyDown(container.querySelector('[data-testid="sql"]'), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(api.executeSql).toHaveBeenCalled());
    await waitFor(() => expect(text(container)).toContain('rows returned'));
    fireEvent.click(btn(container, 'Clear'));
    expect(container.querySelector('[data-testid="sql"]').value).toBe('');
    expect(text(container)).not.toContain('rows returned');
  });

  it('keeps the query text when the user leaves and comes back', () => {
    const first = mount();
    type(first.container, 'SELECT remembered');
    cleanup();
    const second = mount();
    expect(second.container.querySelector('[data-testid="sql"]').value).toBe('SELECT remembered');
  });
});
