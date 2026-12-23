import type { LayoutPoint } from './layout';

/** The map camera reports where the robot is, not where it has been, so the card remembers the way itself. */
export interface Trail {
  cleaningTime: number;
  points: LayoutPoint[];
}

const MIN_STEP_MM = 40;
const MAX_POINTS = 4000;

const storageKey = (entityId: string) => `dreame-vacuum-card:trail:${entityId}`;

export function extendTrail(trail: Trail | null, x: number, y: number, cleaningTime: number): Trail {
  // The cleaning time only falls when a new cleaning starts.
  if (!trail || cleaningTime < trail.cleaningTime) return { cleaningTime, points: [[x, y]] };
  const last = trail.points[trail.points.length - 1];
  if (last && Math.hypot(x - last[0], y - last[1]) < MIN_STEP_MM) {
    return cleaningTime === trail.cleaningTime ? trail : { ...trail, cleaningTime };
  }
  return { cleaningTime, points: [...trail.points, [x, y] as LayoutPoint].slice(-MAX_POINTS) };
}

export function loadTrail(entityId: string): Trail | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey(entityId)) ?? 'null') as Trail | null;
    const valid =
      saved !== null &&
      Number.isFinite(saved.cleaningTime) &&
      Array.isArray(saved.points) &&
      saved.points.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite));
    return valid ? saved : null;
  } catch {
    return null;
  }
}

export function saveTrail(entityId: string, trail: Trail | null): void {
  try {
    if (trail) sessionStorage.setItem(storageKey(entityId), JSON.stringify(trail));
    else sessionStorage.removeItem(storageKey(entityId));
  } catch {
    // sessionStorage not available
  }
}
