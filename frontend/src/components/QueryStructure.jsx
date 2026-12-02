function Row({ label, children }) {
  return (
    <tr>
      <th className="struct-label">{label}</th>
      <td>{children}</td>
    </tr>
  );
}

const none = <span className="muted">none</span>;

/** Shows what SQLGlot found in the query. All values come from the backend parse result. */
export default function QueryStructure({ parsed }) {
  if (!parsed) return null;
  return (
    <table className="table struct-table">
      <tbody>
        <Row label="Statement type">
          <span className="badge badge-ok">{parsed.statement_type}</span>
          {parsed.set_operation && <span className="badge badge-warn">{parsed.set_operation}</span>}
        </Row>
        <Row label="Tables">
          {parsed.tables.length === 0 ? none : parsed.tables.map((t, i) => (
            <span key={i} className="chip">
              {t.database ? `${t.database}.` : ''}{t.name}{t.alias ? ` AS ${t.alias}` : ''}
            </span>
          ))}
        </Row>
        <Row label="Selected columns">
          {parsed.select_star && <span className="badge badge-warn">SELECT *</span>}{' '}
          {parsed.columns.map((c, i) => <code key={i} className="chip">{c}</code>)}
        </Row>
        <Row label="WHERE conditions">
          {parsed.where.length === 0 ? none : (
            <ul className="plain-list">
              {parsed.where.map((c, i) => (
                <li key={i}>
                  <code>{c.sql}</code>
                  {c.functions_on_columns.length > 0 && (
                    <span className="badge badge-warn" title="A function around a column usually prevents index use">
                      function on column: {c.functions_on_columns.join(', ')}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {parsed.where_has_or && <p className="muted small">Contains OR: each branch may need its own index.</p>}
        </Row>
        <Row label="JOINs">
          {parsed.joins.length === 0 ? none : (
            <ul className="plain-list">
              {parsed.joins.map((j, i) => (
                <li key={i}>
                  <strong>{j.kind}</strong> <code>{j.table}</code>
                  {j.condition ? <> ON <code>{j.condition}</code></> : <span className="badge badge-warn">no join condition</span>}
                  {j.scope === 'subquery' && <span className="muted small"> (inside a subquery)</span>}
                </li>
              ))}
            </ul>
          )}
        </Row>
        <Row label="GROUP BY">{parsed.group_by.length ? parsed.group_by.map((g, i) => <code key={i} className="chip">{g}</code>) : none}
          {parsed.having && <p className="small">HAVING <code>{parsed.having}</code></p>}
        </Row>
        <Row label="ORDER BY">
          {parsed.order_by.length ? parsed.order_by.map((o, i) => (
            <code key={i} className="chip">{o.expression} {o.descending ? 'DESC' : 'ASC'}</code>
          )) : none}
        </Row>
        <Row label="Aggregates">{parsed.aggregates.length ? parsed.aggregates.map((a) => <code key={a} className="chip">{a}</code>) : none}</Row>
        <Row label="LIMIT">{parsed.limit ?? none}</Row>
        <Row label="Subqueries">
          {parsed.subqueries.length === 0 ? none : (
            <ul className="plain-list">
              {parsed.subqueries.map((s, i) => (
                <li key={i}>
                  <strong>{s.location}</strong>{s.correlated && <span className="badge badge-warn">correlated</span>}
                  <pre className="sql-snippet">{s.sql}</pre>
                </li>
              ))}
            </ul>
          )}
        </Row>
      </tbody>
    </table>
  );
}
