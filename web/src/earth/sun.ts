// Where the Sun and the stars are, seen from the turning Earth. The map and the
// space view both light Earth from here, so day and night are the real ones.

const RAD = Math.PI / 180;

export type Vec3 = [number, number, number];

const daysSince2000 = (time: number) => time / 86_400_000 + 2_440_587.5 - 2_451_545;
const turn = (degrees: number) => ((degrees % 360) + 360) % 360;

/** Greenwich sidereal time in degrees: the right ascension overhead at longitude 0. */
export function siderealDeg(time: number): number {
  return turn(280.46061837 + 360.98564736629 * daysSince2000(time));
}

/**
 * The point on Earth where the Sun is straight overhead. The Astronomical
 * Almanac's low-precision formula, good to about 0.01 degrees until 2050.
 */
export function sunPoint(time: number): { lng: number; lat: number } {
  const n = daysSince2000(time);
  const anomaly = (357.528 + 0.9856003 * n) * RAD;
  const longitude =
    (280.46 + 0.9856474 * n + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD;
  const tilt = (23.439 - 0.0000004 * n) * RAD;
  const ra = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude)) / RAD;
  const lng = turn(ra - siderealDeg(time) + 180) - 180;
  return { lng, lat: Math.asin(Math.sin(tilt) * Math.sin(longitude)) / RAD };
}

/**
 * Unit vector to a place, in the frame MapLibre's globe uses: y to the north
 * pole, z to longitude 0, x to longitude 90 east.
 */
export function toUnit(lng: number, lat: number): Vec3 {
  const cos = Math.cos(lat * RAD);
  return [Math.sin(lng * RAD) * cos, Math.sin(lat * RAD), Math.cos(lng * RAD) * cos];
}

export function toLngLat([x, y, z]: Vec3): { lng: number; lat: number } {
  return { lng: Math.atan2(x, z) / RAD, lat: Math.asin(Math.max(-1, Math.min(1, y))) / RAD };
}
