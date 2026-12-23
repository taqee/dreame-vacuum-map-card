import { describe, expect, it } from 'vitest';
import { extendTrail } from '../trail';

describe('extendTrail', () => {
  it('starts at the robot and grows as it moves', () => {
    const start = extendTrail(null, 0, 0, 0);
    expect(start.points).toEqual([[0, 0]]);
    expect(extendTrail(start, 100, 0, 1).points).toEqual([
      [0, 0],
      [100, 0],
    ]);
  });

  it('ignores a robot that stands still', () => {
    const start = extendTrail(null, 0, 0, 3);
    expect(extendTrail(start, 10, 10, 3)).toBe(start);
    expect(extendTrail(start, 10, 10, 4)).toEqual({ cleaningTime: 4, points: [[0, 0]] });
  });

  it('starts over when the cleaning time falls, as in a new cleaning', () => {
    const old = extendTrail(extendTrail(null, 0, 0, 20), 500, 0, 21);
    expect(extendTrail(old, 900, 0, 0)).toEqual({ cleaningTime: 0, points: [[900, 0]] });
  });

  it('stays bounded', () => {
    let trail = extendTrail(null, 0, 0, 0);
    for (let i = 1; i <= 4100; i += 1) trail = extendTrail(trail, i * 100, 0, 0);
    expect(trail.points).toHaveLength(4000);
    expect(trail.points[3999]).toEqual([410_000, 0]);
  });
});
