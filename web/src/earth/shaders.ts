// GLSL for the Earth, the stars and the places on it. The map and the space view
// run exactly this code, so one can take over from the other without a visible
// change. Colours are written as they appear on screen (sRGB), premultiplied.

/** One triangle that covers the picture. */
export const COVER = /* glsl */ `#version 300 es
out vec2 vClip;
void main() {
  vClip = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(vClip, 0.0, 1.0);
}`;

const CAMERA = /* glsl */ `
uniform vec3 uEye, uAxis, uRight, uUp;
// Tangent of the half angles, and where the camera points, in clip space.
uniform vec2 uHalf, uShift;
vec3 rayAt(vec2 clip) {
  vec2 at = (clip - uShift) * uHalf;
  return normalize(uAxis + at.x * uRight + at.y * uUp);
}
vec4 clipOf(vec3 to) {
  float depth = dot(to, uAxis);
  return vec4(
    vec2(dot(to, uRight), dot(to, uUp)) / uHalf + uShift * depth,
    0.0,
    depth
  );
}`;

export const SKY = /* glsl */ `#version 300 es
precision highp float;
in vec2 vClip;
out vec4 colour;
${CAMERA}
uniform sampler2D uLuma, uChroma;
uniform vec2 uTurn; // cosine and sine of the Earth's rotation
uniform float uLight, uHollow;
const float PI = 3.14159265359;

/**
 * The picture is stretched several times over, where plain filtering shows its
 * pixels as diamonds. This weighs sixteen of them in four reads.
 */
float smoothly(sampler2D image, vec2 uv) {
  vec2 size = vec2(textureSize(image, 0));
  vec2 at = uv * size - 0.5;
  vec2 f = fract(at);
  at -= f;
  vec2 g = 1.0 - f;
  vec2 w0 = g * g * g / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 s0 = w0 + w1, s1 = w2 + w3;
  vec2 a = (at - 0.5 + w1 / s0) / size, b = (at + 1.5 + w3 / s1) / size;
  return s0.y * (s0.x * textureLod(image, a, 0.0).r + s1.x * textureLod(image, vec2(b.x, a.y), 0.0).r) +
         s1.y * (s0.x * textureLod(image, vec2(a.x, b.y), 0.0).r + s1.x * textureLod(image, b, 0.0).r);
}

void main() {
  vec3 ray = rayAt(vClip);
  // The map draws its own ground under this, which shows through close up.
  if (uHollow > 0.5 && dot(uEye, ray) < 0.0 && length(cross(uEye, ray)) < 1.0) discard;
  vec2 east = vec2(ray.z * uTurn.x - ray.x * uTurn.y, ray.z * uTurn.y + ray.x * uTurn.x);
  // Right ascension runs to the left, as it does when you look up.
  float u = 0.5 - atan(east.y, east.x) / (2.0 * PI);
  float v = 0.5 - asin(clamp(ray.y, -1.0, 1.0)) / PI;
  float y = smoothly(uLuma, vec2(u, v));
  vec2 c = textureLod(uChroma, vec2(u, v), 0.0).rg - 0.50196;
  float r = y + 1.402 * c.y, b = y + 1.772 * c.x;
  vec3 sky = max(vec3(r, (y - 0.299 * r - 0.114 * b) / 0.587, b), 0.0);
  // So dark and smooth a picture shows its steps on a screen. Noise of less than
  // one step hides them.
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  colour = vec4(vec3(0.010, 0.013, 0.022) + sky * uLight + noise / 255.0, 1.0);
}`;

