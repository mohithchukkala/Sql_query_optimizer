import { useMemo, useState } from 'react';

const PAGE_SIZE = 100;

function compare(a, b) {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb) && a !== '' && b !== '') return na - nb;
  return String(a).localeCompare(String(b));
}

/** Sortable (click a header), filterable (text box), paged table for query results. */
export default function DataTable({ columns, rows }) {
  const [sort, setSort] = useState({ col: null, dir: 1 });
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let out = q ? rows.filter((r) => r.some((v) => String(v ?? 'NULL').toLowerCase().includes(q))) : rows;
    if (sort.col !== null) out = [...out].sort((x, y) => sort.dir * compare(x[sort.col], y[sort.col]));
    return out;
  }, [rows, filter, sort]);

  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const slice = visible.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  const toggleSort = (i) => setSort((s) => (s.col === i ? { col: i, dir: -s.dir } : { col: i, dir: 1 }));

  return (
    <div>
      <div className="table-tools">
        <input
          className="filter-input"
          placeholder="Filter rows…"
          value={filter}
          onChange={(e) => { setFilter(e.target.value); setPage(0); }}
          aria-label="Filter rows"
        />
        <span className="muted small">{visible.length.toLocaleString()} of {rows.length.toLocaleString()} rows</span>
      </div>
      <div className="table-wrap result-wrap">
        <table className="table">
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th key={`${c}-${i}`} className="sortable" onClick={() => toggleSort(i)} title="Click to sort">
                  {c}{sort.col === i ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slice.map((r, ri) => (
              <tr key={ri}>
                {r.map((v, ci) => (
                  <td key={ci}>{v === null ? <span className="null-cell">NULL</span> : String(v)}</td>
                ))}
              </tr>
            ))}
            {slice.length === 0 && (
              <tr><td colSpan={columns.length} className="muted">No rows match.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="pager">
          <button className="btn" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
          <span className="muted small">Page {current + 1} of {pages}</span>
          <button className="btn" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}
