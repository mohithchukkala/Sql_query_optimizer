import { useEffect, useState } from 'react';

// Keeps small per-tab UI state (editor text, chosen database) across page navigation.
export function usePersistentState(key, initial) {
  const [value, setValue] = useState(() => {
    try {
      const stored = sessionStorage.getItem(key);
      return stored === null ? initial : JSON.parse(stored);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch { /* storage unavailable: state just stays in memory */ }
  }, [key, value]);
  return [value, setValue];
}