export const STARS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 aDirection;
layout(location = 1) in float aDistance;
layout(location = 2) in float aMagnitude;
layout(location = 3) in vec3 aColour;
out vec4 vColour;
out float vSize;
${CAMERA}
uniform vec2 uTurn;
uniform vec3 uFrom; // the camera, in light-years from the Sun, equatorial
uniform float uRatio, uLight, uHollow;
void main() {
  vec3 to = aDirection * aDistance - uFrom;
  float far = max(length(to), 1e-6);
  to /= far;
  vec3 way = vec3(to.y * uTurn.x - to.x * uTurn.y, to.z, to.x * uTurn.x + to.y * uTurn.y);
  vec4 at = clipOf(way);
  bool hidden = uHollow > 0.5 && dot(uEye, way) < 0.0 && length(cross(uEye, way)) < 1.0;
  float magnitude = aMagnitude + 5.0 * log(far / aDistance) / log(10.0);
  float light = clamp((6.8 - magnitude) / 8.0, 0.0, 1.15);
  vSize = uRatio * (1.9 + 8.0 * light * light * light);
  // Blackbody colours are stronger than what an eye sees in a star.
  vColour = vec4(mix(vec3(1.0), aColour, 0.7), uLight * (0.34 + 0.9 * light));
  gl_PointSize = vSize;
  gl_Position = at.w > 0.0 && magnitude < 7.5 && !hidden ? at : vec4(2.0, 2.0, 0.0, 1.0);
}`;

export const STAR_DOT = /* glsl */ `#version 300 es
precision highp float;
in vec4 vColour;
in float vSize;
out vec4 colour;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float core = exp(-r * r * mix(3.0, 14.0, clamp((vSize - 3.0) / 9.0, 0.0, 1.0)));
  float light = (core + 0.22 * max(0.0, 1.0 - r)) * vColour.a;
  colour = vec4(vColour.rgb * light, 0.0);
}`;

/** `FLAT` draws the Mercator map; without it, the globe. */
export const EARTH = (flat: boolean) => /* glsl */ `#version 300 es
precision highp float;
${flat ? '#define FLAT' : ''}
in vec2 vClip;
out vec4 colour;
${CAMERA}
uniform vec3 uSun;
uniform sampler2D uLuma, uChroma, uNight;
uniform float uOpacity, uPixel;
uniform vec4 uFlat; // centre, and half the picture's size, in Mercator units
uniform vec3 uDepth; // Earth radii to depth: scale, factor, on or off
const float PI = 3.14159265359;

vec3 dayColour(vec2 at, vec2 dx, vec2 dy) {
  float y = textureGrad(uLuma, at, dx, dy).r;
  vec2 c = textureGrad(uChroma, at, dx, dy).rg - 0.50196;
  float r = y + 1.402 * c.y;
  float b = y + 1.772 * c.x;
  return clamp(vec3(r, (y - 0.299 * r - 0.114 * b) / 0.587, b), 0.0, 1.0);
}

/** The ground at n, lit by the Sun, seen from "eye". nx and ny: how n changes by pixel. */
vec3 ground(vec3 n, vec3 nx, vec3 ny, vec3 eye) {
  vec2 at = vec2(atan(n.x, n.z) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(n.y, -1.0, 1.0)) / PI);
  // Worked out from n, because "at" jumps at 180 degrees and at the poles.
  float ring = max(1e-5, n.x * n.x + n.z * n.z);
  vec2 dx = vec2((nx.x * n.z - n.x * nx.z) / ring / (2.0 * PI), -nx.y / sqrt(ring) / PI);
  vec2 dy = vec2((ny.x * n.z - n.x * ny.z) / ring / (2.0 * PI), -ny.y / sqrt(ring) / PI);

  vec3 day = dayColour(at, dx, dy);
  float water = smoothstep(0.02, 0.16, day.b - day.r);
  // Deep, slightly blue seas and calm land, so the records stay the brightest
  // thing on the map.
  float grey = dot(day, vec3(0.299, 0.587, 0.114));
  day = mix(vec3(grey), day, mix(0.86, 0.78, water));
  day = mix(pow(day, vec3(1.08)) * vec3(0.96, 0.97, 0.98), day * vec3(0.55, 0.76, 0.92), water);

  float height = dot(n, uSun);
  float lit = smoothstep(-0.06, 0.34, height);
  float dusk = smoothstep(-0.16, 0.02, height) * (1.0 - smoothstep(0.02, 0.3, height));
  vec3 light = mix(vec3(0.0), vec3(1.0), lit) + dusk * vec3(0.20, 0.10, 0.07);
  vec3 ground = day * light * (0.62 + 0.3 * max(height, 0.0));

  // The Sun's reflection on the sea.
  vec3 half_ = normalize(uSun + eye);
  float shine = pow(max(dot(n, half_), 0.0), 110.0) * water * lit;
  ground += shine * vec3(0.13, 0.13, 0.115);

  // Night: moonlight just bright enough to read the coasts, and the cities.
  float dark = 1.0 - smoothstep(-0.13, 0.07, height);
  vec3 moon = grey * vec3(0.16, 0.21, 0.33) + mix(vec3(0.026, 0.031, 0.042), vec3(0.012, 0.019, 0.036), water);
  float city = textureGrad(uNight, at, dx, dy).r;
  vec3 lamps = city * mix(vec3(1.0, 0.62, 0.26), vec3(1.0, 0.88, 0.68), smoothstep(0.25, 0.95, city));
  return ground + (1.0 - lit) * moon + dark * lamps * 0.98;
}

