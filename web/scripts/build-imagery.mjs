// Builds every picture and catalogue the globe and the space view draw, from
// their public sources. Run it only to change them; the results are committed.
//
//   npm run imagery
//
// Downloads go to .cache/imagery and are reused. Pictures are processed in the
// Chromium that Playwright already installs, so there is nothing else to add.
// Who made what is listed on the About page (src/data/credits.ts).

import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { FloatType } from 'three';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';

const CACHE = '.cache/imagery';
const EARTH = 'src/earth/assets';
const SPACE = 'src/space/assets';
const GIBS =
  'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap' +
  '&VERSION=1.1.1&SRS=EPSG:4326&STYLES=&WIDTH=2048&HEIGHT=2048';
const COMMONS = 'https://commons.wikimedia.org/wiki/Special:FilePath/';
const HUBBLE = 'https://cdn.esahubble.org/archives/images/screen/';
const ESO = 'https://cdn.eso.org/images/';
const SDSS = 'https://skyserver.sdss.org/dr18/SkyServerWS/SearchTools/SqlSearch?format=csv&cmd=';

for (const folder of [CACHE, EARTH, SPACE]) await mkdir(folder, { recursive: true });

async function cached(name, url) {
  const file = join(CACHE, name);
  if (!existsSync(file)) {
    console.log('downloading', name);
    const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    await writeFile(file, Buffer.from(await response.arrayBuffer()));
    // These are free services for people. Do not hurry them.
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  return readFile(file);
}

const browser = await chromium.launch();
const page = await browser.newPage();
await page.evaluate(() => {
  const kB = 32768;
  window.toBase64 = async (canvas, quality) => {
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += kB)
      text += String.fromCharCode(...bytes.subarray(i, i + kB));
    return btoa(text);
  };
  window.load = async (url) => createImageBitmap(await (await fetch(url)).blob());
  window.surface = (width, height) => {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    return [canvas, context];
  };
});
const dataUrl = (bytes, type) => `data:${type};base64,${bytes.toString('base64')}`;
async function save(folder, name, encoded) {
  const bytes = Buffer.from(encoded, 'base64');
  await writeFile(join(folder, name), bytes);
  console.log(name, Math.round(bytes.length / 1024), 'kB');
}

// ------------------------------------------------------------------ Earth

/** One layer as eight 90 degree squares, four across and two down. */
async function squares(kind, layer, extra) {
  const parts = [];
  const png = extra.includes('png');
  for (let y = 0; y < 2; y++)
    for (let x = 0; x < 4; x++) {
      const [west, north] = [-180 + x * 90, 90 - y * 90];
      const bytes = await cached(
        `${kind}_${x}_${y}.${png ? 'png' : 'jpg'}`,
        `${GIBS}&LAYERS=${layer}&BBOX=${west},${north - 90},${west + 90},${north}&${extra}`,
      );
      parts.push({ x, y, url: dataUrl(bytes, png ? 'image/png' : 'image/jpeg') });
    }
  return parts;
}

async function earth({ parts, width, quality, lights }) {
  const [canvas, context] = window.surface(width, width / 2);
  const side = width / 4;
  for (const { x, y, url } of parts)
    context.drawImage(await window.load(url), x * side, y * side, side, side);
  if (lights)
    // Black Marble shows cities on a moonlit, purple-blue Earth. City light is
    // warm or white; the ground under it never is. Keep only the light.
    for (let row = 0; row < width / 2; row += 256) {
      const data = context.getImageData(0, row, width, 256);
      const p = data.data;
      for (let i = 0; i < p.length; i += 4) {
        const [r, g, b] = [p[i], p[i + 1], p[i + 2]];
        const warm = Math.max(0, r - b * 0.96 - 2) * 2.2;
        const bright = Math.max(0, Math.min(r, g, b) - 96) * 1.3;
        p[i] = p[i + 1] = p[i + 2] = Math.min(255, warm + bright);
      }
      context.putImageData(data, 0, row);
    }
  return window.toBase64(canvas, quality);
}

