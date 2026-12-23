import { useEffect, useEffectEvent, useImperativeHandle, useRef, type CSSProperties, type Ref } from 'react';
import type { HassEntity, Room, VacuumPosition } from '@/types/homeassistant';
import { FLAT_VIEW_MARGIN, HomeScene, type PictureOnMap, type RobotPose } from '@/home/HomeScene';
import { parseShapes, type HomeLayout, type LayoutPoint } from '@/home/layout';
import { extendTrail, loadTrail, saveTrail } from '@/home/trail';
import { useStableValue } from '@/hooks';
import { logger } from '@/utils/logger';
import type { PictureRect } from '@/utils/zoneConverter';

export interface HomeMapHandle {
  zoomBy: (factor: number) => void;
  resetView: () => void;
}

interface HomeMapProps {
  ref?: Ref<HomeMapHandle>;
  layout: HomeLayout;
  mapEntity: HassEntity;
  vacuumEntityId: string;
  rooms: Room[];
  selectedRooms: readonly number[];
  /** Given for the flat view, which lies exactly on the robot's own picture. */
  flat?: { picture: PictureOnMap; frame: PictureRect };
  isLocked: boolean;
  isRunning: boolean;
  cleaningTime: number;
  labelScale?: number;
  onRoomTap: (roomId: number) => void;
  onUnavailable: () => void;
}

function toPose(position: VacuumPosition | undefined): RobotPose | null {
  if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.y)) return null;
  return { x: position.x, y: position.y, a: Number.isFinite(position.a) ? position.a : 0 };
}

function labelPoint(layout: HomeLayout, room: Room): LayoutPoint | null {
  const drawn = layout.rooms[String(room.id)];
  if (!drawn) return null;
  if (drawn.label) return drawn.label;
  if (room.x !== undefined && room.y !== undefined) return [room.x, room.y];
  const [x, y] = drawn.outline.reduce(([a, b], point) => [a + point[0], b + point[1]], [0, 0]);
  return [x / drawn.outline.length, y / drawn.outline.length];
}

function frameStyle({ left, top, width, height }: PictureRect): CSSProperties {
  const zoom = 1 + 2 * FLAT_VIEW_MARGIN;
  return {
    left: left - width * FLAT_VIEW_MARGIN,
    top: top - height * FLAT_VIEW_MARGIN,
    width: width * zoom,
    height: height * zoom,
  };
}

/** The home drawn by the user, in place of the robot's own map picture. */
export function HomeMap({
  ref,
  mapEntity,
  vacuumEntityId,
  rooms,
  flat,
  isLocked,
  isRunning,
  cleaningTime,
  labelScale = 1,
  onRoomTap,
  onUnavailable,
  ...props
}: HomeMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HomeScene | null>(null);
  const labelsRef = useRef(new Map<number, HTMLElement>());
  const robotMarkerRef = useRef<HTMLSpanElement>(null);

  const { vacuum_position, charger_position, no_go_areas, no_mopping_areas, virtual_walls } = mapEntity.attributes;
  const layout = useStableValue(props.layout);
  const selectedRooms = useStableValue(props.selectedRooms);
  const picture = useStableValue(flat?.picture);
  const robot = useStableValue(toPose(vacuum_position as VacuumPosition | undefined));
  const dock = useStableValue(toPose(charger_position as VacuumPosition | undefined));
  const areas = useStableValue({
    noGo: parseShapes(no_go_areas, 4),
    noMop: parseShapes(no_mopping_areas, 4),
    walls: parseShapes(virtual_walls, 2),
  });
  const labels = useStableValue(
    rooms.flatMap((room) => {
      const point = labelPoint(layout, room);
      return point ? [{ id: room.id, name: room.name, point }] : [];
    })
  );

  const handleRoomTap = useEffectEvent((roomId: number) => onRoomTap(roomId));
  const handleUnavailable = useEffectEvent(() => onUnavailable());
  const moveMarkers = useEffectEvent(
    (project: (x: number, y: number, height: number) => { x: number; y: number }, pose: RobotPose | null) => {
      const move = (element: HTMLElement | null | undefined, x: number, y: number, height: number) => {
        if (!element) return;
        const point = project(x, y, height);
        element.style.transform = `translate(-50%, -50%) translate(${point.x}px, ${point.y}px)`;
      };
      for (const { id, point } of labels) move(labelsRef.current.get(id), point[0], point[1], 0.05);
      if (pose) move(robotMarkerRef.current, pose.x, pose.y, 0.2);
    }
  );

  useEffect(() => {
    if (!containerRef.current) return;
    try {
      const scene = new HomeScene({
        container: containerRef.current,
        layout,
        picture,
        onRoomTap: (roomId) => handleRoomTap(roomId),
        onFrame: (project, pose) => moveMarkers(project, pose),
      });
      sceneRef.current = scene;
      return () => {
        sceneRef.current = null;
        scene.dispose();
      };
    } catch (error) {
      logger.warn('HomeMap', 'The 3D home cannot be drawn here, showing the map picture instead', error);
      handleUnavailable();
    }
  }, [layout, picture]);

  // Each of these also runs for a new scene, hence the layout and picture among the dependencies.
  useEffect(() => sceneRef.current?.setLocked(isLocked), [layout, picture, isLocked]);
  useEffect(() => sceneRef.current?.setRobot(robot), [layout, picture, robot]);
  useEffect(() => sceneRef.current?.setDock(dock), [layout, picture, dock]);
  useEffect(() => sceneRef.current?.setAreas(areas), [layout, picture, areas]);
  useEffect(() => {
    if (!containerRef.current) return;
    const accentColor = getComputedStyle(containerRef.current).getPropertyValue('--accent-color').trim();
    sceneRef.current?.setRooms(selectedRooms, selectedRooms.length > 0, accentColor || '#d4af37');
  }, [layout, picture, selectedRooms, labels]);
  useEffect(() => {
    if (isRunning && !robot) return;
    const trail = isRunning && robot ? extendTrail(loadTrail(vacuumEntityId), robot.x, robot.y, cleaningTime) : null;
    saveTrail(vacuumEntityId, trail);
    sceneRef.current?.setTrail(trail?.points ?? []);
  }, [layout, picture, vacuumEntityId, robot, isRunning, cleaningTime]);

  useImperativeHandle(
    ref,
    () => ({
      zoomBy: (factor) => sceneRef.current?.zoomBy(factor),
      resetView: () => sceneRef.current?.resetView(),
    }),
    []
  );

  return (
    <div
      ref={containerRef}
      className={`home-map${flat ? ' home-map--flat' : ''}`}
      style={{ ...(flat && frameStyle(flat.frame)), '--home-label-scale': labelScale } as CSSProperties}
    >
      {labels.map(({ id, name }) => {
        const isSelected = selectedRooms.includes(id);
        return (
          <span
            key={id}
            ref={(element) => {
              if (element) labelsRef.current.set(id, element);
              else labelsRef.current.delete(id);
            }}
            className={`home-map__label${isSelected ? ' home-map__label--selected' : ''}`}
          >
            {name}
          </span>
        );
      })}
      {robot && <span ref={robotMarkerRef} className="home-map__robot" />}
    </div>
  );
}
