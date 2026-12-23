import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { MapPoint } from '@/utils/mapTransform';
import { addBox, addMesh, buildFurniture, createMaterials } from './furniture';
import { roomAt, type HomeLayout, type LayoutPoint } from './layout';

export interface RobotPose {
  x: number;
  y: number;
  /** Heading in degrees, counter-clockwise from +x. */
  a: number;
}

export interface HomeAreas {
  noGo: LayoutPoint[][];
  noMop: LayoutPoint[][];
  walls: LayoutPoint[][];
}

/** Where the robot's own picture lies on the map, so that a flat view can cover exactly the same part. */
export interface PictureOnMap {
  middle: MapPoint;
  /** The middle of the picture's right edge. */
  right: MapPoint;
  /** The middle of the picture's top edge. */
  top: MapPoint;
}

export interface HomeSceneOptions {
  container: HTMLElement;
  layout: HomeLayout;
  /** Given for the flat view, left out for the tilted one. */
  picture?: PictureOnMap;
  onRoomTap: (roomId: number) => void;
  /** Called after each frame, with a function that gives the pixel position of a point on the map. */
  onFrame: (project: (x: number, y: number, height: number) => MapPoint, robot: RobotPose | null) => void;
}

/** The flat view shows this much more on every side than the robot's picture, for walls at its edge. */
export const FLAT_VIEW_MARGIN = 0.1;

const WALL_HEIGHT = 0.62;
const WALL_THICKNESS = 0.13;
const DOOR_THICKNESS = 0.05;
const TILTED_VIEW = { azimuth: 0.42, polar: 0.78, distance: 40 };
const ROOM_COLORS = ['#c5dfe2', '#ccd89c', '#e8c6cb', '#aecbe8', '#e9d8ae', '#cfc6e6', '#bfdfc8', '#efcdb2'];
const FLOOR_MARGIN_MM = 200;
const MAX_FLOOR_PIXELS = 2048;
const ROBOT_TWEEN_MS = 900;
const TAP_DISTANCE = 10;
const MODEL_SCALE = 1.3;

/** The map lies on the floor: robot x goes right, robot y goes away from the viewer. */
const toWorld = (x: number, y: number, height = 0) => new THREE.Vector3(x / 1000, height, -y / 1000);
const along = ([x1, y1]: LayoutPoint, [x2, y2]: LayoutPoint, t: number): LayoutPoint => [
  x1 + (x2 - x1) * t,
  y1 + (y2 - y1) * t,
];

type Wall = NonNullable<HomeLayout['walls']>[number];

/** The solid parts of a wall, between its doorways. */
function solidParts({ from, to, openings = [] }: Wall): Array<[LayoutPoint, LayoutPoint]> {
  const parts: Array<[LayoutPoint, LayoutPoint]> = [];
  let start = 0;
  for (const [open, close] of [...openings].sort((a, b) => a[0] - b[0]).concat([[1, 1]])) {
    if (open - start > 0.01) parts.push([along(from, to, start), along(from, to, open)]);
    start = Math.max(start, close);
  }
  return parts;
}

