// The space view's own three.js materials: soft points, orbits that fade behind
// their planet, Saturn's rings with the planet's shadow on them, and glows.

import * as THREE from 'three';

const VERTEX_DEPTH = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>`;
const FRAGMENT_DEPTH = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>`;

/** Round, soft points that add up like light. Needs a normalised `color` attribute. */
export function pointMaterial(size: number, additive = true): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uSize: { value: size },
      uRatio: { value: 1 },
      uOpacity: { value: 1 },
      /** 0 to 1: dims what lies near the middle of the view, where points pile up. */
      uCrowd: { value: 0 },
    },
    vertexShader: /* glsl */ `${VERTEX_DEPTH}
attribute vec3 color;
varying vec3 vColour;
uniform float uSize, uRatio, uCrowd;
void main() {
  float away = length((modelMatrix * vec4(position, 0.0)).xyz);
  vColour = color * mix(1.0, 0.05 + 0.95 * smoothstep(0.0, 0.2, away), uCrowd);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uSize * uRatio;
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: /* glsl */ `${FRAGMENT_DEPTH}
varying vec3 vColour;
uniform float uOpacity;
void main() {
  #include <logdepthbuf_fragment>
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(vColour, exp(-r * r * 2.6) * uOpacity * step(r, 1.0));
}`,
  });
}

/** An orbit, brightest just behind the body that is on it. */
export function orbitMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uColour: { value: new THREE.Color() },
      uAt: { value: 0 },
      uOpacity: { value: 1 },
      /** 0 for an even ring, 1 for the fading trail. */
      uTrail: { value: 1 },
    },
    vertexShader: /* glsl */ `${VERTEX_DEPTH}
attribute float along;
varying float vAlong;
void main() {
  vAlong = along;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: /* glsl */ `${FRAGMENT_DEPTH}
varying float vAlong;
uniform vec3 uColour;
uniform float uAt, uOpacity, uTrail;
void main() {
  #include <logdepthbuf_fragment>
  float behind = fract(uAt - vAlong);
  float trail = 0.22 + 0.78 * pow(1.0 - behind, 1.8);
  gl_FragColor = vec4(uColour, uOpacity * mix(1.0, trail, uTrail));
}`,
  });
}

/** Saturn's rings: lit by the Sun, and dark where the planet stands in its way. */
export function ringMaterial(map: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    uniforms: { uMap: { value: map }, uSun: { value: new THREE.Vector3(1, 0, 0) } },
    vertexShader: /* glsl */ `${VERTEX_DEPTH}
varying vec2 vUv;
varying vec3 vAt;
void main() {
  vUv = uv;
  vAt = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: /* glsl */ `${FRAGMENT_DEPTH}
varying vec2 vUv;
varying vec3 vAt;
uniform sampler2D uMap;
uniform vec3 uSun; // from the planet, in the ring's own frame
void main() {
  #include <logdepthbuf_fragment>
  vec4 ring = texture2D(uMap, vUv);
  float towards = dot(vAt, uSun);
  float aside = length(vAt - towards * uSun);
  float shadow = towards < 0.0 ? smoothstep(0.985, 1.015, aside) : 1.0;
  gl_FragColor = vec4(ring.rgb * mix(0.05, 0.92, shadow), ring.a);
  #include <colorspace_fragment>
}`,
  });
}

/** A round glow. `stops` are [distance from the centre, colour] from 0 to 1. */
export function glowTexture(stops: readonly (readonly [number, string])[]): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(128, 128, 0, 128, 128, 128);
    for (const [at, colour] of stops) gradient.addColorStop(at, colour);
    context.fillStyle = gradient;
    context.fillRect(0, 0, 256, 256);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** A picture or glow added to the scene like light, so black shows nothing. */
export const lightMaterial = (map: THREE.Texture | null) =>
  new THREE.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
