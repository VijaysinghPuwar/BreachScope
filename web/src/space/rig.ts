// The camera of the space view. Near Earth it copies the map's camera exactly,
// so one picture can take over from the other. Further out it turns, over a few
// decades of zoom, to what suits each scale: level with the planets' orbits,
// then with the disc of the Milky Way.
//
// Directions are kept as a longitude and latitude in a frame that starts out as
// the Earth's own. The frame turns as the camera pulls back; the visitor's
// longitude and latitude do not change, so zooming back in ends where it began.

import * as THREE from 'three';
import type { EarthView } from '../earth/view';
import { toUnit } from '../earth/sun';
import { FOV_DEG } from './scale';

const DEG = Math.PI / 180;
/** Latitude never reaches a pole, where "up" would have no direction. */
export const MAX_LAT = 88;

const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));
export const smooth = (from: number, to: number, x: number) => {
  const t = clamp((x - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

export interface Pose {
  /** Unit vectors in three.js space. `out` points from the target to the camera. */
  out: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
}

export interface Lens {
  /** Focal length and the point the camera looks at, in CSS pixels. */
  focal: number;
  x: number;
  y: number;
}

/** The smallest turn that takes one direction to another. */
const between = (from: THREE.Vector3, to: THREE.Vector3) =>
  new THREE.Quaternion().setFromUnitVectors(from.clone().normalize(), to.clone().normalize());

export class Rig {
  /** Degrees. */
  lng = 0;
  lat = 24;
  /** `outer` at which the map takes over, and the lens the map had there. */
  floor: number;
  private map: { view: EarthView } | null = null;
  /** 1 while the latitude may ease to what suits a scale; 0 once the visitor chose one. */
  private ease = 1;
  private readonly earth = new THREE.Quaternion();
  private readonly orbits = new THREE.Quaternion();
  private readonly galaxy = new THREE.Quaternion();

  /**
   * `east`, `north` and `prime` are the Earth's axes in three.js space: longitude
   * 90, the north pole and longitude 0. `galacticNorth` is in the same space.
   */
  constructor(
    axes: { east: THREE.Vector3; north: THREE.Vector3; prime: THREE.Vector3 },
    galacticNorth: THREE.Vector3,
    floor: number,
  ) {
    this.floor = floor;
    this.earth.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(axes.east, axes.north, axes.prime),
    );
    const eclipticNorth = new THREE.Vector3(0, 1, 0);
    this.orbits.copy(between(axes.north, eclipticNorth)).multiply(this.earth);
    this.galaxy.copy(between(eclipticNorth, galacticNorth)).multiply(this.orbits);
  }

  /** Takes over from the map's camera. */
  from(view: EarthView, lng: number, lat: number, floor: number) {
    this.map = { view };
    this.floor = floor;
    this.lng = lng;
    this.lat = clamp(lat, -MAX_LAT, MAX_LAT);
    this.ease = 1;
  }

  /** The window changed size, so the map's lens no longer fits. */
  forgetLens() {
    this.map = null;
  }

  private frame(outer: number, earthness: number) {
    const leaving = smooth(this.floor + 0.05, this.floor + 1.8, outer);
    const levelled = 1 - earthness * (1 - leaving);
    return this.earth
      .clone()
      .slerp(this.orbits, levelled)
      .slerp(this.galaxy, smooth(17.4, 19.6, outer));
  }

  /** The latitude to draw: the visitor's, eased towards a good angle further out. */
  latAt(outer: number): number {
    const best = 30 + 12 * smooth(18, 20.5, outer);
    return (
      this.lat + (best - this.lat) * this.ease * smooth(this.floor + 1.2, this.floor + 3, outer)
    );
  }

  /** `earthness` is 1 while the camera looks at Earth and 0 at another body. */
  pose(outer: number, earthness: number): Pose {
    const frame = this.frame(outer, earthness);
    const out = new THREE.Vector3(...toUnit(this.lng, this.latAt(outer))).applyQuaternion(frame);
    const pole = new THREE.Vector3(0, 1, 0).applyQuaternion(frame);
    const right = pole.cross(out).normalize();
    return { out, right, up: new THREE.Vector3().crossVectors(out, right) };
  }

  /** From the map's lens to the space view's own, within the first decade of zoom. */
  lens(outer: number, earthness: number, width: number, height: number): Lens {
    const focal = height / 2 / Math.tan((FOV_DEG / 2) * DEG);
    if (!this.map) return { focal, x: width / 2, y: height / 2 };
    const { view } = this.map;
    const own = 1 - earthness * (1 - smooth(this.floor, this.floor + 1.1, outer));
    const mix = (a: number, b: number) => a + (b - a) * own;
    return {
      focal: Math.exp(mix(Math.log(view.focal), Math.log(focal))),
      x: mix(view.x, width / 2),
      y: mix(view.y, height / 2),
    };
  }

  /** Turns the view by degrees. The visitor's own choice of angle is then kept. */
  turn(lng: number, lat: number, outer: number) {
    this.lat = clamp(this.latAt(outer) + lat, -MAX_LAT, MAX_LAT);
    if (smooth(this.floor + 1.2, this.floor + 3, outer) > 0) this.ease = 0;
    this.lng += lng;
  }

  /** The longitude and latitude in this frame of a direction in three.js space. */
  locate(direction: THREE.Vector3, outer: number, earthness: number) {
    const local = direction
      .clone()
      .normalize()
      .applyQuaternion(this.frame(outer, earthness).invert());
    return {
      lng: Math.atan2(local.x, local.z) / DEG,
      lat: Math.asin(clamp(local.y, -1, 1)) / DEG,
    };
  }

  /** Lets the angle suit each scale again, after a flight to another body. */
  settle() {
    this.ease = 1;
  }
}

/** The shortest way round from one longitude to another, in degrees. */
export const around = (from: number, to: number) => ((((to - from + 540) % 360) + 360) % 360) - 180;
