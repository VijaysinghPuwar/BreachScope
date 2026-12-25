// The belts and galaxy clusters. Seeded, so they look the same every time. They
// show structure and spread, not catalogued objects, and the page says so.

import * as THREE from 'three';
import { random } from './random';

function gaussian(next: () => number) {
  const u = Math.max(1e-9, next());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
}

function geometry(positions: number[], colours?: number[]) {
  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (colours) result.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  return result;
}

/** A belt of small bodies around the Sun, in AU, in the ecliptic (y up). */
export function buildBelt(
  innerAu: number,
  outerAu: number,
  tiltDeg: number,
  seed: number,
): THREE.BufferGeometry {
  const next = random(seed);
  const positions: number[] = [];
  for (let n = 0; n < 2_500; n++) {
    const r = innerAu + (outerAu - innerAu) * (0.5 + gaussian(next) * 0.22);
    const theta = next() * Math.PI * 2;
    const tilt = (gaussian(next) * tiltDeg * Math.PI) / 360;
    const node = next() * Math.PI * 2;
    positions.push(
      r * Math.cos(theta),
      r * Math.sin(tilt) * Math.sin(theta - node),
      -r * Math.sin(theta),
    );
  }
  return geometry(positions);
}

/** Galaxies of a cluster in a unit sphere, packed towards the centre. */
export function buildCluster(seed: number): THREE.BufferGeometry {
  const next = random(seed);
  const positions: number[] = [];
  const colours: number[] = [];
  const colour = new THREE.Color('#e3d4b8');
  for (let n = 0; n < 140; n++) {
    const r = next() ** 1.8;
    const u = next() * 2 - 1;
    const phi = next() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    positions.push(r * s * Math.cos(phi), r * u, r * s * Math.sin(phi));
    const dim = 0.6 + 0.4 * next();
    colours.push(colour.r * dim, colour.g * dim, colour.b * dim);
  }
  return geometry(positions, colours);
}
