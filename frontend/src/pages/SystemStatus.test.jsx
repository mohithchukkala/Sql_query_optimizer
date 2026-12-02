import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import SystemStatus from './SystemStatus.jsx';
import * as api from '../services/api.js';

vi.mock('../services/api.js', () => ({ getHealth: vi.fn() }));

const text = (c) => c.textContent;
const button = (c) => [...c.querySelectorAll('button')].find((b) => b.textContent === 'Re-check');

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('SystemStatus', () => {
  it('says it is checking, disables Re-check meanwhile, then shows the API and the metadata database', async () => {
    api.getHealth.mockResolvedValue({ api: 'ok', metadata_db: { ok: true, mysql_version: '8.0.46' } });
    const { container } = render(<SystemStatus />);
    expect(text(container)).toContain('Checking');
    expect(button(container).disabled).toBe(true);
    await waitFor(() => expect(text(container)).toContain('connected · MySQL 8.0.46'));
    expect(container.querySelector('.badge-ok').textContent).toBe('ok');
    expect(button(container).disabled).toBe(false);
  });

  it('reports an unreachable metadata database with its reason, not as connected', async () => {
    api.getHealth.mockResolvedValue({ api: 'ok', metadata_db: { ok: false, error: 'Access denied' } });
    const { container } = render(<SystemStatus />);
    await waitFor(() => expect(text(container)).toContain('unreachable (Access denied)'));
    expect(text(container)).not.toContain('connected ·');
    expect(container.querySelector('.badge-error')).toBeTruthy();
  });

  it('shows an error and no table when the API cannot be reached', async () => {
    api.getHealth.mockRejectedValue(new Error('Failed to fetch'));
    const { container } = render(<SystemStatus />);
    await waitFor(() => expect(text(container)).toContain('Cannot reach the QueryLens API: Failed to fetch'));
    expect(container.querySelector('table')).toBeNull();
  });

  it('checks again on Re-check and replaces an old error with the new answer', async () => {
    api.getHealth.mockRejectedValueOnce(new Error('down'));
    const { container } = render(<SystemStatus />);
    await waitFor(() => expect(text(container)).toContain('Cannot reach'));
    api.getHealth.mockResolvedValue({ api: 'ok', metadata_db: { ok: true, mysql_version: '8.0.46' } });
    fireEvent.click(button(container));
    await waitFor(() => expect(text(container)).toContain('MySQL 8.0.46'));
    expect(text(container)).not.toContain('Cannot reach');
    expect(api.getHealth).toHaveBeenCalledTimes(2);
  });
});