void main() {
#ifdef FLAT
  vec2 m = uFlat.xy + vec2(vClip.x, -vClip.y) * uFlat.zw;
  float along = (m.x - 0.5) * 2.0 * PI;
  float s = PI * (1.0 - 2.0 * m.y);
  float ring = 1.0 / cosh(clamp(s, -20.0, 20.0));
  vec3 n = vec3(sin(along) * ring, tanh(clamp(s, -20.0, 20.0)), cos(along) * ring);
  float inside = step(0.0, m.y) * step(m.y, 1.0);
  colour = vec4(ground(n, dFdx(n), dFdy(n), n), 1.0) * uOpacity * inside;
#else
  vec3 ray = rayAt(vClip);
  // How close the ray passes to the Earth's centre. The cross product stays
  // exact from far away, where the usual quadratic loses its digits.
  vec3 c = cross(uEye, ray);
  float near = length(c);
  float along = -dot(uEye, ray);
  float cover = clamp((1.0 - near) / (uPixel * along) + 0.5, 0.0, 1.0) * step(0.0, along);
  float t = along - sqrt(max(0.0, 1.0 - near * near));
  vec3 n = normalize(uEye + ray * t);

  // Neighbouring pixels are compared before any is left out.
  vec3 nx = dFdx(n), ny = dFdy(n);
  vec3 surface = cover > 0.0 ? ground(n, nx, ny, -ray) : vec3(0.0);
  float height = dot(n, uSun);
  float sunlit = smoothstep(-0.22, 0.42, height);
  float facing = max(0.0, dot(n, -ray));
  // Air: thicker towards the edge, blue by day, warm where the Sun is setting.
  vec3 air = mix(vec3(0.62, 0.36, 0.26), vec3(0.30, 0.56, 0.98), smoothstep(-0.12, 0.26, height));
  float haze = pow(1.0 - facing, 3.2);
  surface = mix(surface, air, haze * 0.62 * sunlit) + air * haze * 0.05;

  // The thin glow outside the edge.
  float above = max(0.0, near - 1.0);
  float glow = 0.62 * exp(-above * 62.0) + 0.20 * exp(-above * 17.0);
  glow *= sunlit * 0.96 + 0.045;
  glow *= step(0.0, along);
  colour = vec4(surface * cover + air * glow * (1.0 - cover), cover) * uOpacity;
  // three.js's logarithmic depth, so its orbits and moons pass behind and in front.
  gl_FragDepth = uDepth.z > 0.0 && cover > 0.5
    ? clamp(log2(1.0 + max(0.0, t * dot(ray, uAxis)) * uDepth.x) * uDepth.y, 0.0, 1.0)
    : 1.0;
#endif
}`;

const HIDDEN = /* glsl */ `
/** 0 where the globe stands between the camera and a point, else 1. */
float seen(vec3 point) {
  vec3 to = point - uEye;
  float far = length(to);
  to /= far;
  vec3 c = cross(uEye, to);
  float near = dot(c, c);
  if (near >= 1.0) return 1.0;
  return step(far - 0.002, -dot(uEye, to) - sqrt(1.0 - near));
}`;

/** Light rising from a place: taller where more records share it. */
export const BEAM = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPlace;
layout(location = 1) in vec4 aLook; // red, green, blue, height
out vec2 vAt;
out vec3 vColour, vPoint;
out float vNear;
${CAMERA}
uniform vec2 uPixels; // half the picture, in pixels
uniform float uRatio, uTall;
void main() {
  float up = float(gl_VertexID / 2);
  float side = float(gl_VertexID % 2) * 2.0 - 1.0;
  vec4 foot = clipOf(aPlace - uEye);
  vec4 tip = clipOf(aPlace * (1.0 + aLook.a * uTall) - uEye);
  vec2 lean = (tip.xy / tip.w - foot.xy / foot.w) * uPixels;
  float reach = length(lean);
  vec2 along = reach > 1e-3 ? lean / reach : vec2(0.0, 1.0);
  vec4 at = up > 0.5 ? tip : foot;
  at.xy += vec2(-along.y, along.x) * side * uRatio * mix(2.4, 1.1, up) / uPixels * at.w;
  vAt = vec2(side, up);
  vColour = aLook.rgb;
  vPoint = aPlace * (1.0 + aLook.a * uTall * up);
  // A beam whose place has gone behind the edge would be a spike from nowhere.
  vNear = smoothstep(1.0, 1.0 + 0.09 * (length(uEye) - 1.0), dot(aPlace, uEye));
  bool drawn = foot.w > 0.0 && tip.w > 0.0 && vNear > 0.0;
  gl_Position = drawn ? vec4(at.xy, 0.0, at.w) : vec4(2.0, 2.0, 0.0, 1.0);
}`;

