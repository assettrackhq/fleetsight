// A value held still until it stops changing: a search field asks the install for the settled text,
// not for every letter typed on the way.
import { useEffect, useState } from 'react';

export function useDebounced<T>(value: T, waitMs: number): T {
  const [held, setHeld] = useState(value);
  useEffect(() => {
    if (value === held) return;
    const timer = setTimeout(() => setHeld(value), waitMs);
    return () => clearTimeout(timer);
  }, [value, held, waitMs]);
  return held;
}
