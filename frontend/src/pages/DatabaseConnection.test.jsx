import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import DatabaseConnection from './DatabaseConnection.jsx';
import * as api from '../services/api.js';

vi.mock('../services/api.js', () => ({
  connect: vi.fn(), disconnect: vi.fn(), getCurrentConnection: vi.fn(), getDatabases: vi.fn(), getTableDetail: vi.fn(),
  getTables: vi.fn(), getToken: vi.fn(), setToken: vi.fn(), testConnection: vi.fn(),
}));

const PASSWORD = 'p-a-s-s-test-value';
const info = (o = {}) => ({
  session_token: 'tok-1', host: '127.0.0.1', port: 3306, username: 'querylens_dev', database: 'querylens_demo',
  server_version: '8.0.46', supports_explain_analyze: true, connection_id: 5, ...o,
});
const tables = [{ name: 'students', estimated_rows: 20050, data_bytes: 3145728, index_bytes: 2048 }];
const detail = (o = {}) => ({
  database: 'querylens_demo', name: 'students',
  columns: [{ name: 'student_id', data_type: 'int', nullable: false, key: 'PRI', default: null, extra: 'auto_increment' }],
  indexes: [{ name: 'PRIMARY', columns: ['student_id'], unique: true, index_type: 'BTREE', cardinality: 20050 }],
  ...o,
});

const inputs = (c) => [...c.querySelectorAll('input')];
const btn = (c, label) => [...c.querySelectorAll('button')].find((b) => b.textContent === label);
const text = (c) => c.textContent;
function fill(c, { username = 'querylens_dev', password = PASSWORD, database = '' } = {}) {
  const [, , user, pass, db] = inputs(c);
  fireEvent.change(user, { target: { value: username } });
  fireEvent.change(pass, { target: { value: password } });
  fireEvent.change(db, { target: { value: database } });
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getToken.mockReturnValue(null);
  api.getDatabases.mockResolvedValue(['information_schema_x', 'querylens_demo']);
  api.getTables.mockResolvedValue(tables);
  api.getTableDetail.mockResolvedValue(detail());
});
afterEach(cleanup);