const day = await squares('day', 'BlueMarble_ShadedRelief_Bathymetry', 'FORMAT=image/jpeg');
const night = await squares('night', 'VIIRS_Black_Marble', 'FORMAT=image/png&TIME=2016-01-01');
for (const [name, parts, sizes, lights] of [
  ['day', day, { 2048: 0.72, 4096: 0.66, 8192: 0.5 }, false],
  ['night', night, { 2048: 0.72, 4096: 0.62 }, true],
])
  for (const [width, quality] of Object.entries(sizes))
    await save(
      EARTH,
      `${name}-${width}.webp`,
      await page.evaluate(earth, { parts, width: Number(width), quality, lights }),
    );

// -------------------------------------------------------------------- Sky

// The Milky Way with its bright stars removed: the stars are drawn as points.
const exr = await cached(
  'sky.exr',
  'https://svs.gsfc.nasa.gov/vis/a000000/a004800/a004851/milkyway_2020_4k.exr',
);
const loader = new EXRLoader().setDataType(FloatType);
const sky = loader.parse(exr.buffer.slice(exr.byteOffset, exr.byteOffset + exr.byteLength));
const graded = Buffer.alloc(sky.width * sky.height * 4);
const lightAt = (x, y) => {
  // Rows come bottom first. The picture runs on across its left and right edges.
  const row = sky.height - 1 - Math.min(sky.height - 1, Math.max(0, y));
  const at = (row * sky.width + ((x + sky.width) % sky.width)) * 4;
  return [at, 0.2126 * sky.data[at] + 0.7152 * sky.data[at + 1] + 0.0722 * sky.data[at + 2]];
};
const around = new Float32Array(9);
for (let y = 0; y < sky.height; y++)
  for (let x = 0; x < sky.width; x++) {
    for (let v = -1, i = 0; v <= 1; v++)
      for (let u = -1; u <= 1; u++) around[i++] = lightAt(x + u, y + v)[1];
    const [at, own] = lightAt(x, y);
    // What is left of single stars would double those drawn on top.
    const light = Math.min(own, around.sort()[4] * 1.15);
    // The empty sky goes to black, and the bright core levels off well before
    // white. Done here, on the full range, and not in the shader, where it would
    // bring out the marks of the compression.
    const shown = 1 - Math.exp(-((Math.max(0, light - 0.012) / 0.1) ** 0.95));
    const out = (y * sky.width + x) * 4;
    [0.86, 0.97, 1.18].forEach((tint, c) => {
      const muted = 1 + (sky.data[at + c] / Math.max(1e-5, own) - 1) * 0.42;
      graded[out + c] = Math.min(255, 255 * 0.72 * shown * tint * muted);
    });
    graded[out + 3] = 255;
  }
for (const [width, quality] of [
  [4096, 0.5],
  [2048, 0.72],
])
  await save(
    EARTH,
    `sky-${width}.webp`,
    await page.evaluate(
      async ({ raw, from, width, quality }) => {
        const [canvas, context] = window.surface(from, from / 2);
        const bytes = Uint8ClampedArray.from(atob(raw), (c) => c.charCodeAt(0));
        context.putImageData(new ImageData(bytes, from, from / 2), 0, 0);
        const [out, draw] = window.surface(width, width / 2);
        draw.drawImage(canvas, 0, 0, width, width / 2);
        return window.toBase64(out, quality);
      },
      { raw: graded.toString('base64'), from: sky.width, width, quality },
    ),
  );

// ---------------------------------------------------------------- Planets

