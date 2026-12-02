import { useMemo, useRef } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { MySQL, sql } from '@codemirror/lang-sql';
import { Prec } from '@codemirror/state';
import { keymap } from '@codemirror/view';

/**
 * SQL editor with MySQL highlighting and autocomplete for the connected database's tables and columns.
 * Ctrl/Cmd+Enter runs `onRun`.
 */
export default function SqlEditor({ value, onChange, onRun, schema }) {
  const runRef = useRef(onRun);
  runRef.current = onRun;

  const extensions = useMemo(
    () => [
      sql({ dialect: MySQL, schema, upperCaseKeywords: true }),
      Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => { runRef.current?.(); return true; } }])),
    ],
    [schema]
  );

  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      extensions={extensions}
      height="220px"
      basicSetup={{ lineNumbers: true, autocompletion: true, foldGutter: false }}
      placeholder="SELECT * FROM employees WHERE department_id = 10"
      className="sql-editor"
    />
  );
}