describe('DatabaseConnection', () => {
  it('shows the form with safe defaults and keeps both buttons off until there is a username', () => {
    const { container } = render(<DatabaseConnection />);
    const [host, port, user, pass] = inputs(container);
    expect(host.value).toBe('127.0.0.1');
    expect(port.value).toBe('3306');
    expect(pass.type).toBe('password');
    expect(btn(container, 'Connect').disabled).toBe(true);
    expect(btn(container, 'Test connection').disabled).toBe(true);
    fireEvent.change(user, { target: { value: 'u' } });
    expect(btn(container, 'Connect').disabled).toBe(false);
    expect(text(container)).toContain('never stored or returned');
  });

  it('tests a connection without connecting, and sends no database when the field is blank', async () => {
    api.testConnection.mockResolvedValue({ ok: true, message: 'Connection successful. MySQL 8.0.46' });
    const { container } = render(<DatabaseConnection />);
    fill(container);
    fireEvent.click(btn(container, 'Test connection'));
    await waitFor(() => expect(text(container)).toContain('Connection successful. MySQL 8.0.46'));
    expect(api.testConnection.mock.calls[0][0]).toMatchObject({ username: 'querylens_dev', database: null, port: 3306 });
    expect(api.connect).not.toHaveBeenCalled();
    expect(container.querySelector('.alert-ok')).toBeTruthy();
  });

  it('shows a failed test as an error, not as success', async () => {
    api.testConnection.mockResolvedValue({ ok: false, message: 'Access denied for user' });
    const { container } = render(<DatabaseConnection />);
    fill(container);
    fireEvent.click(btn(container, 'Test connection'));
    await waitFor(() => expect(container.querySelector('.alert-error').textContent).toContain('Access denied'));
    expect(container.querySelector('.alert-ok')).toBeNull();
  });

  it('connects, stores only the session token, never shows the password, and loads databases and tables', async () => {
    api.connect.mockResolvedValue(info());
    const { container } = render(<DatabaseConnection />);
    fill(container, { database: 'querylens_demo' });
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(text(container)).toContain('Connected to MySQL 8.0.46 as querylens_dev.'));
    expect(api.connect.mock.calls[0][0]).toMatchObject({ database: 'querylens_demo' });
    expect(api.setToken).toHaveBeenCalledWith('tok-1');
    await waitFor(() => expect(text(container)).toContain('Tables in querylens_demo'));
    expect(api.getTables).toHaveBeenCalledWith('querylens_demo');
    expect(text(container)).toContain('20,050');
    expect(text(container)).toContain('3.0 MB');
    expect(text(container)).toContain('Row counts are the storage engine');
    expect(container.querySelector('form')).toBeNull(); // the credential form is gone
    expect(container.innerHTML).not.toContain(PASSWORD);
  });

  it('keeps the form and shows the reason when connecting fails', async () => {
    api.connect.mockRejectedValue(new Error('Access denied for user'));
    const { container } = render(<DatabaseConnection />);
    fill(container);
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(container.querySelector('.alert-error').textContent).toContain('Access denied'));
    expect(container.querySelector('form')).toBeTruthy();
    expect(api.setToken).not.toHaveBeenCalled();
    expect(container.innerHTML).not.toContain('Connected</span>');
  });

  it('warns when the server cannot run EXPLAIN ANALYZE', async () => {
    api.connect.mockResolvedValue(info({ supports_explain_analyze: false }));
    const { container } = render(<DatabaseConnection />);
    fill(container);
    fireEvent.submit(container.querySelector('form'));
    await waitFor(() => expect(text(container)).toContain('EXPLAIN ANALYZE unavailable'));
  });

  it('restores a live session after a refresh and drops a stale token quietly', async () => {
    api.getToken.mockReturnValue('tok-1');
    api.getCurrentConnection.mockResolvedValue(info());
    const first = render(<DatabaseConnection />);
    await waitFor(() => expect(text(first.container)).toContain('querylens_dev@127.0.0.1:3306'));
    cleanup();

    api.getCurrentConnection.mockRejectedValue(new Error('Not connected'));
    const second = render(<DatabaseConnection />);
    await waitFor(() => expect(api.setToken).toHaveBeenCalledWith(null));
    expect(second.container.querySelector('form')).toBeTruthy();
    expect(second.container.querySelector('.alert-error')).toBeNull();
  });

  it('opens a table and shows its columns and indexes', async () => {
    api.getToken.mockReturnValue('tok-1');
    api.getCurrentConnection.mockResolvedValue(info());
    const { container } = render(<DatabaseConnection />);
    await waitFor(() => expect(container.querySelector('tbody .link-btn')).toBeTruthy());
    fireEvent.click(container.querySelector('tbody .link-btn'));
    await waitFor(() => expect(text(container)).toContain('Structure of querylens_demo.students'));
    expect(api.getTableDetail).toHaveBeenCalledWith('querylens_demo', 'students');
    expect(text(container)).toContain('auto_increment');
    expect(text(container)).toContain('PRIMARY');
  });

  it('says plainly when a table has no indexes, and when a database has no tables', async () => {
    api.getToken.mockReturnValue('tok-1');
    api.getCurrentConnection.mockResolvedValue(info());
    api.getTableDetail.mockResolvedValue(detail({ indexes: [] }));
    const { container } = render(<DatabaseConnection />);
    await waitFor(() => expect(container.querySelector('tbody .link-btn')).toBeTruthy());
    fireEvent.click(container.querySelector('tbody .link-btn'));
    await waitFor(() => expect(text(container)).toContain('No indexes on this table.'));

    api.getTables.mockResolvedValue([]);
    fireEvent.click(btn(container, 'information_schema_x'));
    await waitFor(() => expect(text(container)).toContain('This database has no tables.'));
  });

  it('shows a schema error instead of an empty table list', async () => {
    api.getToken.mockReturnValue('tok-1');
    api.getCurrentConnection.mockResolvedValue(info());
    api.getTables.mockRejectedValue(new Error('Could not list tables.'));
    const { container } = render(<DatabaseConnection />);
    await waitFor(() => expect(container.querySelector('.alert-error').textContent).toContain('Could not list tables.'));
  });

  it('disconnects: asks the server, forgets the token and returns to the form, even if the token was already invalid', async () => {
    api.getToken.mockReturnValue('tok-1');
    api.getCurrentConnection.mockResolvedValue(info());
    api.disconnect.mockRejectedValue(new Error('already gone'));
    const { container } = render(<DatabaseConnection />);
    await waitFor(() => expect(btn(container, 'Disconnect')).toBeTruthy());
    fireEvent.click(btn(container, 'Disconnect'));
    await waitFor(() => expect(text(container)).toContain('Disconnected.'));
    expect(api.setToken).toHaveBeenCalledWith(null);
    expect(container.querySelector('form')).toBeTruthy();
    expect(text(container)).not.toContain('Tables in');
  });
});