const scope = (name) => `${COMMONS}Solarsystemscope%20texture%202k%20${encodeURIComponent(name)}`;
/** [source, width, quality, saturation, contrast, brightness]; fill covers land never seen. */
const planets = {
  sun: { url: scope('sun.jpg'), width: 1024, quality: 0.6, grade: [0.55, 0.55, 1.5] },
  mercury: { url: scope('mercury.jpg'), width: 2048, quality: 0.35, grade: [1, 1.05, 1] },
  venus: { url: scope('venus atmosphere.jpg'), width: 1024, quality: 0.7, grade: [0.7, 1, 1] },
  moon: {
    url: 'https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_2k.jpg',
    width: 2048,
    quality: 0.55,
    grade: [0.8, 1.15, 0.82],
  },
  mars: { url: scope('mars.jpg'), width: 2048, quality: 0.6, grade: [0.62, 1, 1.12] },
  jupiter: { url: scope('jupiter.jpg'), width: 2048, quality: 0.7, grade: [1.1, 1.05, 1] },
  saturn: { url: scope('saturn.jpg'), width: 1024, quality: 0.75, grade: [0.9, 1, 0.97] },
  uranus: { url: scope('uranus.jpg'), width: 512, quality: 0.8, grade: [0.8, 1, 1] },
  neptune: {
    url: scope('neptune.jpg'),
    width: 1024,
    quality: 0.8,
    grade: [0.5, 0.85, 1.35],
    // Voyager's pictures were coloured too blue: Irwin et al. 2024.
    tint: [0.8, 1.08, 1],
  },
  pluto: {
    url: `${COMMONS}Pluto%20color%20mapmosaic.jpg?width=2048`,
    width: 2048,
    quality: 0.6,
    grade: [0.8, 1, 1.05],
    fill: true,
  },
  io: {
    url: `${COMMONS}Io%20modest%20scale%20map%20Io%20SSI-only%20color%20SIMP0%20med.cub.jpg`,
    width: 1024,
    quality: 0.65,
    grade: [0.75, 1, 1.05],
    fill: true,
  },
  ganymede: {
    url: `${COMMONS}${encodeURIComponent('Map of Ganymede by Björn Jónsson.jpg')}`,
    width: 1024,
    quality: 0.65,
    grade: [0.9, 1, 1],
  },
  callisto: {
    url: `${COMMONS}Callisto%20USGS%20global%20small.jpg`,
    width: 1024,
    quality: 0.65,
    grade: [1, 1, 1],
    tint: [1.3, 1.22, 1.1],
    fill: true,
  },
  triton: {
    url: `${COMMONS}Triton%20map%20no%20grid.jpg?width=1920`,
    width: 1024,
    quality: 0.65,
    grade: [0.5, 0.95, 1.1],
    fill: true,
  },
};

async function planet({ url, width, quality, grade, fill, tint = [1, 1, 1] }) {
  const height = width / 2;
  const [canvas, context] = window.surface(width, height);
  const [saturation, contrast, brightness] = grade;
  context.filter = `saturate(${saturation}) contrast(${contrast}) brightness(${brightness})`;
  context.drawImage(await window.load(url), 0, 0, width, height);
  context.filter = 'none';
  const data = context.getImageData(0, 0, width, height);
  const p = data.data;
  if (fill) {
    // No spacecraft has photographed all of this world. Continue the nearest
    // colours into the gap and fade them to the average, inventing no detail.
    const known = (i) => p[i] + p[i + 1] + p[i + 2] > 30;
    const mean = [0, 0, 0];
    let count = 0;
    for (let i = 0; i < p.length; i += 4)
      if (known(i)) {
        for (let c = 0; c < 3; c++) mean[c] += p[i + c];
        count++;
      }
    mean.forEach((_, c) => (mean[c] /= count));
    const reach = Math.round(height * 0.02);
    for (const down of [true, false]) {
      // Walk in from each pole while everything is still black.
      const edge = new Array(width).fill(0);
      for (let x = 0; x < width; x++) {
        // Dark ground can look like a gap, so land starts at a run of known pixels.
        let [n, run] = [0, 0];
        for (; n < height * 0.75 && run < 8; n++)
          run = known(((down ? height - 1 - n : n) * width + x) * 4) ? run + 1 : 0;
        edge[x] = n > 8 ? n - 8 + reach : 0;
      }
      const colours = edge.map((n, x) => {
        const sum = [0, 0, 0];
        let seen = 0;
        for (let dx = -30; dx <= 30; dx++)
          for (let k = 0; k < 8; k++) {
            const column = (x + dx + width) % width;
            const y = Math.min(height - 1, edge[column] + k);
            const i = ((down ? height - 1 - y : y) * width + column) * 4;
            if (!known(i)) continue;
            for (let c = 0; c < 3; c++) sum[c] += p[i + c];
            seen++;
          }
        return seen ? sum.map((v) => v / seen) : mean;
      });
      for (let x = 0; x < width; x++)
        for (let k = 0; k < edge[x]; k++) {
          const y = down ? height - 1 - k : k;
          const t = Math.min(1, (edge[x] - k) / (height * 0.16));
          const i = (y * width + x) * 4;
          for (let c = 0; c < 3; c++) p[i + c] = colours[x][c] + (mean[c] - colours[x][c]) * t;
        }
    }
  }
  if (tint.some((v) => v !== 1))
    for (let i = 0; i < p.length; i += 4)
      for (let c = 0; c < 3; c++) p[i + c] = Math.min(255, p[i + c] * tint[c]);
  context.putImageData(data, 0, 0);
  return window.toBase64(canvas, quality);
}
for (const [name, { url, ...options }] of Object.entries(planets)) {
  const bytes = await cached(`planet-${name}.jpg`, url);
  await save(
    SPACE,
    `${name}.webp`,
    await page.evaluate(planet, { url: dataUrl(bytes, 'image/jpeg'), ...options }),
  );
}
// --------------------------------------------------------------- Galaxies

