import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { FurnitureType } from './layout';

const material = (color: string) => new THREE.MeshLambertMaterial({ color });

export function createMaterials() {
  return {
    white: material('#f1f0ef'),
    soft: material('#e6e5e4'),
    dark: material('#77757a'),
    black: material('#4b4a50'),
    glass: material('#cfe0e6'),
    green: material('#b9cdb0'),
    rug: material('#dcd6cd'),
  };
}

export type Materials = ReturnType<typeof createMaterials>;
type Material = THREE.Material;

export function addMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  mat: Material,
  x: number,
  y: number,
  z: number
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/** Adds a box that stands at height y. Sizes in metres. */
export function addBox(
  parent: THREE.Object3D,
  mat: Material,
  [w, h, d]: [number, number, number],
  [x, y, z]: [number, number, number],
  radius = 0.03
): THREE.Mesh {
  const r = Math.min(radius, w / 2.1, h / 2.1, d / 2.1);
  return addMesh(parent, new RoundedBoxGeometry(w, h, d, 3, r), mat, x, y + h / 2, z);
}

function addDisc(
  parent: THREE.Object3D,
  mat: Material,
  r: number,
  h: number,
  [x, y, z]: [number, number, number]
): THREE.Mesh {
  return addMesh(parent, new THREE.CylinderGeometry(r, r, h, 40), mat, x, y + h / 2, z);
}

type Maker = (o: THREE.Group, m: Materials) => void;

function addChair(o: THREE.Object3D, m: Materials, x: number, z: number, turn: number): void {
  const chair = new THREE.Group();
  chair.position.set(x, 0, z);
  chair.rotation.y = turn;
  o.add(chair);
  addBox(chair, m.white, [0.42, 0.05, 0.42], [0, 0.44, 0]);
  addBox(chair, m.white, [0.42, 0.42, 0.05], [0, 0.48, -0.2]);
  for (const a of [-0.17, 0.17]) for (const b of [-0.17, 0.17]) addBox(chair, m.white, [0.03, 0.44, 0.03], [a, 0, b]);
}

function addTable(o: THREE.Object3D, m: Materials, w: number, d: number, h: number): void {
  addBox(o, m.white, [w, 0.06, d], [0, h - 0.06, 0]);
  for (const side of [-1, 1]) addBox(o, m.white, [0.06, h - 0.05, d - 0.06], [side * (w / 2 - 0.06), 0, 0]);
}

const bed =
  (w: number, pillows: number): Maker =>
  (o, m) => {
    addBox(o, m.white, [w, 0.3, 1.95], [0, 0.04, 0]);
    addBox(o, m.white, [w - 0.06, 0.2, 1.85], [0, 0.32, 0.03], 0.08);
    addBox(o, m.white, [w, 0.95, 0.1], [0, 0, -0.98]);
    const step = (w - 0.2) / pillows;
    for (let i = 0; i < pillows; i += 1) {
      addBox(o, m.soft, [step - 0.08, 0.14, 0.4], [(i - (pillows - 1) / 2) * step, 0.5, -0.65], 0.06);
    }
  };

const sofa =
  (seats: number): Maker =>
  (o, m) => {
    const w = seats * 0.72 + 0.24;
    addBox(o, m.white, [w, 0.36, 0.9], [0, 0.06, 0]);
    addBox(o, m.white, [w, 0.75, 0.24], [0, 0.06, -0.38], 0.07);
    for (const side of [-1, 1]) addBox(o, m.white, [0.24, 0.55, 0.9], [(side * w) / 2, 0.06, 0], 0.07);
    for (let i = 0; i < seats; i += 1) {
      addBox(o, m.soft, [0.69, 0.14, 0.62], [(i - (seats - 1) / 2) * 0.72, 0.4, 0.08], 0.06);
    }
  };

