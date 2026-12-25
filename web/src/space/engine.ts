// three.js scene for the Space view.
//
// The trick that lets one scene span 10 km to 10^27 m: every frame, positions are worked
// out in float64 relative to what the camera looks at, then divided by the camera
// distance. The GPU only ever sees numbers near 1, so float32 never runs out of precision.
//
// The Earth, the stars and the Milky Way behind them are drawn by src/earth, the same code
// the map uses, so the two views show the same picture when one hands over to the other.
//
// Rendering is on demand: a frame is drawn only when something changed (zoom, rotation,
// time, size, selection), and the loop stops when the view is still.

import * as THREE from 'three';
import { finest, loadImagery, loadSky } from '../earth/imagery';
import { EarthRenderer } from '../earth/renderer';
import { loadStars } from '../earth/stars';
import { siderealDeg, type Vec3 as Triple } from '../earth/sun';
import type { EarthView } from '../earth/view';
import type { Departure, Landing } from '../lib/handover';
import { cross, length, normalize, orbitPath, scale, sub, toThree, type Vec3 } from './astro';
import { M_PER_AU, M_PER_LY, SPACE_OBJECTS, objectById, type SpaceObject } from './data';
import { unpackSurvey, PICTURE_LY, type Cloud as Points } from './galaxy';
import {
  glowTexture,
  lightMaterial,
  orbitMaterial,
  pointMaterial,
  ringMaterial,
} from './materials';
import { buildBelt, buildCluster } from './particles';
import { loadPicture, pictureOf, toTexture } from './pictures';
import { around, Rig, smooth, type Lens, type Pose } from './rig';
import {
  clampOuter,
  decadeTicks,
  formatDistance,
  homeOuterFor,
  minOuterFor,
  naturalUnit,
  rangeFade,
  scaleFor,
  separationFade,
  targetFor,
} from './scale';
import { makeRoom } from './room';
import surveyUrl from './assets/survey.bin?url';
import { RING_INNER_KM, RING_OUTER_KM, type DrawnSkin } from './textures';
import { request } from './work';
import { computeWorld, EARTH_MOON_BARYCENTRE, type World } from './world';

export interface Palette {
  bg: string;
  primary: string;
  secondary: string;
  tertiary: string;
  accent: string;
  borderDefault: string;
  borderStrong: string;
  font: string;
}

export interface LabelSpot {
  id: string;
  x: number;
  y: number;
  /** Radius on screen when the body is drawn as a disc, for picking. */
  r: number;
  labelled: boolean;
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface FrameInfo {
  outer: number;
  date: Date;
  spots: LabelSpot[];
  selectedId: string | null;
  /** True once nothing is moving, so what is shown now stays. */
  settled: boolean;
}

export interface EngineHooks {
  /** At most about eight times a second while the view moves, and once when it stops. */
  onFrame(info: FrameInfo): void;
  /** The camera is back where the map can take over, or `null` to simply go back. */
  onReturn(landing: Landing | null): void;
  /** The browser took the graphics context away. */
  onLost(): void;
}

/** Average colour of each body, for the dot when it is too small to draw as a sphere. */
const DOT_COLOUR: Record<string, string> = {
  sun: '#fff1cf',
  mercury: '#a9a29a',
  venus: '#ecd9a8',
  earth: '#8fc0ff',
  moon: '#c4c4c0',
  mars: '#e08457',
  phobos: '#8d867f',
  deimos: '#9d968e',
  jupiter: '#e3c9a3',
  io: '#e8d16c',
  europa: '#e4dccb',
  ganymede: '#b3a797',
  callisto: '#988c80',
  saturn: '#ecd9a6',
  titan: '#e0ae66',
  uranus: '#aee3ea',
  neptune: '#6fa4ea',
  triton: '#d8c2bb',
  pluto: '#d9c2a8',
};

const EARTH_M = 6_371_000;
/** Where a visitor who opens the space view by its address would meet the map. */
const DEFAULT_FLOOR = Math.log10(EARTH_M * 4.4);

const PARENT: Record<string, string> = {
  moon: 'earth',
  l2: 'earth',
  iss: 'earth',
  gps: 'earth',
  geo: 'earth',
  phobos: 'mars',
  deimos: 'mars',
  io: 'jupiter',
  europa: 'jupiter',
  ganymede: 'jupiter',
  callisto: 'jupiter',
  titan: 'saturn',
  triton: 'neptune',
};

function parentOf(object: SpaceObject): string | null {
  if (PARENT[object.id]) return PARENT[object.id]!;
  if (object.id === 'galactic-centre' || object.id === 'edge') return null;
  if (object.id === 'sun') return 'galactic-centre';
  if (object.kind === 'galaxy' || object.kind === 'galaxy-cluster' || object.kind === 'quasar') {
    return 'galactic-centre';
  }
  return 'sun';
}

function hashSeed(text: string): number {
  let hash = 2_166_136_261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16_777_619);
  return hash >>> 0;
}

const LABEL_SEP_PX = 18;
const MIN_DISC_PX = 1.6;
const MIN_GALAXY_PX = 62;
/** For those without a photograph, which are only a glow. */
const MIN_GLOW_PX = 26;
/** The photographs leave dark sky around each galaxy. */
const PHOTO_MARGIN = 1.5;
/** A long flight to another body, and the short trip back to the map. */
const FLIGHT_MS = 1_800;
const HOME_MS = 900;
/** How often the page around the canvas hears about a moving view. */
const REPORT_MS = 120;
const FAR = 1e6;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

interface Body {
  object: SpaceObject;
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial | THREE.MeshBasicMaterial>;
  radiusM: number;
  /** Set once its picture has been asked for; a flat colour shows until it arrives. */
  asked: boolean;
  ring?: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial>;
}

interface Loop {
  object: SpaceObject;
  line: THREE.Line;
  material: THREE.ShaderMaterial;
  /** 'path' is an orbit in AU around the Sun; 'circle' is a unit circle in a plane. */
  shape: 'path' | 'circle' | 'billboard';
  centre: string;
  radiusM: number;
  /** For a path: its points, to find how far along it the planet is. */
  path?: Vec3[];
}

interface Disc {
  object: SpaceObject;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  sizeM: number;
  asked: boolean;
}

interface Swarm {
  object: SpaceObject;
  points: THREE.Points;
  material: THREE.PointsMaterial;
  /** Metres per geometry unit. */
  unitM: number;
  outerM: number;
  innerM: number;
}

interface Flight {
  start: number;
  ms: number;
  fromOuter: number;
  toOuter: number;
  /** Extra decades to pull back on the way, so the trip is visible. */
  lift: number;
  /** Where the camera was looking, blended out on the way. */
  from: Vec3 | null;
  fromEarthness: number;
  fromAngles: [lng: number, lat: number];
  toAngles: [lng: number, lat: number] | null;
  then?: () => void;
}

function circleGeometry(segments = 256): THREE.BufferGeometry {
  const points: THREE.Vector3[] = [];
  const along: number[] = [];
  for (let k = 0; k <= segments; k++) {
    const a = (k / segments) * Math.PI * 2;
    points.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
    along.push(k / segments);
  }
  return new THREE.BufferGeometry()
    .setFromPoints(points)
    .setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
}

/** Basis matrix from an orbit plane given as two in-plane axes in the ecliptic frame. */
function planeQuaternion(x: Vec3, y: Vec3): THREE.Quaternion {
  const normal = normalize(cross(x, y));
  const xs = new THREE.Vector3(...toThree(normalize(x)));
  const ys = new THREE.Vector3(...toThree(normal));
  const zs = new THREE.Vector3().crossVectors(xs, ys);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xs, ys, zs));
}

const three = (v: Vec3) => new THREE.Vector3(...toThree(v));

