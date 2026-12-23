import { z } from 'zod';
import type { Room } from '@/types/homeassistant';

/**
 * The home drawn by the user, given in the card's `home_3d` option.
 * Every point is [x, y] in the robot's own coordinates (millimetres), the same ones the map camera uses.
 */
const pointSchema = z.tuple([z.number(), z.number()]);
const lengthSchema = z.number().positive().max(20_000);

export const FURNITURE_TYPES = [
  'double_bed',
  'single_bed',
  'wardrobe',
  'nightstand',
  'dresser',
  'sofa',
  'sofa_2',
  'armchair',
  'corner_sofa',
  'coffee_table',
  'tv',
  'dining_table',
  'round_table',
  'chair',
  'desk',
  'shelf',
  'fridge',
  'freezer',
  'counter',
  'stove',
  'sink',
  'washer',
  'cabinet',
  'air_conditioner',
  'rug',
  'plant',
] as const;

export type FurnitureType = (typeof FURNITURE_TYPES)[number];

export const homeLayoutSchema = z.object({
  /** Saved map this home belongs to. The robot's own picture is shown on every other map. */
  map_id: z.number().int().optional(),
  rooms: z
    .record(
      z.string().regex(/^\d+$/, 'Expected the segment id of a room'),
      z.object({
        outline: z.array(pointSchema).min(3),
        color: z.string().optional(),
        label: pointSchema.optional(),
      })
    )
    .refine((rooms) => Object.keys(rooms).length > 0, 'At least one room is needed'),
  walls: z
    .array(
      z.object({
        from: pointSchema,
        to: pointSchema,
        /** Doorways as [start, end] along the wall, 0 to 1. */
        openings: z
          .array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).refine(([a, b]) => a < b, 'start < end'))
          .optional(),
      })
    )
    .optional(),
  /** Open door leaves, from the hinge to the free end. */
  doors: z.array(z.object({ from: pointSchema, to: pointSchema })).optional(),
  furniture: z
    .array(
      z.object({
        type: z.enum(FURNITURE_TYPES),
        at: pointSchema,
        /** Degrees, counter-clockwise. 0 faces down on the map (-y), 90 faces right (+x). */
        turn: z.number().optional(),
        /** [width, depth] in millimetres. */
        size: z.tuple([lengthSchema, lengthSchema]).optional(),
      })
    )
    .optional(),
});

export type HomeLayout = z.infer<typeof homeLayoutSchema>;
export type LayoutPoint = [number, number];

export function insideOutline(x: number, y: number, outline: readonly LayoutPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i, i += 1) {
    const [x1, y1] = outline[i];
    const [x2, y2] = outline[j];
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}

/** Segment id of the drawn room at a point, or null outside the home. */
export function roomAt(layout: HomeLayout, x: number, y: number): number | null {
  const hit = Object.entries(layout.rooms).find(([, room]) => insideOutline(x, y, room.outline));
  return hit ? Number(hit[0]) : null;
}

/**
 * Whether the drawn home still describes the robot's map. A room id sent to the robot must mean the room that
 * was tapped, so after a new map, or rooms that were split, merged or renumbered, the drawing is not used.
 */
export function layoutMatchesMap(layout: HomeLayout, rooms: readonly Room[], mapId: number | null): boolean {
  if (layout.map_id !== undefined && mapId !== null && layout.map_id !== mapId) return false;
  const visible = rooms.filter((room) => room.visibility !== 'Hidden');
  if (visible.length !== Object.keys(layout.rooms).length) return false;
  return visible.every((room) => {
    if (!layout.rooms[String(room.id)]) return false;
    const x = room.x ?? (room.x0 !== undefined && room.x1 !== undefined ? (room.x0 + room.x1) / 2 : undefined);
    const y = room.y ?? (room.y0 !== undefined && room.y1 !== undefined ? (room.y0 + room.y1) / 2 : undefined);
    return x === undefined || y === undefined || roomAt(layout, x, y) === room.id;
  });
}

/** The robot's rooms with the drawn outlines, so that a tap on the flat map follows the drawing. */
export function withDrawnOutlines(layout: HomeLayout, rooms: readonly Room[]): Room[] {
  return rooms.map((room) => {
    const drawn = layout.rooms[String(room.id)];
    return drawn ? { ...room, rings: [drawn.outline.map(([x, y]) => ({ x, y }))] } : room;
  });
}

/**
 * Shapes from the map camera with the given number of corners (4 for an area, 2 for a line). The integration
 * gives them as corner lists [x0, y0, x1, y1, ...] or as objects with x0, y0, x1, y1, ...
 */
export function parseShapes(value: unknown, corners: number): LayoutPoint[][] {
  if (!Array.isArray(value)) return [];
  const indexes = Array.from({ length: corners }, (_, i) => i);
  return value.flatMap((shape: unknown) => {
    if (typeof shape !== 'object' || shape === null) return [];
    const fields = shape as Record<string, unknown>;
    const numbers = Array.isArray(shape) ? shape.flat() : indexes.flatMap((i) => [fields[`x${i}`], fields[`y${i}`]]);
    if (numbers.length !== corners * 2 || !numbers.every((n) => typeof n === 'number' && Number.isFinite(n))) return [];
    return [indexes.map((i): LayoutPoint => [numbers[i * 2] as number, numbers[i * 2 + 1] as number])];
  });
}
