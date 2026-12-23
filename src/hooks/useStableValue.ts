import { useState } from 'react';

/**
 * Keeps the previous object while a new one has the same contents. Home Assistant hands over new attribute
 * objects with every state, and work that depends on them should only be repeated when something changed.
 */
export function useStableValue<T>(value: T): T {
  const [stable, setStable] = useState(value);
  if (stable === value || JSON.stringify(stable) === JSON.stringify(value)) return stable;
  setStable(value);
  return value;
}
