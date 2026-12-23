import { describe, expect, it } from 'vitest';
import type { Room } from '@/types/homeassistant';
import { validateConfig } from '@/utils/typeGuards';
import {
  homeLayoutSchema,
  insideOutline,
  layoutMatchesMap,
  parseShapes,
  roomAt,
  withDrawnOutlines,
  type HomeLayout,
} from '../layout';

// Two rooms side by side, the right one with a slanted wall
const layout: HomeLayout = {
  map_id: 7,
  rooms: {
    '1': {
      outline: [
        [0, 0],
        [3000, 0],
        [3000, 4000],
        [0, 4000],
      ],
    },
    '2': {
      outline: [
        [3000, 0],
        [6000, 0],
        [3000, 4000],
      ],
    },
  },
};
const rooms: Room[] = [
  { id: 1, name: 'Study', x: 1500, y: 2000 },
  { id: 2, name: 'Hall', x0: 3000, y0: 0, x1: 5000, y1: 2000 },
];

describe('roomAt', () => {
  it('finds the drawn room under a point, slanted walls included', () => {
    expect(roomAt(layout, 1000, 1000)).toBe(1);
    expect(roomAt(layout, 3500, 500)).toBe(2);
    expect(roomAt(layout, 5500, 3500)).toBeNull();
    expect(insideOutline(-1, 10, layout.rooms['1'].outline)).toBe(false);
  });
});

describe('layoutMatchesMap', () => {
  it('accepts the map the home was drawn for', () => {
    expect(layoutMatchesMap(layout, rooms, 7)).toBe(true);
    expect(layoutMatchesMap(layout, rooms, null)).toBe(true);
  });

  it('ignores rooms hidden on the robot', () => {
    expect(layoutMatchesMap(layout, [...rooms, { id: 9, name: 'Loft', visibility: 'Hidden' }], 7)).toBe(true);
  });

  it.each([
    ['another map', rooms, 8],
    ['no rooms', [], 7],
    ['a room that was merged', rooms.slice(0, 1), 7],
    ['a room that was added', [...rooms, { id: 3, name: 'New' }], 7],
    [
      'swapped room ids',
      [
        { ...rooms[0], id: 2 },
        { ...rooms[1], id: 1 },
      ],
      7,
    ],
  ])('rejects %s', (_, given, mapId) => {
    expect(layoutMatchesMap(layout, given, mapId)).toBe(false);
  });
});

describe('withDrawnOutlines', () => {
  it('gives the drawn outline to its room and leaves others alone', () => {
    const other: Room = { id: 9, name: 'Loft' };
    const [first, last] = withDrawnOutlines(layout, [rooms[0], other]);
    expect(first.rings?.[0]).toHaveLength(4);
    expect(first.rings?.[0][1]).toEqual({ x: 3000, y: 0 });
    expect(last).toBe(other);
  });
});

describe('parseShapes', () => {
  const corners = [
    [0, 1],
    [2, 1],
    [2, 3],
    [0, 3],
  ];

  it('reads corner lists and objects', () => {
    expect(parseShapes([corners.flat()], 4)).toEqual([corners]);
    expect(parseShapes([{ x0: 0, y0: 1, x1: 2, y1: 1, x2: 2, y2: 3, x3: 0, y3: 3 }], 4)).toEqual([corners]);
    expect(parseShapes([[0, 1, 2, 1]], 2)).toEqual([corners.slice(0, 2)]);
  });

  it('skips what it cannot read', () => {
    expect(parseShapes(undefined, 4)).toEqual([]);
    expect(parseShapes([null, 'x', [1, 2], { x0: 1 }], 4)).toEqual([]);
  });
});

describe('home_3d option', () => {
  const config = { type: 'custom:dreame-vacuum-map-card', entity: 'vacuum.test' };

  it('is optional and accepts a full layout', () => {
    expect(validateConfig(config).valid).toBe(true);
    const home_3d = {
      ...layout,
      walls: [{ from: [0, 0], to: [3000, 0], openings: [[0.2, 0.4]] }],
      doors: [{ from: [600, 0], to: [600, 800] }],
      furniture: [{ type: 'sofa', at: [1500, 500], turn: 180, size: [2000, 900] }],
    };
    expect(validateConfig({ ...config, home_3d }).valid).toBe(true);
  });

  it('rejects mistakes', () => {
    expect(homeLayoutSchema.safeParse({ rooms: {} }).success).toBe(false);
    expect(homeLayoutSchema.safeParse({ rooms: { hall: layout.rooms['1'] } }).success).toBe(false);
    expect(homeLayoutSchema.safeParse({ ...layout, furniture: [{ type: 'piano', at: [0, 0] }] }).success).toBe(false);
  });
});