export class SpaceEngine {
  readonly canvas: HTMLCanvasElement;
  focusId = 'earth';
  selectedId: string | null = null;
  date = new Date();

  /** log10 of the camera distance in metres: where it is, and where it is heading. */
  private outer = homeOuterFor(objectById.get('earth')!);
  private heading = this.outer;
  private speed = 0;
  private flight: Flight | null = null;
  private spin = { lng: 0, lat: 0 };
  private turning = false;
  private reducedMotion = false;
  private rig: Rig;
  private departure: Departure | null = null;
  private departedAt = 0;
  private returned = false;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly earth: EarthRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 1e-6, FAR);
  private readonly sunLight = new THREE.PointLight(0xffffff, 3.2, 0, 0);
  private readonly bodies: Body[] = [];
  private readonly loops: Loop[] = [];
  private readonly discs: Disc[] = [];
  private readonly swarms: Swarm[] = [];
  private readonly decades: THREE.Line[] = [];
  private readonly markers: THREE.Points;
  private readonly markerObjects: SpaceObject[];
  private readonly sunGlow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly edgeGlow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private milkyWay: { points: THREE.Points; disc: THREE.Mesh; at: THREE.Group } | null = null;
  private survey: THREE.Points | null = null;
  /** Large things asked for once the view heads their way. */
  private readonly asked = new Set<string>();

  private overlay: HTMLCanvasElement | null = null;
  private palette: Palette | null = null;
  private hooks: EngineHooks | null = null;
  private world: World;
  private worldTime = 0;
  private width = 1;
  private height = 1;
  private ratio = 1;
  private raf = 0;
  private lastFrame = 0;
  private lastReport = 0;
  private disposed = false;
  private spots: LabelSpot[] = [];
  private panels: Box[] = [];
  private shift = 0;
  private wantedShift = 0;
  private target: Vec3 = [0, 0, 0];

  /** 1x1 white map every textured material starts with, so a picture needs no new shader. */
  private readonly blank = (() => {
    const texture = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  })();

  constructor() {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'display:block;width:100%;height:100%';
    this.canvas = canvas;
    // Throws when WebGL is unavailable; the component shows a fallback.
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      logarithmicDepthBuffer: true,
      powerPreference: 'high-performance',
    });
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      if (!this.disposed) this.hooks?.onLost();
    });
    this.renderer.setClearColor(0x030407, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.autoClear = false;
    this.earth = new EarthRenderer(this.renderer.getContext() as WebGL2RenderingContext);
    this.earth.prepare('globe');

    this.world = computeWorld(this.date);
    this.worldTime = this.date.getTime();
    this.rig = this.newRig(DEFAULT_FLOOR);

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.05));
    this.scene.add(this.sunLight);

    this.markerObjects = SPACE_OBJECTS.filter(
      (object) =>
        object.radiusKm !== undefined ||
        ['star', 'nebula', 'cluster', 'spacecraft', 'quasar'].includes(object.kind),
    );
    const markers = new THREE.BufferGeometry();
    for (const [name, size] of [
      ['position', 3],
      ['color', 4],
    ] as const)
      markers.setAttribute(
        name,
        new THREE.BufferAttribute(new Float32Array(this.markerObjects.length * size), size),
      );
    this.markers = new THREE.Points(
      markers,
      new THREE.PointsMaterial({
        size: 13,
        sizeAttenuation: false,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        // A solid dot in a faint glow of its own colour.
        map: glowTexture([
          [0, 'rgba(255,255,255,1)'],
          [0.3, 'rgba(255,255,255,1)'],
          [0.4, 'rgba(255,255,255,0.3)'],
          [1, 'rgba(255,255,255,0)'],
        ]),
      }),
    );
    this.markers.frustumCulled = false;
    this.markers.renderOrder = 3;
    this.scene.add(this.markers);

    const plane = new THREE.PlaneGeometry(1, 1);
    this.sunGlow = new THREE.Mesh(
      plane,
      lightMaterial(
        glowTexture([
          [0, 'rgba(255,248,230,1)'],
          [0.08, 'rgba(255,236,196,0.75)'],
          [0.22, 'rgba(255,206,132,0.26)'],
          [0.5, 'rgba(255,170,84,0.07)'],
          [1, 'rgba(255,150,60,0)'],
        ]),
      ),
    );
    this.edgeGlow = new THREE.Mesh(
      plane,
      lightMaterial(
        glowTexture([
          [0, 'rgba(214,150,110,0)'],
          [0.55, 'rgba(214,150,110,0.008)'],
          [0.8, 'rgba(214,150,110,0.035)'],
          [0.89, 'rgba(224,168,130,0.11)'],
          [0.907, 'rgba(240,200,170,0.2)'],
          [0.918, 'rgba(224,168,130,0.04)'],
          [1, 'rgba(214,150,110,0)'],
        ]),
      ),
    );
    for (const glow of [this.sunGlow, this.edgeGlow]) {
      glow.frustumCulled = false;
      glow.visible = false;
      this.scene.add(glow);
    }
    this.build();
  }

  // ------------------------------------------------------------------ setup

  private newRig(floor: number): Rig {
    const { x, y, z } = this.world.axes.get('earth')!;
    const { galactic } = this.world;
    this.sidereal0 = siderealDeg(this.date.getTime());
    return new Rig(
      { east: three(z).negate(), north: three(y), prime: three(x) },
      three(normalize(cross(galactic.x, galactic.y))),
      floor,
    );
  }

  private build() {
    const sphere = new THREE.SphereGeometry(1, 128, 64);
    const circle = circleGeometry();
    for (const object of SPACE_OBJECTS) {
      const { placement } = object;
      if (object.radiusKm !== undefined && object.id !== 'earth') this.addBody(object, sphere);
      if (placement.type === 'kepler')
        this.addPath(object, orbitPath(placement.elements, this.date));
      if (
        placement.type === 'satellite' ||
        placement.type === 'earth-orbit' ||
        object.id === 'moon'
      )
        this.addLoop(object, circle, 'circle', PARENT[object.id] ?? 'earth', object.distanceM);
      if (placement.type === 'shell')
        this.addLoop(object, circle, 'billboard', 'sun', object.distanceM);
      if (placement.type === 'belt') {
        const { innerAu, outerAu, tiltDeg } = placement;
        const geometry = buildBelt(innerAu, outerAu, tiltDeg, hashSeed(object.id));
        this.addSwarm(object, geometry, M_PER_AU, outerAu * M_PER_AU, innerAu * M_PER_AU, 1.4);
      }
      if (object.kind === 'galaxy') this.addDisc(object);
      if (object.kind === 'galaxy-cluster' && object.sizeLy) {
        const half = (object.sizeLy * M_PER_LY) / 2;
        this.addSwarm(object, buildCluster(hashSeed(object.id)), half, half, 0, 2.4);
      }
    }
    this.discs.sort((a, b) => b.sizeM - a.sizeM);
    // Earth's orbit comes from the barycentre elements in world.ts.
    this.addPath(objectById.get('earth')!, orbitPath(EARTH_MOON_BARYCENTRE, this.date));

    const dashed = new THREE.LineDashedMaterial({
      color: 0x5b6b80,
      dashSize: 0.012,
      gapSize: 0.03,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
    });
    for (let k = 0; k < 8; k++) {
      const line = new THREE.Line(circle, dashed);
      if (k === 0) line.computeLineDistances();
      line.visible = false;
      line.frustumCulled = false;
      this.decades.push(line);
      this.scene.add(line);
    }
  }

  private addBody(object: SpaceObject, sphere: THREE.SphereGeometry) {
    // A flat colour until the picture arrives.
    const look = { color: DOT_COLOUR[object.id] ?? '#9a9a96', map: this.blank };
    const mesh = new THREE.Mesh(
      sphere,
      object.id === 'sun'
        ? new THREE.MeshBasicMaterial(look)
        : new THREE.MeshStandardMaterial({ ...look, roughness: 1, metalness: 0 }),
    );
    mesh.frustumCulled = false;
    const body: Body = { object, mesh, radiusM: object.radiusKm! * 1_000, asked: false };
    if (object.rings) {
      const inner = RING_INNER_KM / object.radiusKm!;
      const outer = RING_OUTER_KM / object.radiusKm!;
      const geometry = new THREE.RingGeometry(inner, outer, 256, 1);
      // Map u along the radius so the 1D ring texture lines up with the real ring edges.
      const position = geometry.attributes.position!;
      const uv = geometry.attributes.uv!;
      for (let k = 0; k < position.count; k++)
        uv.setXY(
          k,
          (Math.hypot(position.getX(k), position.getY(k)) - inner) / (outer - inner),
          0.5,
        );
      geometry.rotateX(-Math.PI / 2);
      body.ring = new THREE.Mesh(geometry, ringMaterial(this.blank));
      body.ring.frustumCulled = false;
      body.ring.visible = false;
      mesh.add(body.ring);
    }
    this.bodies.push(body);
    this.scene.add(mesh);
  }

  private addPath(object: SpaceObject, path: Vec3[]) {
    const geometry = new THREE.BufferGeometry().setFromPoints(path.map(three)).setAttribute(
      'along',
      new THREE.Float32BufferAttribute(
        path.map((_, k) => k / (path.length - 1)),
        1,
      ),
    );
    this.addLoop(object, geometry, 'path', 'sun', object.distanceM);
    this.loops.at(-1)!.path = path;
    this.trail(this.loops.at(-1)!);
  }

  /** How far along its orbit a planet is, so the line can fade out behind it. */
  private trail(loop: Loop) {
    const at = this.world.positions.get(loop.object.id);
    if (!loop.path || !at) return;
    let best = Infinity;
    loop.path.forEach((point, k) => {
      const gap = Math.hypot(
        point[0] - at[0] / M_PER_AU,
        point[1] - at[1] / M_PER_AU,
        point[2] - at[2] / M_PER_AU,
      );
      if (gap >= best) return;
      best = gap;
      loop.material.uniforms.uAt!.value = k / (loop.path!.length - 1);
    });
  }

  private addLoop(
    object: SpaceObject,
    geometry: THREE.BufferGeometry,
    shape: Loop['shape'],
    centre: string,
    radiusM: number,
  ) {
    const material = orbitMaterial();
    material.uniforms.uTrail!.value = shape === 'path' ? 1 : 0;
    const line = new THREE.Line(geometry, material);
    line.frustumCulled = false;
    this.loops.push({ object, line, material, shape, centre, radiusM });
    this.scene.add(line);
  }

  private addSwarm(
    object: SpaceObject,
    geometry: THREE.BufferGeometry,
    unitM: number,
    outerM: number,
    innerM: number,
    size: number,
  ) {
    const material = new THREE.PointsMaterial({
      size,
      sizeAttenuation: false,
      color: new THREE.Color(object.color ?? '#c9ced6'),
      vertexColors: geometry.hasAttribute('color'),
      transparent: true,
      depthWrite: false,
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    this.swarms.push({ object, points, material, unitM, outerM, innerM });
    this.scene.add(points);
  }

  private addDisc(object: SpaceObject) {
    // Two dwarf galaxies have no photograph good enough to show.
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      lightMaterial(
        pictureOf(object.id)
          ? null
          : glowTexture([
              [0, 'rgba(255,238,214,0.9)'],
              [0.15, 'rgba(255,226,190,0.4)'],
              [0.5, 'rgba(210,200,220,0.08)'],
              [1, 'rgba(200,200,220,0)'],
            ]),
      ),
    );
    mesh.frustumCulled = false;
    mesh.visible = false;
    this.discs.push({
      object,
      mesh,
      sizeM: (object.sizeLy ?? 50_000) * M_PER_LY * PHOTO_MARGIN,
      asked: false,
    });
    this.scene.add(mesh);
  }

  // --------------------------------------------------------------- pictures

  /** Uses a picture when it arrives. Without it a flat colour or nothing shows. */
  private give<T>(promise: Promise<T>, use: (value: T) => void) {
    promise
      .then((value) => {
        if (this.disposed) return;
        use(value);
        if (this.hooks) this.requestRender();
        else this.rehearse();
      })
      .catch((error: unknown) => console.warn('A picture is unavailable', error));
  }

  private dress(body: Body) {
    if (body.asked) return;
    body.asked = true;
    const { skin = 'moon' } = body.object;
    const { material } = body.mesh;
    const url = pictureOf(skin);
    this.give<TexImageSource & { width: number }>(
      url ? loadPicture(url) : request({ kind: 'planet', skin: skin as DrawnSkin }),
      (image) => {
        material.map = toTexture(image);
        material.color.set(0xffffff);
      },
    );
    const { ring } = body;
    if (ring)
      this.give<TexImageSource & { width: number }>(request({ kind: 'ring' }), (image) => {
        ring.material.uniforms.uMap!.value = toTexture(image);
        ring.visible = true;
      });
  }

  private once(name: string, load: () => void) {
    if (this.asked.has(name)) return;
    this.asked.add(name);
    load();
  }

  private pointsOf(cloud: Points, size: number) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(cloud.position, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(cloud.colour, 3, true));
    const points = new THREE.Points(geometry, pointMaterial(size));
    points.frustumCulled = false;
    points.visible = false;
    return points;
  }

  private loadMilkyWay() {
    const url = pictureOf('milky-way')!;
    // The stars and, under them, the picture itself as their combined glow.
    this.give(
      Promise.all([request({ kind: 'milky-way', url, count: 60_000 }), loadPicture(url)]),
      ([cloud, picture]) => {
        const at = new THREE.Group();
        const points = this.pointsOf(cloud, 1.5);
        points.visible = true;
        const disc = new THREE.Mesh(
          new THREE.PlaneGeometry(PICTURE_LY, PICTURE_LY),
          lightMaterial(toTexture(picture)),
        );
        // Up in the picture is x here, and its left is galactic longitude 90, -z.
        disc.quaternion.setFromRotationMatrix(
          new THREE.Matrix4().makeBasis(
            new THREE.Vector3(0, 0, 1),
            new THREE.Vector3(1, 0, 0),
            new THREE.Vector3(0, 1, 0),
          ),
        );
        disc.frustumCulled = false;
        at.add(disc, points);
        at.quaternion.copy(planeQuaternion(this.world.galactic.x, this.world.galactic.y));
        this.milkyWay = { points, disc, at };
        this.scene.add(at);
      },
    );
  }

  private loadSurvey() {
    this.give(
      fetch(surveyUrl).then((response) => {
        if (!response.ok) throw new Error(`survey: ${response.status}`);
        return response.arrayBuffer();
      }),
      (buffer) => {
        this.survey = this.pointsOf(unpackSurvey(buffer), 1.9);
        this.scene.add(this.survey);
      },
    );
  }

  /** Downloads and compiles what the first view needs. Safe to call early. */
  warm() {
    this.once('earth', () => {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      this.give(loadImagery(2048), (imagery) => this.earth.setImagery(imagery));
      this.give(loadStars(), (stars) => this.earth.setStars(stars));
      this.give(loadSky(), (sky) => this.earth.setSky(sky));
      // The map has already fetched these where the screen can show them.
      const { width, height } = window.screen;
      if (finest(gl) > 2048 && Math.max(width, height) * devicePixelRatio > 1600)
        this.give(loadImagery(4096), (imagery) => this.earth.setImagery(imagery));
      void this.renderer.compileAsync(this.scene, this.camera).catch(() => {});
    });
  }

  private rehearsal = 0;
  /**
   * Off the page, in quiet moments: moves the pictures to the graphics card piece
   * by piece, then draws once out of sight, so the first real frame is complete
   * and quick.
   */
  private rehearse() {
    if (this.rehearsal || this.disposed) return;
    const later = (step: () => void) =>
      typeof requestIdleCallback === 'function'
        ? requestIdleCallback(step, { timeout: 1_000 })
        : window.setTimeout(step, 50);
    const step = () => {
      this.rehearsal = 0;
      if (this.hooks || this.disposed) return;
      if (this.earth.feed()) {
        this.rehearsal = later(step);
        return;
      }
      this.resize(64, 64, 1);
      try {
        this.draw();
      } catch {
        // It says so itself when someone opens it.
      }
    };
    this.rehearsal = later(step);
  }

  // ----------------------------------------------------------- coming, going

  /** Puts the view on the page and shows its first frame at once. */
  enter(options: {
    host: HTMLElement;
    overlay: HTMLCanvasElement;
    palette: Palette;
    reducedMotion: boolean;
    departure: Departure | null;
    hooks: EngineHooks;
  }) {
    const { host, overlay, palette, departure, hooks } = options;
    this.warm();
    this.overlay = overlay;
    this.palette = palette;
    this.hooks = hooks;
    this.reducedMotion = options.reducedMotion;
    host.appendChild(this.canvas);

    this.date = new Date();
    this.speed = 0;
    this.flight = null;
    this.spin = { lng: 0, lat: 0 };
    this.returned = false;
    this.shift = this.wantedShift = 0;
    this.focusId = 'earth';
    this.selectedId = null;
    this.moveWorld();
    this.departure = departure;
    this.departedAt = performance.now();
    this.rig = this.newRig(departure ? Math.log10(departure.nearest * EARTH_M) : DEFAULT_FLOOR);
    this.earth.setPlaces(departure?.places ?? []);
    const home = homeOuterFor(objectById.get('earth')!);
    if (departure && !departure.view.flat) {
      this.rig.from(departure.view, departure.lng, departure.lat, this.rig.floor);
      this.outer = this.heading = Math.log10(Math.hypot(...departure.view.eye) * EARTH_M);
      if (departure.push > 0) this.heading = this.outer + Math.max(0.04, departure.push);
      else if (this.reducedMotion) this.outer = this.heading = home;
      else this.fly(home, FLIGHT_MS);
    } else {
      const [lng, lat] = this.lit('earth', home, 1);
      this.rig.lng = departure?.lng ?? lng;
      this.rig.lat = departure ? Math.max(-50, Math.min(50, departure.lat)) : lat;
      this.outer = this.heading = home;
      if (departure && !this.reducedMotion) {
        this.outer = this.heading = this.rig.floor;
        this.fly(home, FLIGHT_MS);
      }
    }
    this.lastFrame = this.lastReport = 0;
    this.frame(performance.now());
  }

  /** Takes the view off the page. It stays ready, at no cost, for the next visit. */
  leave() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.departure?.follow(null);
    this.departure = null;
    this.hooks = this.overlay = null;
    this.canvas.remove();
  }

  resize(width: number, height: number, ratio: number) {
    const changed = this.width > 1 && (this.width !== width || this.height !== height);
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    // Beyond two, a finer picture costs a lot and shows nothing.
    this.ratio = Math.min(2, ratio);
    if (changed) this.rig.forgetLens();
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(this.width, this.height, false);
    if (this.overlay) {
      this.overlay.width = Math.round(this.width * this.ratio);
      this.overlay.height = Math.round(this.height * this.ratio);
    }
  }

  setReducedMotion(reduced: boolean) {
    this.reducedMotion = reduced;
  }

  // ---------------------------------------------------------------- control

  private get floor() {
    return this.focusId === 'earth' ? this.rig.floor : minOuterFor(objectById.get(this.focusId)!);
  }

  /** Where the zoom is heading, so quick repeated steps add up. */
  get destination() {
    return this.flight?.toOuter ?? this.heading;
  }

  /** Positive `decades` zooms out. */
  zoomBy(decades: number) {
    if (this.returned) return;
    if (this.flight) {
      // A push of the wheel takes over from a flight that only changes the zoom.
      if (this.flight.from) return;
      this.flight = null;
      this.heading = this.outer;
    }
    const wanted = this.heading + decades;
    this.heading =
      this.focusId === 'earth' && decades < 0
        ? // Zooming in past the floor is remembered: the map carries it on.
          Math.max(this.floor - 0.5, wanted)
        : clampOuter(wanted, this.floor);
    this.requestRender();
  }

  jumpTo(outer: number) {
    if (this.returned || this.flight?.from) return;
    this.flight = null;
    this.heading = clampOuter(outer, this.floor);
    this.requestRender();
  }

  /** Turns the view, in CSS pixels of a drag. The ground stays under the finger. */
  drag(dx: number, dy: number) {
    const away = this.focusId === 'earth' ? 10 ** this.outer / EARTH_M : 4;
    const perPixel = Math.min(0.3, ((Math.max(0.2, away - 1) / this.lens().focal) * 180) / Math.PI);
    this.turning = true;
    this.turn(-dx * perPixel, dy * perPixel);
    this.spin = { lng: -dx * perPixel, lat: dy * perPixel };
  }

  /** The drag ended. The view glides to a stop. */
  release() {
    this.turning = false;
    if (this.reducedMotion) this.spin = { lng: 0, lat: 0 };
    this.requestRender();
  }

  turn(lng: number, lat: number) {
    this.spin = { lng: 0, lat: 0 };
    this.rig.turn(lng, lat, this.outer);
    this.requestRender();
  }

  select(id: string | null) {
    this.selectedId = id;
    this.requestRender(true);
  }

  flyTo(id: string) {
    const object = objectById.get(id);
    if (!object || this.returned) return;
    const to = this.world.positions.get(id) ?? this.target;
    const from = this.target;
    const home = homeOuterFor(object);
    const lift = Math.max(
      0,
      Math.log10(length(sub(to, from)) + 1) + 0.3 - Math.max(this.outer, home),
    );
    const body = this.bodies.find((item) => item.object.id === id);
    if (body) this.dress(body);
    const fromEarthness = this.earthness();
    this.focusId = id;
    this.selectedId = id;
    this.rig.settle();
    this.spin = { lng: 0, lat: 0 };
    this.fly(home, FLIGHT_MS, {
      lift,
      from,
      fromEarthness,
      toAngles: this.lit(id, home, id === 'earth' ? 1 : 0),
    });
  }

  private fly(toOuter: number, ms: number, more: Partial<Flight> = {}) {
    this.flight = {
      start: performance.now(),
      ms: this.reducedMotion ? 0 : ms,
      fromOuter: this.outer,
      toOuter,
      lift: 0,
      from: null,
      fromEarthness: this.earthness(),
      fromAngles: [this.rig.lng, this.rig.lat],
      toAngles: null,
      ...more,
    };
    this.requestRender();
  }

  /**
   * Angles that show a body in the sunlight, with a little of its night side, so
   * nobody flies to Neptune and finds a black disc.
   */
  private lit(id: string, outer: number, earthness: number): [lng: number, lat: number] {
    if (id === 'sun') return [this.rig.lng, 14];
    const { positions } = this.world;
    const sun = three(sub(positions.get('sun')!, positions.get(id)!));
    const { lng } = this.rig.locate(sun, outer, earthness);
    return [lng + 48, objectById.get(id)!.rings ? 17 : 12];
  }

  /** The way back to the map: a flight home from nearby, a plain return from afar. */
  goHome() {
    if (this.returned) return;
    const near = this.focusId === 'earth' && this.outer < 10.2 && !this.flight?.from;
    if (!near || this.reducedMotion) return this.giveBack(null);
    this.fly(this.floor, HOME_MS, { then: () => this.giveBack(this.landing(0, true)) });
  }

  private giveBack(landing: Landing | null) {
    this.returned = true;
    this.departure = null;
    this.heading = this.outer;
    this.flight = null;
    this.hooks?.onReturn(landing);
  }

  /** The place on Earth under the camera, now that it may have turned on. */
  private landing(push: number, restore: boolean): Landing {
    const turned = siderealDeg(this.date.getTime()) - this.sidereal0;
    return {
      lng: around(0, this.rig.lng - turned),
      lat: this.rig.lat,
      away: 10 ** this.outer / EARTH_M,
      push,
      restore,
    };
  }
  /** The Earth's rotation when the rig took its frame from it. */
  private sidereal0 = 0;

  setSpeed(daysPerSecond: number) {
    this.speed = daysPerSecond;
    this.requestRender();
  }

  resetTime() {
    this.date = new Date();
    this.requestRender(true);
  }

  // ------------------------------------------------------------------ frame

  private wantReport = false;
  requestRender = (report = false) => {
    if (report === true) this.wantReport = true;
    if (this.raf || this.disposed || !this.hooks) return;
    this.raf = requestAnimationFrame(this.frame);
  };

  private frame = (now: number) => {
    this.raf = 0;
    if (!this.hooks) return;
    const elapsed = this.lastFrame ? Math.min(200, now - this.lastFrame) : 16;
    const busy = this.move(now, elapsed);
    // Moving may have ended in a return to the map, which takes the view down.
    if (!this.hooks) return;
    this.lastFrame = busy ? now : 0;
    let more: boolean;
    try {
      more = this.earth.feed();
      this.draw();
    } catch (error) {
      console.error('Space view stopped drawing.', error);
      this.hooks.onLost();
      return;
    }
    this.report(now, !busy);
    if (this.departure) this.leadMap(now);
    if (busy || more) this.requestRender();
  };

  /** Advances time, zoom, flight and glide. True while any of them is not done. */
  private move(now: number, elapsed: number): boolean {
    let busy = false;
    if (this.speed) {
      this.date = new Date(this.date.getTime() + (elapsed / 1000) * this.speed * 86_400_000);
      busy = true;
    }
    const off = this.wantedShift - this.shift;
    if (this.reducedMotion || Math.abs(off) < 0.5) this.shift = this.wantedShift;
    else {
      this.shift += off * (1 - Math.exp(-elapsed / 160));
      busy = true;
    }
    const { flight } = this;
    if (flight) {
      const t = flight.ms ? clamp01((now - flight.start) / flight.ms) : 1;
      const eased = smooth(0, 1, t);
      this.outer =
        flight.fromOuter +
        (flight.toOuter - flight.fromOuter) * eased +
        flight.lift * Math.sin(Math.PI * t);
      if (flight.toAngles) {
        const [lng, lat] = flight.fromAngles;
        this.rig.lng = lng + around(lng, flight.toAngles[0]) * eased;
        this.rig.lat = lat + (flight.toAngles[1] - lat) * eased;
      }
      if (t < 1) return true;
      this.outer = this.heading = flight.toOuter;
      this.flight = null;
      this.wantReport = true;
      flight.then?.();
      return busy;
    }
    const gap = this.heading - this.outer;
    if (this.reducedMotion || Math.abs(gap) < 0.0015) this.outer = this.heading;
    else {
      // The same 110 ms time constant on fast and slow devices.
      this.outer += gap * (1 - Math.exp(-elapsed / 110));
      busy = true;
    }
    if (this.focusId === 'earth' && this.outer <= this.floor && this.heading < this.floor) {
      const push = this.floor - this.heading;
      this.outer = this.floor;
      this.giveBack(this.landing(push, false));
      return false;
    }
    if (!this.turning && (this.spin.lng || this.spin.lat)) {
      const { lng, lat } = this.spin;
      this.rig.turn(lng * (elapsed / 16), lat * (elapsed / 16), this.outer);
      const slow = Math.exp(-elapsed / 180);
      const still = Math.hypot(lng, lat) * slow < 0.004;
      this.spin = still ? { lng: 0, lat: 0 } : { lng: lng * slow, lat: lat * slow };
      busy ||= !still;
    }
    return busy;
  }

  /** While the pictures blend, the covered map moves with this one. */
  private leadMap(now: number) {
    if (!this.departure) return;
    if (now - this.departedAt < 260 && !this.reducedMotion)
      this.departure.follow(10 ** this.outer / EARTH_M);
    else {
      this.departure.follow(null);
      this.departure = null;
    }
  }

  private report(now: number, settled: boolean) {
    if (!settled && !this.wantReport && now - this.lastReport < REPORT_MS) return;
    this.lastReport = now;
    this.wantReport = false;
    const { outer, date, spots, selectedId } = this;
    this.hooks?.onFrame({ outer, date, spots, selectedId, settled });
  }

  /** 1 while the camera looks at Earth, 0 at another body, in between on the way. */
  private earthness(): number {
    const to = this.focusId === 'earth' ? 1 : 0;
    const { flight } = this;
    if (!flight?.from || !flight.ms) return to;
    const t = smooth(0, 1, (performance.now() - flight.start) / flight.ms);
    return flight.fromEarthness + (to - flight.fromEarthness) * t;
  }

  private lens(): Lens {
    const lens = this.rig.lens(this.outer, this.earthness(), this.width, this.height);
    return { ...lens, y: lens.y + this.shift };
  }

  private moveWorld() {
    if (this.date.getTime() === this.worldTime) return;
    this.world = computeWorld(this.date);
    this.worldTime = this.date.getTime();
    for (const loop of this.loops) this.trail(loop);
  }

  /** Screen spot of each object from the last frame, for picking. */
  pick(x: number, y: number): string | null {
    let best: { id: string; gap: number } | null = null;
    for (const spot of this.spots) {
      const gap = Math.max(0, Math.hypot(spot.x - x, spot.y - y) - spot.r);
      if (gap <= 16 && (!best || gap < best.gap)) best = { id: spot.id, gap };
    }
    return best?.id ?? null;
  }

  /** The camera as src/earth wants it: in Earth radii, in the frame that turns with Earth. */
  private earthView(pose: Pose, lens: Lens, D: number): EarthView {
    const { positions, axes } = this.world;
    const spin = axes.get('earth')!;
    const [x, y, z] = [three(spin.x), three(spin.y), three(spin.z)];
    const turn = (v: THREE.Vector3): Triple => [-v.dot(z), v.dot(y), v.dot(x)];
    const centre = three(scale(sub(this.target, positions.get('earth')!), 1 / EARTH_M));
    return {
      eye: turn(centre.addScaledVector(pose.out, D / EARTH_M)),
      axis: turn(pose.out.clone().negate()),
      right: turn(pose.right),
      up: turn(pose.up),
      focal: lens.focal,
      width: this.width,
      height: this.height,
      x: lens.x,
      y: lens.y,
    };
  }

  /** The camera in light-years from the Sun, in the frame of the star catalogue. */
  private amongStars(pose: Pose, D: number): Triple {
    const at = three(scale(this.target, 1 / M_PER_LY)).addScaledVector(pose.out, D / M_PER_LY);
    // three.js space back to ecliptic, then to equatorial.
    const [x, y, z] = [at.x, -at.z, at.y];
    const tilt = (23.4392911 * Math.PI) / 180;
    return [x, y * Math.cos(tilt) - z * Math.sin(tilt), y * Math.sin(tilt) + z * Math.cos(tilt)];
  }

  private draw() {
    this.moveWorld();
    const { world, outer, camera, width, height } = this;
    const D = 10 ** outer;
    const sun = world.positions.get('sun')!;
    const centre = world.positions.get('galactic-centre')!;
    let focus = world.positions.get(this.focusId) ?? sun;
    const { flight } = this;
    if (flight?.from && flight.ms) {
      const eased = smooth(0, 1, (performance.now() - flight.start) / flight.ms);
      const from = flight.from;
      focus = [0, 1, 2].map((i) => from[i]! + (focus[i]! - from[i]!) * eased) as unknown as Vec3;
    }
    const target = targetFor(outer, focus, sun, centre);
    this.target = target;
    const earthness = this.earthness();
    const pose = this.rig.pose(outer, earthness);
    const lens = this.lens();

    // The camera sits at distance 1. The lens may look off centre, as the map's does.
    camera.position.copy(pose.out);
    camera.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(pose.right, pose.up, pose.out),
    );
    camera.updateMatrixWorld();
    const { near } = camera;
    const unit = near / lens.focal;
    camera.projectionMatrix.makePerspective(
      -lens.x * unit,
      (width - lens.x) * unit,
      lens.y * unit,
      (lens.y - height) * unit,
      near,
      FAR,
    );
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

    const rel = (v: Vec3) => three(scale(sub(v, target), 1 / D));
    const pxPerUnitAt = (p: THREE.Vector3) =>
      lens.focal / Math.max(1e-9, -p.clone().sub(camera.position).dot(pose.out));
    const v = new THREE.Vector3();
    const project = (p: THREE.Vector3) => {
      v.copy(p).project(camera);
      return {
        x: ((v.x + 1) / 2) * width,
        y: ((1 - v.y) / 2) * height,
        front: v.z < 1 && v.z > -1,
      };
    };

    const screenAt = new Map<
      string,
      { x: number; y: number; front: boolean; world: THREE.Vector3 }
    >();
    for (const object of SPACE_OBJECTS) {
      const position = world.positions.get(object.id);
      if (!position) continue;
      const p = rel(position);
      screenAt.set(object.id, { ...project(p), world: p });
    }
    const separation = (object: SpaceObject) => {
      const parent = parentOf(object);
      const own = screenAt.get(object.id);
      const other = parent ? screenAt.get(parent) : undefined;
      if (!own) return 0;
      if (!other) return Infinity;
      return Math.hypot(own.x - other.x, own.y - other.y);
    };
    const naturalFade = (object: SpaceObject) => {
      // Each scale shows only what belongs to it: nothing collapsed into its parent and
      // nothing far beyond the camera's range.
      const position = world.positions.get(object.id);
      const range = position ? rangeFade(length(sub(position, target)), outer) : 1;
      const sep = separationFade(separation(object)) * range;
      // Other galaxies wait until the Milky Way itself is in view.
      const extragalactic =
        object.kind === 'galaxy' || object.kind === 'galaxy-cluster' || object.kind === 'quasar';
      return extragalactic && object.id !== 'sgr-dsph' ? sep * clamp01((outer - 19.6) / 0.8) : sep;
    };
    const fadeFor = (object: SpaceObject) => {
      // The focus and the selection stay fully drawn, but only while they still belong
      // to this scale; once they leave it they fade like everything else.
      const fade = naturalFade(object);
      const pinned = object.id === this.focusId || object.id === this.selectedId;
      return pinned && fade > 0 ? 1 : fade;
    };
    const chosen = this.selectedId ? objectById.get(this.selectedId) : undefined;
    if (chosen && !flight && naturalFade(chosen) === 0) {
      this.selectedId = null;
      this.wantReport = true;
    }

    const spots: LabelSpot[] = [];
    const spot = (id: string, x: number, y: number, r: number, labelled: boolean) => {
      if (x < -50 || y < -50 || x > width + 50 || y > height + 50) return;
      spots.push({ id, x, y, r, labelled });
    };

    const sunAt = screenAt.get('sun')!;
    this.sunLight.position.copy(sunAt.world);

    // Bodies, and dots for those too small to show as one.
    const markerPosition = this.markers.geometry.attributes.position as THREE.BufferAttribute;
    const markerColour = this.markers.geometry.attributes.color as THREE.BufferAttribute;
    const colour = new THREE.Color();
    const bodyById = new Map(this.bodies.map((body) => [body.object.id, body]));
    let earthPx = 0;
    this.markerObjects.forEach((object, index) => {
      const s = screenAt.get(object.id);
      const fade = fadeFor(object);
      let dot = 0;
      if (s) {
        markerPosition.setXYZ(index, s.world.x, s.world.y, s.world.z);
        const body = bodyById.get(object.id);
        const isEarth = object.id === 'earth';
        const radiusM = isEarth ? EARTH_M : (body?.radiusM ?? 0);
        const radiusPx = (radiusM / D) * pxPerUnitAt(s.world);
        const solid = radiusPx >= MIN_DISC_PX && fade > 0 && (s.front || isEarth);
        if (isEarth) earthPx = solid ? radiusPx : 0;
        if (body) {
          const axes = world.axes.get(object.id);
          body.mesh.position.copy(s.world);
          body.mesh.scale.setScalar(body.radiusM / D);
          if (axes)
            body.mesh.quaternion.setFromRotationMatrix(
              new THREE.Matrix4().makeBasis(three(axes.x), three(axes.y), three(axes.z)),
            );
          body.mesh.visible = solid;
          if (solid) this.dress(body);
          if (body.ring && solid)
            (body.ring.material.uniforms.uSun!.value as THREE.Vector3)
              .copy(sunAt.world)
              .sub(s.world)
              .normalize()
              .applyQuaternion(body.mesh.quaternion.clone().invert());
        }
        dot = solid ? 0 : fade;
        if (s.front && fade > 0)
          spot(
            object.id,
            s.x,
            s.y,
            Math.max(radiusPx, 4),
            separation(object) >= LABEL_SEP_PX || fade === 1,
          );
      }
      colour.set(object.color ?? DOT_COLOUR[object.id] ?? '#e9edf3');
      markerColour.setXYZW(index, colour.r, colour.g, colour.b, s?.front ? dot : 0);
    });
    markerPosition.needsUpdate = true;
    markerColour.needsUpdate = true;

    // The Sun's glare: always a little larger than the Sun, never a mere dot.
    {
      const s = sunAt;
      const pxPerUnit = pxPerUnitAt(s.world);
      const radiusPx = ((objectById.get('sun')!.radiusKm! * 1_000) / D) * pxPerUnit;
      const fade = clamp01((18.4 - outer) / 0.8);
      const sizePx = Math.max(radiusPx * 7, 150 - 60 * smooth(13, 17, outer));
      this.sunGlow.visible = s.front && fade > 0.01;
      this.sunGlow.position.copy(s.world);
      this.sunGlow.quaternion.copy(camera.quaternion);
      this.sunGlow.scale.setScalar(sizePx / pxPerUnit);
      this.sunGlow.material.opacity = fade * (radiusPx > 30 ? 0.65 : 1);
    }

    // Orbits, Earth orbits, moon orbits and boundary shells.
    const accent = this.palette?.accent ?? '#8cb9f4';
    for (const loop of this.loops) {
      const centrePosition = world.positions.get(loop.centre);
      if (!centrePosition) continue;
      const c = rel(centrePosition);
      // Each ring shows over a window of zoom around its own size, so rings far bigger
      // or far smaller than the view stay out of the way.
      const size = Math.log10(loop.radiusM);
      const below = loop.shape === 'path' ? 1.5 : 1.1;
      const sizeFade =
        clamp01((outer - (size - below)) / 0.4) * clamp01((size + 1.6 - outer) / 0.4);
      const highlighted = loop.object.id === this.focusId || loop.object.id === this.selectedId;
      loop.line.position.copy(c);
      if (loop.shape === 'path') loop.line.scale.setScalar(M_PER_AU / D);
      else {
        const plane = world.planes.get(loop.object.id);
        if (loop.shape === 'circle' && plane)
          loop.line.quaternion.copy(planeQuaternion(plane.x, plane.y));
        else {
          // Shell outline: a circle facing the camera.
          loop.line.quaternion.copy(camera.quaternion);
          loop.line.rotateX(Math.PI / 2);
        }
        loop.line.scale.setScalar(loop.radiusM / D);
      }
      const own = loop.shape === 'path' ? DOT_COLOUR[loop.object.id] : undefined;
      (loop.material.uniforms.uColour!.value as THREE.Color).set(
        highlighted ? accent : (own ?? '#7288a4'),
      );
      const peak = highlighted ? 0.95 : loop.shape === 'path' ? 0.62 : 0.4;
      loop.material.uniforms.uOpacity!.value = peak * sizeFade;
      loop.line.visible = sizeFade > 0.01;
      if (loop.shape !== 'path' && loop.line.visible && sizeFade > 0.3) {
        // The label sits on the ring, where it reaches furthest up and right.
        const plane = loop.shape === 'circle' ? world.planes.get(loop.object.id) : undefined;
        const towards = pose.right.clone().add(pose.up);
        if (plane) {
          const normal = three(normalize(cross(plane.x, plane.y)));
          towards.addScaledVector(normal, -towards.dot(normal));
        }
        const s = project(c.clone().addScaledVector(towards.normalize(), loop.radiusM / D));
        if (s.front && loop.object.kind !== 'moon') spot(loop.object.id, s.x, s.y, 3, true);
      }
    }

    // Belts and galaxy clusters.
    for (const swarm of this.swarms) {
      const belt = swarm.object.kind === 'belt';
      const c = rel(world.positions.get(swarm.object.id) ?? sun);
      const fade = belt
        ? clamp01((outer - (Math.log10(swarm.innerM) - 0.6)) / 0.4) *
          clamp01((Math.log10(swarm.outerM) + 1.6 - outer) / 0.4)
        : fadeFor(swarm.object);
      swarm.points.position.copy(c);
      swarm.points.scale.setScalar(swarm.unitM / D);
      // A belt seen from far off packs the same points into a small ring.
      const packed = smooth(0.7, 1.5, outer - Math.log10(swarm.outerM));
      swarm.material.opacity = (belt ? 0.45 - 0.28 * packed : 0.8) * fade;
      swarm.points.visible = fade > 0.01;
      if (!swarm.points.visible) continue;
      const s = belt
        ? project(c.clone().addScaledVector(pose.right, swarm.object.distanceM / D))
        : project(c);
      if (s.front)
        spot(
          swarm.object.id,
          s.x,
          s.y,
          belt ? 3 : 6,
          belt ? fade > 0.3 : separation(swarm.object) >= LABEL_SEP_PX,
        );
    }

    // Galaxies: photographs that face the camera, never too small to recognise. Among
    // the galaxies, ours comes first and then the largest.
    const crowd = this.discs.filter(
      ({ object }) => screenAt.get(object.id)?.front && fadeFor(object) > 0.3,
    );
    const [home, ...rooms] = makeRoom(
      ['galactic-centre', ...crowd.map(({ object }) => object.id)].map((id) => screenAt.get(id)!),
      MIN_GALAXY_PX,
    );
    const crowded = smooth(20.6, 21.4, outer);
    for (const disc of this.discs) {
      const s = screenAt.get(disc.object.id);
      if (!s) continue;
      const pxPerUnit = pxPerUnitAt(s.world);
      const url = pictureOf(disc.object.id);
      const room = rooms[crowd.indexOf(disc)];
      const most = url ? MIN_GALAXY_PX : MIN_GLOW_PX;
      const least = Math.min(most, room ? most + (room.size - most) * crowded : most);
      const size = Math.max(disc.sizeM / D, least / pxPerUnit);
      let fade = fadeFor(disc.object);
      const listed = fade > 0.01 && s.front;
      if (room && disc.object.id !== this.selectedId) fade *= 1 - crowded * (1 - room.light);
      disc.mesh.position.copy(s.world);
      disc.mesh.scale.setScalar(size);
      disc.mesh.quaternion.copy(camera.quaternion);
      disc.mesh.material.opacity = fade;
      const wanted = fade > 0.01 && s.front;
      if (wanted && url && !disc.asked) {
        disc.asked = true;
        const { material } = disc.mesh;
        this.give(loadPicture(url), (image) => {
          material.map = toTexture(image);
          material.needsUpdate = true;
        });
      }
      disc.mesh.visible = wanted && !!disc.mesh.material.map;
      // One hidden behind its neighbour is still there to be picked from the list.
      if (listed)
        spot(
          disc.object.id,
          s.x,
          s.y,
          Math.max(6, (size * pxPerUnit) / 2 / PHOTO_MARGIN),
          fade > 0.5 && separation(disc.object) >= LABEL_SEP_PX,
        );
    }

    // The Milky Way: fades in once the view is galaxy sized, so the camera never sits
    // inside its points, which would read as noise.
    if (outer > 16.5) this.once('milky-way', () => this.loadMilkyWay());
    if (this.milkyWay) {
      const { at, points, disc } = this.milkyWay;
      const fade = smooth(18.9, 20.2, outer) * (1 - smooth(24.6, 25.4, outer));
      at.position.copy(screenAt.get('galactic-centre')!.world);
      const least = home!.size / pxPerUnitAt(at.position) / (PICTURE_LY * 0.8);
      at.scale.setScalar(Math.max(M_PER_LY / D, least));
      const { uniforms } = points.material as THREE.ShaderMaterial;
      uniforms.uOpacity!.value = 0.6 * fade * (1 - smooth(21, 22.2, outer));
      uniforms.uRatio!.value = this.ratio;
      (disc.material as THREE.MeshBasicMaterial).opacity = 0.62 * fade;
      at.visible = fade > 0.01;
    }

    // Surveyed galaxies and quasars, once the view is wide enough to hold them.
    if (outer > 22) this.once('survey', () => this.loadSurvey());
    if (this.survey) {
      const fade = smooth(23.4, 24.8, outer);
      this.survey.position.copy(rel(sun));
      this.survey.scale.setScalar((1e6 * M_PER_LY) / D);
      const { uniforms } = this.survey.material as THREE.ShaderMaterial;
      // From far away the points crowd together, so each gives less light.
      const crowd = smooth(25, 27.2, outer);
      uniforms.uOpacity!.value = (0.7 - 0.3 * crowd) * fade;
      uniforms.uCrowd!.value = crowd;
      uniforms.uRatio!.value = this.ratio;
      this.survey.visible = fade > 0.01;
    }
    {
      const fade = smooth(26, 26.9, outer);
      this.edgeGlow.visible = fade > 0.01;
      this.edgeGlow.position.copy(rel(sun));
      this.edgeGlow.quaternion.copy(camera.quaternion);
      this.edgeGlow.scale.setScalar((objectById.get('edge')!.distanceM / D) * 2.2);
      this.edgeGlow.material.opacity = fade;
    }

    const decadeLabels = this.placeDecades(pose, project);

    // Sky first, then the Earth with its depth, then everything three.js draws.
    const { renderer, earth, ratio } = this;
    renderer.clear();
    const view = this.earthView(pose, lens, D);
    const time = this.date.getTime();
    const from = this.amongStars(pose, D);
    earth.drawSky(view, {
      time,
      ratio,
      from,
      milkyWay: 1 - smooth(16.8, 18.9, outer),
      // Between the stars the camera has no Sun or Earth beside it to dim them.
      light: (1 + 0.9 * smooth(15.6, 17, outer)) * (1 - smooth(18.3, 19.8, outer)),
    });
    if (earthPx > 0) {
      const factor = Math.LN2 / Math.log(FAR + 1);
      earth.drawEarth(view, { time, ratio, depth: { scale: EARTH_M / D, factor } });
      // The map's places stay on the globe until it is too small to hold them.
      const opacity = smooth(26, 90, earthPx);
      earth.drawBeams(view, { ratio, opacity });
      earth.drawDots(view, { ratio, opacity });
    }
    renderer.resetState();
    renderer.render(this.scene, camera);
    this.spots = spots;
    this.drawOverlay(spots, decadeLabels);
  }

  /** Dashed reference circles at powers of ten, in the ecliptic or the galactic plane. */
  private placeDecades(
    pose: Pose,
    project: (p: THREE.Vector3) => { x: number; y: number; front: boolean },
  ) {
    const { outer, world } = this;
    const D = 10 ** outer;
    const { unit } = scaleFor(outer);
    // No reference rings inside the body the camera is looking at.
    const focusRadiusM = (objectById.get(this.focusId)?.radiusKm ?? 0) * 1_000;
    const ticks =
      outer < 9 ? [] : decadeTicks(outer, unit).filter((tick) => tick > focusRadiusM * 1.3);
    const plane =
      outer < 18.8
        ? planeQuaternion([1, 0, 0], [0, 1, 0])
        : planeQuaternion(world.galactic.x, world.galactic.y);
    const normal = new THREE.Vector3(0, 1, 0).applyQuaternion(plane);
    const along = pose.right.clone().addScaledVector(normal, -pose.right.dot(normal)).normalize();
    const labels: { x: number; y: number; text: string }[] = [];
    this.decades.forEach((line, index) => {
      const tick = ticks[index];
      line.visible = tick !== undefined;
      if (tick === undefined) return;
      line.quaternion.copy(plane);
      line.scale.setScalar(tick / D);
      const s = project(along.clone().multiplyScalar(tick / D));
      if (s.front) labels.push({ x: s.x, y: s.y, text: formatDistance(tick, unit) });
    });
    return labels;
  }

  private drawOverlay(spots: LabelSpot[], decadeLabels: { x: number; y: number; text: string }[]) {
    const context = this.overlay?.getContext('2d');
    const { palette } = this;
    if (!context || !palette) return;
    context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    context.clearRect(0, 0, this.width, this.height);
    const taken: Box[] = [...this.panels];
    const overlaps = (a: Box, b: Box) =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

    // From outside, the centre of our galaxy stands for all of it.
    const outside = this.outer > 21.2;
    const rank = (id: string) => {
      if (id === this.selectedId) return 0;
      // Among the galaxies, ours says where the visitor is.
      if (id === this.focusId || (id === 'galactic-centre' && outside)) return 1;
      const kind = objectById.get(id)?.kind;
      if (kind === 'planet' || kind === 'galaxy' || id === 'sun') return 2;
      if (kind === 'moon' || kind === 'star' || kind === 'dwarf-planet') return 3;
      return 4;
    };
    const ordered = spots.filter((s) => s.labelled).sort((a, b) => rank(a.id) - rank(b.id));
    for (const s of ordered) {
      const object = objectById.get(s.id);
      if (!object) continue;
      const selected = s.id === this.selectedId;
      const galaxy = object.id === 'galactic-centre' && outside;
      const name = galaxy ? 'Milky Way' : object.name;
      const distance =
        object.id === 'sun'
          ? 'Our star'
          : galaxy
            ? 'Our galaxy'
            : formatDistance(object.distanceM, naturalUnit(object.distanceM));
      context.font = `${selected ? 600 : 500} 12px ${palette.font}`;
      const nameWidth = context.measureText(name).width;
      context.font = `400 11px ${palette.font}`;
      const labelWidth = Math.max(nameWidth, context.measureText(distance).width);
      const offset = Math.max(8, s.r + 6);
      const boxAt = (left: number): Box => ({
        left: left - 2,
        top: s.y - 15,
        right: left + labelWidth + 2,
        bottom: s.y + 14,
      });
      // To the right where there is room, else to the left, else not at all.
      const right = s.x + offset;
      const left = right - 2 * offset - labelWidth;
      const free = (at: number) => !taken.some((other) => overlaps(boxAt(at), other));
      const fits = right + labelWidth <= this.width - 4;
      // Small galaxies sit close together. A name must not lie across a neighbour.
      const covers = (at: number) => {
        const box = boxAt(at);
        return spots.some(
          ({ id, x, y }) =>
            id !== s.id && x > box.left && x < box.right && y > box.top && y < box.bottom,
        );
      };
      const crowded = (galaxy || object.kind === 'galaxy') && covers(right) && !covers(left);
      let lx = right;
      if (!fits || crowded || !free(right)) {
        if (left > 4 && free(left)) lx = left;
        else if (crowded && fits && free(right)) lx = right;
        else if (!selected) continue;
        else if (!fits) lx = left;
      }
      taken.push(boxAt(lx));
      context.textBaseline = 'alphabetic';
      // A thin outline in the background colour keeps text readable over star clouds.
      context.lineJoin = 'round';
      context.lineWidth = 3;
      context.strokeStyle = 'rgba(3, 4, 7, 0.85)';
      context.fillStyle = palette.primary;
      context.font = `${selected ? 600 : 500} 12px ${palette.font}`;
      context.strokeText(name, lx, s.y - 2);
      context.fillText(name, lx, s.y - 2);
      context.font = `400 11px ${palette.font}`;
      context.strokeText(distance, lx, s.y + 11);
      context.globalAlpha = 0.78;
      context.fillText(distance, lx, s.y + 11);
      context.globalAlpha = 1;
      if (selected && s.r < 30) {
        context.strokeStyle = palette.accent;
        context.lineWidth = 1.5;
        context.beginPath();
        context.arc(s.x, s.y, Math.max(8, s.r + 4), 0, Math.PI * 2);
        context.stroke();
      }
    }

    // Scale labels last, so they give way to object labels.
    context.font = `400 11px ${palette.font}`;
    context.textBaseline = 'bottom';
    context.textAlign = 'left';
    context.fillStyle = palette.tertiary;
    for (const label of decadeLabels) {
      const labelWidth = context.measureText(label.text).width;
      const box = {
        left: label.x + 3,
        top: label.y - 16,
        right: label.x + 7 + labelWidth,
        bottom: label.y,
      };
      if (taken.some((other) => overlaps(box, other))) continue;
      taken.push(box);
      context.fillText(label.text, label.x + 4, label.y - 2);
    }
  }

  /** Where the page's own controls sit. No label goes under them. */
  setPanels(panels: Box[]) {
    this.panels = panels;
  }

  /** Moves what the camera looks at up or down the page, to clear a card that covers it. */
  setShift(pixels: number) {
    if (this.wantedShift === pixels) return;
    this.wantedShift = pixels;
    this.requestRender();
  }

  /** Distance between two objects now, in metres. */
  distanceBetween(a: string, b: string): number {
    const pa = this.world.positions.get(a);
    const pb = this.world.positions.get(b);
    return pa && pb ? length(sub(pa, pb)) : 0;
  }

  dispose() {
    this.leave();
    this.disposed = true;
    this.earth.dispose();
    const textures = new Set<THREE.Texture>();
    this.scene.traverse((node) => {
      const mesh = node as THREE.Mesh;
      mesh.geometry?.dispose();
      const material = mesh.material as THREE.MeshBasicMaterial | undefined;
      if (material?.map) textures.add(material.map);
      material?.dispose();
    });
    for (const texture of textures) texture.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