/** [source, share of the picture kept, centre x, centre y, black level] */
const galaxies = {
  m31: [`${COMMONS}Andromeda%20Galaxy%20(with%20h-alpha).jpg?width=1600`, 1, 0.5, 0.5, 44],
  m33: [`${ESO}screen/eso1424a.jpg`, 1, 0.5, 0.5, 34],
  m51: [`${HUBBLE}heic0506a.jpg`, 1, 0.5, 0.5, 20],
  m81: [`${HUBBLE}heic0710a.jpg`, 1, 0.5, 0.48, 18],
  m82: [`${HUBBLE}heic0604a.jpg`, 1, 0.5, 0.5, 18],
  m101: [`${HUBBLE}heic0602a.jpg`, 1, 0.48, 0.5, 26],
  m104: [`${HUBBLE}opo0328a.jpg`, 1, 0.5, 0.5, 24],
  ngc1300: [`${HUBBLE}opo0501a.jpg`, 1, 0.5, 0.5, 20],
  ngc253: [`${ESO}screen/eso1025a.jpg`, 1, 0.48, 0.5, 26],
  ngc6822: [`${ESO}screen/eso0938a.jpg`, 0.62, 0.48, 0.5, 60],
  'cen-a': [`${ESO}screen/eso1221a.jpg`, 0.85, 0.52, 0.52, 34],
  m87: [`${ESO}screen/eso1525a.jpg`, 0.4, 0.5, 0.5, 60],
  lmc: [`${ESO}screen/eso1914a.jpg`, 0.9, 0.5, 0.46, 40],
  smc: [`${ESO}screen/eso1714a.jpg`, 0.85, 0.5, 0.5, 40],
};
async function galaxy({ url, share, cx, cy, black, size, quality }) {
  const image = await window.load(url);
  const side = Math.max(image.width, image.height) * share;
  const [canvas, context] = window.surface(size, size);
  context.fillStyle = '#000';
  context.fillRect(0, 0, size, size);
  const scale = size / side;
  context.drawImage(
    image,
    size / 2 - image.width * cx * scale,
    size / 2 - image.height * cy * scale,
    image.width * scale,
    image.height * scale,
  );
  // Take the sky background to true black and fade the picture's own edges, so
  // no rectangle shows where it is added to the scene.
  const data = context.getImageData(0, 0, size, size);
  const p = data.data;
  const [w, h] = [image.width, image.height].map((n) => Math.min(size, n * scale) / 2);
  const smooth = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const [dx, dy] = [(x - size / 2) / w, (y - size / 2) / h];
      const r = Math.max(Math.hypot(dx, dy), Math.abs(dx) ** 3, Math.abs(dy) ** 3);
      const keep = smooth(Math.min(1, Math.max(0, (1 - r) / 0.45)));
      for (let c = 0; c < 3; c++)
        p[i + c] = Math.max(0, ((p[i + c] - black) * 255) / (255 - black)) * keep;
    }
  context.putImageData(data, 0, 0);
  return window.toBase64(canvas, quality);
}
for (const [name, [url, share, cx, cy, black]] of Object.entries(galaxies)) {
  const bytes = await cached(`galaxy-${name}.jpg`, url);
  const options = { url: dataUrl(bytes, 'image/jpeg'), share, cx, cy, black };
  await save(
    SPACE,
    `${name}.webp`,
    await page.evaluate(galaxy, { ...options, size: 640, quality: 0.72 }),
  );
}
const above = await cached('galaxy-milkyway-top.jpg', `${ESO}large/eso1339g.jpg`);
await save(
  SPACE,
  'milky-way.webp',
  await page.evaluate(galaxy, {
    url: dataUrl(above, 'image/jpeg'),
    share: 1,
    cx: 0.5,
    cy: 0.5,
    black: 4,
    size: 1024,
    quality: 0.7,
  }),
);
await browser.close();

