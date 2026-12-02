import { useEffect } from 'react';

/** Modal confirmation. Escape or the overlay cancels; nothing happens until Confirm is clicked. */
export default function ConfirmDialog({ title, children, confirmLabel = 'Confirm', onConfirm, onCancel, busy = false }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2 className="modal-title">{title}</h2>
        <div className="modal-body">{children}</div>
        <div className="btn-row modal-actions">
          <button className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={onConfirm} disabled={busy} autoFocus>
            {busy ? 'Running…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