export const BEAM_LIGHT = /* glsl */ `#version 300 es
precision highp float;
in vec2 vAt;
in vec3 vColour, vPoint;
in float vNear;
out vec4 colour;
uniform vec3 uEye;
uniform float uOpacity;
${HIDDEN}
void main() {
  float edge = 1.0 - vAt.x * vAt.x;
  float fade = pow(1.0 - vAt.y, 1.4);
  float core = smoothstep(0.55, 1.0, edge);
  float light = edge * fade * seen(vPoint) * vNear * uOpacity;
  colour = vec4(mix(vColour, vec3(1.0), core * 0.35) * light, light * 0.35);
}`;

/** The map's dots, for the moment the space view takes over from it. */
export const DOT = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPlace;
layout(location = 1) in vec4 aLook; // red, green, blue, radius in pixels
out vec3 vColour;
out float vRadius;
${CAMERA}
uniform float uRatio;
void main() {
  vColour = aLook.rgb;
  vRadius = aLook.a * uRatio;
  gl_PointSize = 2.0 * (vRadius + uRatio);
  gl_Position = dot(aPlace, uEye) > 1.0 ? clipOf(aPlace - uEye) : vec4(2.0, 2.0, 0.0, 1.0);
}`;

export const DOT_FILL = /* glsl */ `#version 300 es
precision highp float;
in vec3 vColour;
in float vRadius;
out vec4 colour;
uniform float uRatio, uOpacity;
uniform vec3 uRim;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0 * (vRadius + uRatio);
  float fill = clamp(vRadius - r + 0.5, 0.0, 1.0);
  float all = clamp(vRadius + uRatio - r + 0.5, 0.0, 1.0);
  colour = vec4(mix(uRim, vColour, fill), 1.0) * all * uOpacity;
}`;