// ------------------------------------------------------------- Catalogues

const rad = Math.PI / 180;
/** Writes a sky direction as three int16, J2000 equatorial. */
function direction(buffer, offset, raDeg, decDeg) {
  const [ra, dec] = [raDeg * rad, decDeg * rad];
  [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)].forEach((v, axis) =>
    buffer.writeInt16LE(Math.round(v * 32767), offset + axis * 2),
  );
}

// Stars, ten bytes each: direction, distance as uint16 (log scale, 0 when
// unknown), magnitude and colour as uint8. src/earth/stars.ts unpacks them.
const [header, ...rows] = (
  await cached(
    'hyg.csv',
    'https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/CURRENT/hygdata_v41.csv',
  )
)
  .toString('utf8')
  .trim()
  .split('\n');
const columns = header.split(',').map((name) => name.replaceAll('"', ''));
const cells = (row) => row.match(/("[^"]*"|[^,]*)(,|$)/g).map((cell) => cell.replace(/,$/, ''));
const stars = rows
  .map((row) => {
    const values = cells(row);
    return Object.fromEntries(
      ['id', 'dist', 'mag', 'ci', 'ra', 'dec'].map((name) => [
        name,
        Number(values[columns.indexOf(name)]),
      ]),
    );
  })
  .filter((star) => star.id !== 0 && star.mag <= 6.5)
  .sort((a, b) => a.mag - b.mag);
const packed = Buffer.alloc(stars.length * 10);
stars.forEach((star, index) => {
  const offset = index * 10;
  direction(packed, offset, star.ra * 15, star.dec);
  // HYG writes 100000 for stars without a usable parallax.
  const known = star.dist > 0 && star.dist < 100_000;
  packed.writeUInt16LE(known ? 1 + Math.round(Math.log10(star.dist) * 13_000) : 0, offset + 6);
  packed.writeUInt8(Math.round((star.mag + 1.5) * 31), offset + 8);
  const colour = Math.min(2, Math.max(-0.4, star.ci || 0.6));
  packed.writeUInt8(Math.round((colour + 0.4) * 106), offset + 9);
});
await writeFile(join(EARTH, 'stars.bin'), packed);
console.log('stars.bin', stars.length, 'stars', Math.round(packed.length / 1024), 'kB');

// Galaxies and quasars from the Sloan survey, eight bytes each: direction and
// comoving distance as uint16 (log scale of millions of light-years).
/** Comoving distance in millions of light-years, for the Planck 2018 cosmology. */
function comovingMly(z) {
  const [H0, matter] = [67.66, 0.3111];
  const n = 400;
  let sum = 0;
  for (let i = 0; i < n; i++)
    sum += 1 / Math.sqrt(matter * (1 + ((i + 0.5) * z) / n) ** 3 + 1 - matter);
  return ((299_792.458 / H0) * sum * z * 3.26156) / n;
}
const survey = [];
for (const [name, kind, where, most] of [
  ['galaxies.csv', 'GALAXY', 'z>0.01 and z<1.2 and fiberID%131=7', 15_000],
  ['quasars.csv', 'QSO', 'z>0.4 and z<6 and fiberID%61=7', 12_000],
]) {
  const query = `select ra,dec,z from SpecObj where class='${kind}' and zWarning=0 and ${where}`;
  const lines = (await cached(name, SDSS + encodeURIComponent(query)))
    .toString('utf8')
    .trim()
    .split('\n')
    .filter((line) => /^[\d.-]+,/.test(line));
  // Evenly spread through the file, so no part of the sky is favoured.
  for (let i = 0; i < Math.min(most, lines.length); i++)
    survey.push(lines[Math.floor((i * lines.length) / Math.min(most, lines.length))]);
}
const far = Buffer.alloc(survey.length * 8);
survey.forEach((line, index) => {
  const [ra, dec, z] = line.split(',').map(Number);
  direction(far, index * 8, ra, dec);
  far.writeUInt16LE(Math.round(Math.log10(comovingMly(z)) * 13_000), index * 8 + 6);
});
await writeFile(join(SPACE, 'survey.bin'), far);
console.log('survey.bin', survey.length, 'objects', Math.round(far.length / 1024), 'kB');