function stripes(background: string, line: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d')!;
  context.fillStyle = background;
  context.fillRect(0, 0, 256, 256);
  context.strokeStyle = line;
  context.lineWidth = 12;
  for (let i = -256; i < 256; i += 32) {
    context.beginPath();
    context.moveTo(i, 256);
    context.lineTo(i + 256, 0);
    context.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** The drawn home in WebGL. It only draws when something changed, to spare wall tablets. */
export class HomeScene {
  private readonly options: HomeSceneOptions;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 120);
  private readonly controls: OrbitControls | null;
  private readonly resizeObserver: ResizeObserver;
  private readonly materials = createMaterials();
  private readonly furniture = new THREE.Group();
  private readonly areas = new THREE.Group();
  private readonly robot = new THREE.Group();
  private readonly dock = new THREE.Group();
  private readonly trail: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly corners: THREE.Vector3[];
  private readonly center: THREE.Vector3;
  private readonly floor = document.createElement('canvas');
  private readonly floorTexture: THREE.CanvasTexture;
  private readonly floorOrigin: LayoutPoint;
  private readonly floorScale: number;

  private frame = 0;
  private tween: { from: RobotPose; to: RobotPose; start: number } | null = null;
  private pose: RobotPose | null = null;
  private pointers = new Set<number>();
  private tapStart: { x: number; y: number } | null = null;

  constructor(options: HomeSceneOptions) {
    this.options = options;
    const { container, layout, picture } = options;

    // Throws where WebGL is not available, before anything has been added to the page.
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio * (picture ? 1.5 : 1), picture ? 3 : 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.prepend(this.renderer.domElement);

    const points = Object.values(layout.rooms).flatMap((room) => room.outline);
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    const [minX, maxX] = [Math.min(...xs), Math.max(...xs)];
    const [minY, maxY] = [Math.min(...ys), Math.max(...ys)];
    this.center = toWorld((minX + maxX) / 2, (minY + maxY) / 2);
    this.corners = points.flatMap(([x, y]) => [toWorld(x, y), toWorld(x, y, WALL_HEIGHT)]);

    this.addLights(Math.hypot(maxX - minX, maxY - minY) / 2000 + 1);

    const width = maxX - minX + 2 * FLOOR_MARGIN_MM;
    const height = maxY - minY + 2 * FLOOR_MARGIN_MM;
    this.floorOrigin = [minX - FLOOR_MARGIN_MM, maxY + FLOOR_MARGIN_MM];
    this.floorScale = Math.min(0.16, MAX_FLOOR_PIXELS / Math.max(width, height));
    this.floor.width = Math.round(width * this.floorScale);
    this.floor.height = Math.round(height * this.floorScale);
    this.floorTexture = new THREE.CanvasTexture(this.floor);
    this.floorTexture.colorSpace = THREE.SRGBColorSpace;
    this.floorTexture.anisotropy = 8;
    this.addGroundPlane(
      new THREE.PlaneGeometry(width / 1000, height / 1000),
      new THREE.MeshLambertMaterial({ map: this.floorTexture, transparent: true }),
      this.center,
      0.001
    );
    this.addGroundPlane(
      new THREE.PlaneGeometry(200, 200),
      new THREE.ShadowMaterial({ opacity: 0.16, color: '#33505a' }),
      this.center,
      -0.02
    );

    this.addWalls();
    this.addFurniture();
    this.addRobotAndDock();
    this.trail = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ color: '#fff', side: THREE.DoubleSide })
    );
    this.trail.position.y = 0.014;
    this.trail.frustumCulled = false;
    this.scene.add(this.trail, this.areas);

    this.controls = picture ? null : this.createControls();
    this.resetView();
    this.setRooms([], false, '#d4af37');

    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', this.handlePointerDown);
    canvas.addEventListener('pointerup', this.handlePointerEnd);
    canvas.addEventListener('pointercancel', this.handlePointerEnd);
    canvas.addEventListener('webglcontextrestored', this.invalidate);
    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(container);
  }

  /** Turning and zooming by hand. Taps on rooms work either way. */
  setLocked(locked: boolean): void {
    if (!this.controls) return;
    this.controls.enabled = !locked;
    this.renderer.domElement.style.touchAction = locked ? 'pan-y' : 'none';
  }

  zoomBy(factor: number): void {
    if (!this.controls) return;
    this.camera.zoom = THREE.MathUtils.clamp(this.camera.zoom * factor, this.controls.minZoom, this.controls.maxZoom);
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  resetView(): void {
    const { azimuth, polar, distance } = TILTED_VIEW;
    if (this.controls) {
      this.camera.position.setFromSphericalCoords(distance, polar, azimuth).add(this.center);
      this.camera.zoom = 1;
      this.controls.target.copy(this.center);
      this.controls.update();
    }
    this.resize();
  }

  /** Paints the floors. Highlighted rooms get their strong colour and an outline, the others fade. */
  setRooms(highlighted: readonly number[], fadeOthers: boolean, accentColor: string): void {
    const context = this.floor.getContext('2d')!;
    const rooms = Object.entries(this.options.layout.rooms);
    context.clearRect(0, 0, this.floor.width, this.floor.height);
    rooms.forEach(([id, room], index) => {
      const isHighlighted = highlighted.includes(Number(id));
      const color = new THREE.Color(ROOM_COLORS[index % ROOM_COLORS.length]);
      if (room.color) color.setStyle(room.color);
      if (isHighlighted) color.offsetHSL(0, 0.18, -0.16);
      context.save();
      this.tracePath(context, room.outline);
      context.fillStyle = `#${color.getHexString()}`;
      context.fill();
      context.clip();
      if (fadeOthers && !isHighlighted) {
        context.fillStyle = 'rgba(255, 255, 255, 0.42)';
        context.fill();
      }
      this.shadeWalls(context);
      if (isHighlighted) {
        context.strokeStyle = accentColor;
        context.lineWidth = 250 * this.floorScale;
        this.tracePath(context, room.outline);
        context.stroke();
      }
      context.restore();
    });
    this.floorTexture.needsUpdate = true;
    this.invalidate();
  }

  setRobot(pose: RobotPose | null): void {
    this.robot.visible = pose !== null;
    const from = this.pose;
    this.tween = null;
    if (pose && from && (from.x !== pose.x || from.y !== pose.y || from.a !== pose.a)) {
      this.tween = { from, to: pose, start: performance.now() };
    } else {
      this.pose = pose;
    }
    this.invalidate();
  }

  setDock(pose: RobotPose | null): void {
    this.dock.visible = pose !== null;
    if (pose) this.place(this.dock, pose);
    this.invalidate();
  }

  setAreas({ noGo, noMop, walls }: HomeAreas): void {
    this.disposeTree(this.areas);
    this.areas.clear();
    const add = (areas: LayoutPoint[][], background: string, line: string) => {
      if (areas.length === 0) return;
      const material = new THREE.MeshBasicMaterial({
        map: stripes(background, line),
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
      });
      for (const area of areas) {
        const geometry = new THREE.BufferGeometry().setFromPoints(area.map(([x, y]) => toWorld(x, y, 0.004)));
        const uvs = area.flatMap(([x, y]) => [x / 2000, y / 2000]);
        geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geometry.setIndex([0, 1, 2, 0, 2, 3]);
        material.map!.wrapS = material.map!.wrapT = THREE.RepeatWrapping;
        this.areas.add(new THREE.Mesh(geometry, material));
      }
    };
    add(noGo, '#f0b4ba', '#dd7f8b');
    add(noMop, '#b9d3f0', '#7fa9dd');
    if (walls.length > 0) {
      const material = new THREE.MeshLambertMaterial({ color: '#dd5f6e' });
      for (const [from, to] of walls) this.addSlab(this.areas, from, to, 0.12, 0.04, material);
    }
    this.invalidate();
  }

  setTrail(points: readonly LayoutPoint[]): void {
    const halfWidth = 0.02;
    const positions: number[] = [];
    const indexes: number[] = [];
    points.forEach(([x, y], i) => {
      const [x1, y1] = points[Math.max(0, i - 1)];
      const [x2, y2] = points[Math.min(points.length - 1, i + 1)];
      const length = Math.hypot(x2 - x1, y2 - y1) || 1;
      const sideX = (-(y2 - y1) / length) * halfWidth;
      const sideY = ((x2 - x1) / length) * halfWidth;
      positions.push(x / 1000 + sideX, 0, -y / 1000 - sideY, x / 1000 - sideX, 0, -y / 1000 + sideY);
      if (i > 0) indexes.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i, 2 * i - 1, 2 * i + 1);
    });
    this.trail.geometry.dispose();
    this.trail.geometry = new THREE.BufferGeometry();
    this.trail.geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    this.trail.geometry.setIndex(indexes);
    this.trail.visible = points.length > 1;
    this.invalidate();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.controls?.dispose();
    this.disposeTree(this.scene);
    for (const material of Object.values(this.materials)) material.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  private readonly invalidate = (): void => {
    if (!this.frame) this.frame = requestAnimationFrame(this.draw);
  };

  private readonly draw = (now: number): void => {
    this.frame = 0;
    if (this.tween) {
      const { from, to, start } = this.tween;
      const t = THREE.MathUtils.clamp((now - start) / ROBOT_TWEEN_MS, 0, 1);
      const turn = ((((to.a - from.a) % 360) + 540) % 360) - 180;
      this.pose = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, a: from.a + turn * t };
      if (t < 1) this.invalidate();
      else this.tween = null;
    }
    if (this.pose) this.place(this.robot, this.pose);
    this.renderer.render(this.scene, this.camera);

    const { clientWidth, clientHeight } = this.options.container;
    this.options.onFrame((x, y, height) => {
      const point = toWorld(x, y, height).project(this.camera);
      return { x: ((point.x + 1) / 2) * clientWidth, y: ((1 - point.y) / 2) * clientHeight };
    }, this.pose);
  };

  private readonly resize = (): void => {
    const { clientWidth: width, clientHeight: height } = this.options.container;
    if (!width || !height) return;
    this.renderer.setSize(width, height);
    if (this.options.picture) this.fitFlat(this.options.picture);
    else this.fitTilted(width / height);
    this.camera.updateProjectionMatrix();
    this.invalidate();
  };

  /** Looks straight down on exactly the part of the floor that the robot's picture shows, turned like it. */
  private fitFlat(picture: PictureOnMap): void {
    const middle = toWorld(picture.middle.x, picture.middle.y);
    const right = toWorld(picture.right.x, picture.right.y).sub(middle);
    const up = toWorld(picture.top.x, picture.top.y).sub(middle);
    const zoom = 1 + 2 * FLAT_VIEW_MARGIN;
    this.camera.right = right.length() * zoom;
    this.camera.left = -this.camera.right;
    this.camera.top = up.length() * zoom;
    this.camera.bottom = -this.camera.top;
    this.camera.up.copy(up).normalize();
    this.camera.position.copy(middle).setY(TILTED_VIEW.distance);
    this.camera.lookAt(middle);
    this.camera.updateMatrixWorld();
  }

  /** Makes the whole home fit as seen from the starting angle, however it is turned at the moment. */
  private fitTilted(aspect: number): void {
    const view = new THREE.Object3D();
    view.position.setFromSphericalCoords(1, TILTED_VIEW.polar, TILTED_VIEW.azimuth);
    const matrix = new THREE.Matrix4().lookAt(view.position, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).invert();
    let halfWidth = 0;
    let halfHeight = 0;
    for (const corner of this.corners) {
      const point = corner.clone().sub(this.center).applyMatrix4(matrix);
      halfWidth = Math.max(halfWidth, Math.abs(point.x));
      halfHeight = Math.max(halfHeight, Math.abs(point.y));
    }
    const top = Math.max(halfHeight * 1.12, (halfWidth * 1.06) / aspect);
    this.camera.top = top;
    this.camera.bottom = -top;
    this.camera.right = top * aspect;
    this.camera.left = -top * aspect;
  }

  private createControls(): OrbitControls {
    const controls = new OrbitControls(this.camera, this.renderer.domElement);
    controls.enableDamping = false;
    controls.maxPolarAngle = 1.15;
    controls.minZoom = 0.7;
    controls.maxZoom = 5;
    controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    controls.addEventListener('change', this.invalidate);
    return controls;
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    this.pointers.add(event.pointerId);
    const isTap = this.pointers.size === 1 && (event.pointerType !== 'mouse' || event.button === 0);
    this.tapStart = isTap ? { x: event.clientX, y: event.clientY } : null;
  };

  private readonly handlePointerEnd = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId);
    const start = this.tapStart;
    this.tapStart = null;
    if (!start || event.type === 'pointercancel') return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) >= TAP_DISTANCE) return;
    const room = this.pickRoom(event.clientX, event.clientY);
    if (room !== null) this.options.onRoomTap(room);
  };

  /** A tap on a piece of furniture means the room it stands in, not the floor that shows behind it. */
  private pickRoom(clientX: number, clientY: number): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(
      new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2),
      this.camera
    );
    let hit: THREE.Object3D | null = raycaster.intersectObject(this.furniture, true)[0]?.object ?? null;
    while (hit && hit.userData.room === undefined) hit = hit.parent;
    if (hit) return hit.userData.room as number | null;
    const ground = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0)), new THREE.Vector3());
    return ground && roomAt(this.options.layout, ground.x * 1000, -ground.z * 1000);
  }

  private tracePath(context: CanvasRenderingContext2D, outline: readonly LayoutPoint[]): void {
    context.beginPath();
    for (const [x, y] of outline) context.lineTo(...this.toFloor(x, y));
    context.closePath();
  }

  private toFloor(x: number, y: number): LayoutPoint {
    return [(x - this.floorOrigin[0]) * this.floorScale, (this.floorOrigin[1] - y) * this.floorScale];
  }

  /** A soft shade along the walls, made of ever wider faint lines because Safari cannot blur a canvas. */
  private shadeWalls(context: CanvasRenderingContext2D): void {
    context.beginPath();
    for (const wall of this.options.layout.walls ?? []) {
      for (const [from, to] of solidParts(wall)) {
        context.moveTo(...this.toFloor(...from));
        context.lineTo(...this.toFloor(...to));
      }
    }
    context.lineCap = 'round';
    context.strokeStyle = 'rgba(34, 49, 58, 0.018)';
    for (let width = 150; width <= 900; width += 75) {
      context.lineWidth = width * this.floorScale;
      context.stroke();
    }
  }

  private addLights(radius: number): void {
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#e4e2e0', 2.1));
    const sun = new THREE.DirectionalLight('#ffffff', 1.5);
    sun.position
      .set(-7, 12, 5)
      .setLength(radius + 10)
      .add(this.center);
    sun.target.position.copy(this.center);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 6;
    sun.shadow.intensity = 0.5;
    sun.shadow.normalBias = 0.03;
    Object.assign(sun.shadow.camera, {
      left: -radius,
      right: radius,
      top: radius,
      bottom: -radius,
      near: 1,
      far: 2 * radius + 20,
    });
    this.scene.add(sun, sun.target);
  }

  private addGroundPlane(
    geometry: THREE.PlaneGeometry,
    material: THREE.Material,
    center: THREE.Vector3,
    height: number
  ): void {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.copy(center).setY(height);
    mesh.receiveShadow = true;
    this.scene.add(mesh);
  }

  private addSlab(
    parent: THREE.Object3D,
    from: LayoutPoint,
    to: LayoutPoint,
    height: number,
    thickness: number,
    material: THREE.Material,
    extraLength = 0
  ): void {
    const start = toWorld(...from);
    const end = toWorld(...to);
    const middle = start.clone().add(end).multiplyScalar(0.5);
    const mesh = addMesh(
      parent,
      new THREE.BoxGeometry(start.distanceTo(end) + extraLength, height, thickness),
      material,
      middle.x,
      height / 2,
      middle.z
    );
    mesh.rotation.y = -Math.atan2(end.z - start.z, end.x - start.x);
  }

  private addWalls(): void {
    const { walls = [], doors = [] } = this.options.layout;
    walls.forEach((wall, index) => {
      // Slightly different heights keep the tops of crossing walls from flickering.
      const height = WALL_HEIGHT + index * 0.0004;
      for (const [from, to] of solidParts(wall)) {
        this.addSlab(this.scene, from, to, height, WALL_THICKNESS, this.materials.white, WALL_THICKNESS);
      }
    });
    for (const { from, to } of doors) {
      this.addSlab(this.scene, from, to, WALL_HEIGHT - 0.06, DOOR_THICKNESS, this.materials.white);
    }
  }

  private addFurniture(): void {
    for (const { type, at, turn = 0, size } of this.options.layout.furniture ?? []) {
      const piece = buildFurniture(type, size, this.materials);
      piece.position.copy(toWorld(...at));
      piece.rotation.y = THREE.MathUtils.degToRad(turn);
      piece.userData.room = roomAt(this.options.layout, ...at);
      this.furniture.add(piece);
    }
    this.scene.add(this.furniture);
  }

  private addRobotAndDock(): void {
    const { black, dark } = this.materials;
    addBox(this.dock, black, [0.4, 0.03, 0.42], [0, 0, -0.02], 0.01);
    addBox(this.dock, black, [0.38, 0.62, 0.2], [0, 0, 0.17], 0.05);
    addMesh(this.robot, new THREE.CylinderGeometry(0.19, 0.2, 0.09, 48), dark, 0, 0.08, 0);
    addMesh(this.robot, new THREE.CylinderGeometry(0.06, 0.06, 0.035, 32), black, 0, 0.14, 0.03);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.13, 0.011, 10, 48),
      new THREE.MeshBasicMaterial({ color: '#2fd6e6' })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.128;
    this.robot.add(ring);
    for (const model of [this.robot, this.dock]) {
      model.scale.setScalar(MODEL_SCALE);
      model.visible = false;
      this.scene.add(model);
    }
  }

  /** The models look at -z, which is the robot's +y, a heading of 90 degrees. */
  private place(model: THREE.Object3D, { x, y, a }: RobotPose): void {
    model.position.copy(toWorld(x, y));
    model.rotation.y = THREE.MathUtils.degToRad(a - 90);
  }

  private disposeTree(root: THREE.Object3D): void {
    root.traverse((object) => {
      if (object instanceof THREE.DirectionalLight) object.shadow.dispose();
      if (!(object instanceof THREE.Mesh)) return;
      (object.geometry as THREE.BufferGeometry).dispose();
      const material = object.material as THREE.Material & { map?: THREE.Texture | null };
      material.map?.dispose();
      material.dispose();
    });
  }
}