/** Default width and depth in millimetres, and how the piece is built. The front looks at +z. */
const PIECES: Record<FurnitureType, [number, number, Maker]> = {
  double_bed: [1800, 2050, bed(1.8, 2)],
  single_bed: [950, 2050, bed(0.95, 1)],
  wardrobe: [
    1500,
    600,
    (o, m) => {
      addBox(o, m.white, [1.5, 1.5, 0.45], [0, 0, 0], 0.01);
      for (const x of [-0.25, 0.25]) addBox(o, m.dark, [0.012, 1.45, 0.01], [x, 0.02, 0.226], 0.002);
    },
  ],
  nightstand: [
    450,
    400,
    (o, m) => {
      addBox(o, m.white, [0.45, 0.5, 0.4], [0, 0, 0], 0.02);
      addBox(o, m.dark, [0.4, 0.012, 0.01], [0, 0.25, 0.2], 0.002);
    },
  ],
  dresser: [
    1000,
    450,
    (o, m) => {
      addBox(o, m.white, [1, 0.72, 0.42], [0, 0, 0], 0.02);
      addBox(o, m.glass, [0.7, 0.5, 0.03], [0, 0.72, -0.18], 0.01);
    },
  ],
  sofa: [2400, 950, sofa(3)],
  sofa_2: [1700, 950, sofa(2)],
  armchair: [950, 950, sofa(1)],
  corner_sofa: [
    2600,
    2000,
    (o, m) => {
      addBox(o, m.white, [2.6, 0.36, 0.9], [0, 0.06, -0.55]);
      addBox(o, m.white, [2.6, 0.75, 0.24], [0, 0.06, -0.93], 0.07);
      addBox(o, m.white, [0.9, 0.36, 1.15], [-0.85, 0.06, 0.4]);
      addBox(o, m.white, [0.24, 0.75, 2], [-1.24, 0.06, 0], 0.07);
      addBox(o, m.white, [0.24, 0.55, 0.9], [1.24, 0.06, -0.55], 0.07);
      for (const x of [-0.1, 0.7]) addBox(o, m.soft, [0.74, 0.14, 0.62], [x, 0.4, -0.45], 0.06);
      addBox(o, m.soft, [0.62, 0.14, 1.5], [-0.8, 0.4, 0.1], 0.06);
    },
  ],
  coffee_table: [1100, 600, (o, m) => addBox(o, m.white, [1.1, 0.32, 0.6], [0, 0, 0])],
  tv: [
    1900,
    400,
    (o, m) => {
      addBox(o, m.white, [1.9, 0.4, 0.38], [0, 0, 0]);
      addBox(o, m.black, [1.7, 0.95, 0.05], [0, 0.45, 0], 0.01);
    },
  ],
  dining_table: [
    1600,
    1650,
    (o, m) => {
      addTable(o, m, 1.6, 0.85, 0.76);
      for (const x of [-0.35, 0.35]) {
        addChair(o, m, x, 0.6, Math.PI);
        addChair(o, m, x, -0.6, 0);
      }
    },
  ],
  round_table: [
    1500,
    1500,
    (o, m) => {
      addDisc(o, m.white, 0.42, 0.05, [0, 0.71, 0]);
      addDisc(o, m.soft, 0.05, 0.7, [0, 0, 0]);
      addDisc(o, m.soft, 0.25, 0.03, [0, 0, 0]);
      for (let i = 0; i < 4; i += 1) {
        const a = (i * Math.PI) / 2;
        addChair(o, m, Math.sin(a) * 0.52, Math.cos(a) * 0.52, a + Math.PI);
      }
    },
  ],
  chair: [450, 450, (o, m) => addChair(o, m, 0, 0, 0)],
  desk: [
    1300,
    950,
    (o, m) => {
      const desk = new THREE.Group();
      desk.position.z = -0.2;
      o.add(desk);
      addTable(desk, m, 1.3, 0.55, 0.74);
      addBox(desk, m.black, [0.5, 0.32, 0.03], [0, 0.8, -0.17], 0.01);
      addBox(desk, m.dark, [0.06, 0.08, 0.05], [0, 0.74, -0.17], 0.01);
      addBox(desk, m.soft, [0.38, 0.015, 0.13], [0, 0.74, 0.05], 0.005);
      addChair(o, m, 0, 0.3, Math.PI);
    },
  ],
  shelf: [
    900,
    350,
    (o, m) => {
      for (const x of [-0.43, 0.43]) addBox(o, m.white, [0.04, 1.6, 0.34], [x, 0, 0], 0.01);
      for (let i = 0; i < 5; i += 1) addBox(o, m.white, [0.86, 0.04, 0.33], [0, i * 0.39, 0], 0.01);
      addBox(o, m.soft, [0.86, 1.6, 0.02], [0, 0, -0.16], 0.005);
    },
  ],
  fridge: [
    900,
    750,
    (o, m) => {
      addBox(o, m.white, [0.9, 1.8, 0.72], [0, 0, 0], 0.02);
      addBox(o, m.dark, [0.012, 1.76, 0.01], [0, 0.02, 0.36], 0.002);
      addBox(o, m.dark, [0.88, 0.02, 0.01], [0, 0.72, 0.36], 0.002);
    },
  ],
  freezer: [
    1100,
    650,
    (o, m) => {
      addBox(o, m.white, [1.1, 0.75, 0.65], [0, 0, 0]);
      addBox(o, m.soft, [1.12, 0.1, 0.67], [0, 0.76, 0]);
      addBox(o, m.dark, [0.2, 0.03, 0.02], [0, 0.78, 0.34], 0.005);
    },
  ],
  counter: [
    1900,
    600,
    (o, m) => {
      addBox(o, m.white, [1.9, 0.82, 0.56], [0, 0, 0], 0.01);
      addBox(o, m.soft, [1.92, 0.04, 0.6], [0, 0.82, 0], 0.01);
      for (const x of [-0.47, 0, 0.47]) addBox(o, m.dark, [0.01, 0.76, 0.01], [x, 0.03, 0.28], 0.002);
    },
  ],
  stove: [
    600,
    600,
    (o, m) => {
      addBox(o, m.white, [0.6, 0.86, 0.6], [0, 0, 0], 0.02);
      addBox(o, m.dark, [0.44, 0.36, 0.01], [0, 0.25, 0.3], 0.004);
      for (const x of [-0.14, 0.14]) for (const z of [-0.14, 0.14]) addDisc(o, m.black, 0.085, 0.02, [x, 0.86, z]);
    },
  ],
  sink: [
    800,
    550,
    (o, m) => {
      addBox(o, m.white, [0.8, 0.84, 0.55], [0, 0, 0], 0.02);
      addBox(o, m.dark, [0.5, 0.02, 0.34], [0, 0.835, 0.03], 0.01);
      addBox(o, m.dark, [0.03, 0.24, 0.03], [0, 0.84, -0.2], 0.01);
      addBox(o, m.dark, [0.03, 0.03, 0.16], [0, 1.06, -0.13], 0.01);
    },
  ],
  washer: [
    620,
    600,
    (o, m) => {
      addBox(o, m.white, [0.62, 0.88, 0.6], [0, 0, 0], 0.02);
      addBox(o, m.dark, [0.6, 0.1, 0.01], [0, 0.76, 0.3], 0.003);
      addDisc(o, m.dark, 0.22, 0.02, [0, 0.39, 0.305]).rotation.x = Math.PI / 2;
    },
  ],
  cabinet: [
    900,
    400,
    (o, m) => {
      addBox(o, m.white, [0.9, 0.9, 0.4], [0, 0, 0], 0.02);
      addBox(o, m.dark, [0.012, 0.84, 0.01], [0, 0.03, 0.2], 0.002);
    },
  ],
  air_conditioner: [
    600,
    450,
    (o, m) => {
      addBox(o, m.white, [0.55, 1.75, 0.4], [0, 0, 0], 0.05);
      addBox(o, m.dark, [0.44, 0.3, 0.012], [0, 1.32, 0.2], 0.004);
      for (let i = 0; i < 4; i += 1) addBox(o, m.soft, [0.42, 0.012, 0.02], [0, 1.37 + i * 0.06, 0.205], 0.004);
      addBox(o, m.soft, [0.44, 0.5, 0.012], [0, 0.12, 0.2], 0.004);
      addBox(o, m.glass, [0.1, 0.04, 0.012], [0, 1.18, 0.203], 0.004);
    },
  ],
  rug: [2000, 1400, (o, m) => addBox(o, m.rug, [2, 0.015, 1.4], [0, 0, 0], 0.005)],
  plant: [
    450,
    450,
    (o, m) => {
      addDisc(o, m.white, 0.16, 0.32, [0, 0, 0]);
      const leaves: Array<[number, number, number, number]> = [
        [0, 0.6, 0, 0.22],
        [0.1, 0.82, 0.05, 0.16],
        [-0.1, 0.78, -0.06, 0.17],
      ];
      for (const [x, y, z, r] of leaves) addMesh(o, new THREE.IcosahedronGeometry(r, 3), m.green, x, y, z);
    },
  ],
};

/** Builds a piece and stretches its footprint to exactly the wanted width and depth in millimetres. */
export function buildFurniture(type: FurnitureType, size: [number, number] | undefined, m: Materials): THREE.Group {
  const [defaultWidth, defaultDepth, make] = PIECES[type];
  const [width, depth] = size ?? [defaultWidth, defaultDepth];
  const inner = new THREE.Group();
  make(inner, m);
  const bounds = new THREE.Box3().setFromObject(inner);
  const extent = bounds.getSize(new THREE.Vector3());
  const centre = bounds.getCenter(new THREE.Vector3());
  inner.scale.set(width / 1000 / extent.x, 1, depth / 1000 / extent.z);
  inner.position.set(-centre.x * inner.scale.x, 0, -centre.z * inner.scale.z);
  const outer = new THREE.Group();
  outer.add(inner);
  return outer;
}
