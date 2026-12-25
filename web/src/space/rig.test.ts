import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { toUnit, type Vec3 } from '../earth/sun';
import { mapView } from '../earth/view';
import { cross, normalize, toThree } from './astro';
import { around, Rig } from './rig';
import { FOV_DEG } from './scale';
import { computeWorld } from './world';

const world = computeWorld(new Date(Date.UTC(2026, 11, 25, 20)));
const { x, y, z } = world.axes.get('earth')!;
const axes = {
  east: new THREE.Vector3(...toThree(z)).negate(),
  north: new THREE.Vector3(...toThree(y)),
  prime: new THREE.Vector3(...toThree(x)),
};
const galactic = new THREE.Vector3(
  ...toThree(normalize(cross(world.galactic.x, world.galactic.y))),
);
/** A direction in three.js space, in the frame that turns with the Earth. */
const onEarth = (v: THREE.Vector3): Vec3 => [
  v.dot(axes.east),
  v.dot(axes.north),
  v.dot(axes.prime),
];
const close = (a: readonly number[], b: readonly number[], digits = 9) =>
  a.forEach((value, i) => expect(value).toBeCloseTo(b[i]!, digits));

describe('the camera of the space view', () => {
  const [lng, lat] = [25, 28];
  const view = mapView({
    lng,
    lat,
    zoom: 2.1,
    fov: 36.87,
    width: 1200,
    height: 800,
    padding: { bottom: 100 },
  });
  const floor = Math.log10(Math.hypot(...view.eye) * 6_371_000);
  const rig = () => {
    const next = new Rig(axes, galactic, floor);
    next.from(view, lng, lat, floor);
    return next;
  };

  it("starts as an exact copy of the map's camera", () => {
    const pose = rig().pose(floor, 1);
    close(onEarth(pose.out), toUnit(lng, lat));
    close(onEarth(pose.right), view.right);
    close(onEarth(pose.up), view.up);
    const lens = rig().lens(floor, 1, 1200, 860);
    close([lens.focal, lens.x, lens.y], [view.focal, view.x, view.y]);
  });
  it('ends up looking at the Milky Way with galactic north up', () => {
    const { out, right, up } = rig().pose(21, 1);
    const angle = Math.asin(out.dot(galactic)) * (180 / Math.PI);
    expect(angle).toBeCloseTo(42, 5);
    expect(right.dot(galactic)).toBeCloseTo(0, 9);
    expect(up.dot(galactic)).toBeGreaterThan(0);
  });
  it('has its own lens once the Earth is small', () => {
    const lens = rig().lens(floor + 1.2, 1, 1200, 860);
    close([lens.focal, lens.x, lens.y], [430 / Math.tan((FOV_DEG * Math.PI) / 360), 600, 430]);
  });
  it('never jumps on the way', () => {
    const moving = rig();
    let last = moving.pose(floor, 1);
    for (let outer = floor; outer < 27; outer += 0.02) {
      const next = moving.pose(outer, 1);
      expect(next.out.angleTo(last.out)).toBeLessThan(0.05);
      expect(next.up.angleTo(last.up)).toBeLessThan(0.05);
      last = next;
    }
  });
  it('comes back to the place it left, however far out it went', () => {
    const travelled = rig();
    for (const outer of [12, 19, 27, 9, floor]) travelled.pose(outer, 1);
    close(onEarth(travelled.pose(floor, 1).out), toUnit(lng, lat));
  });
  it("keeps the visitor's own angle and stops short of the poles", () => {
    const turned = rig();
    turned.turn(40, 200, floor);
    expect(turned.lng).toBe(65);
    expect(turned.lat).toBe(88);
    const { right } = turned.pose(floor, 1);
    expect(right.length()).toBeCloseTo(1, 9);
  });
  it('finds the angles that face a direction', () => {
    const free = rig();
    const wanted = free.pose(13, 0).out.clone();
    const found = free.locate(wanted, 13, 0);
    expect(around(free.lng, found.lng)).toBeCloseTo(0, 6);
  });
  it('goes the short way round', () => {
    expect(around(170, -170)).toBe(20);
    expect(around(-170, 170)).toBe(-20);
    expect(around(0, 725)).toBe(5);
  });
});
