// Draws the sky, the Earth and the places on it with plain WebGL. It runs inside
// MapLibre's graphics context and inside three.js's; whoever calls it owns the
// context and restores its own state afterwards.

import { softwareGraphics } from '../lib/device';
import type { Picture } from './decode';
import type { Imagery } from './imagery';
import { siderealDeg, sunPoint, toUnit, type Vec3 } from './sun';
import type { Stars } from './stars';
import type { EarthView } from './view';
import { BEAM, BEAM_LIGHT, COVER, DOT, DOT_FILL, EARTH, SKY, STAR_DOT, STARS } from './shaders';

/** Somewhere records are, with how many share it and the most severe of them. */
export interface Place {
  lng: number;
  lat: number;
  count: number;
  /** Red, green and blue from 0 to 1. */
  colour: Vec3;
  /** The map's dot, in pixels. */
  radius: number;
}

type GL = WebGL2RenderingContext;

/** Rows sent to the graphics card at a time, so a large image never stalls a frame. */
const STRIP = 512;
/** Keeps the brightest part of the Milky Way at a fifth of white, well behind the records. */
const SKY_LIGHT = 0.28;
/** Height of a beam in Earth radii. A place with ten times the records gains a step. */
export const beamHeight = (count: number) => 0.014 + 0.05 * Math.log10(Math.max(1, count));

class Program {
  readonly handle: WebGLProgram;
  private readonly places = new Map<string, WebGLUniformLocation | null>();

  constructor(
    private readonly gl: GL,
    vertex: string,
    fragment: string,
  ) {
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    };
    this.handle = gl.createProgram();
    const parts = [compile(gl.VERTEX_SHADER, vertex), compile(gl.FRAGMENT_SHADER, fragment)];
    for (const part of parts) gl.attachShader(this.handle, part);
    gl.linkProgram(this.handle);
    // Asking for the result now would wait for the driver. It is asked for on
    // first use, after the page has had time to compile it in the background.
    for (const part of parts) gl.deleteShader(part);
  }

  /** Throws the driver's message once, in place of a silent black Earth. */
  check() {
    const { gl, handle } = this;
    if (gl.getProgramParameter(handle, gl.LINK_STATUS) || gl.isContextLost()) return;
    throw new Error(`Earth shader: ${gl.getProgramInfoLog(handle)}`);
  }

  at(name: string) {
    if (!this.places.has(name))
      this.places.set(name, this.gl.getUniformLocation(this.handle, name));
    return this.places.get(name)!;
  }
}

interface Upload {
  imagery: Imagery;
  textures: WebGLTexture[];
  layer: number;
  row: number;
}

export class EarthRenderer {
  /** The width of the day image on the graphics card, 0 before the first. */
  detail = 0;
  private readonly sky: Program;
  private readonly stars: Program;
  private readonly beam: Program;
  private readonly dot: Program;
  private readonly earth: Record<'globe' | 'flat', Program | null> = { globe: null, flat: null };
  private readonly checked = new Set<Program>();
  private readonly blank: WebGLVertexArrayObject;
  /** Brightness and colour. Drawn once both are here. */
  private skyTextures: WebGLTexture[] = [];
  private pendingSky: Picture | null = null;
  private starList: {
    array: WebGLVertexArrayObject;
    buffers: WebGLBuffer[];
    count: number;
  } | null = null;
  private pendingStars: Stars | null = null;
  private placeList: {
    buffers: WebGLBuffer[];
    beams: WebGLVertexArrayObject;
    dots: WebGLVertexArrayObject;
    count: number;
  } | null = null;
  private pendingPlaces: readonly Place[] | null = null;
  private ground: WebGLTexture[] | null = null;
  private upload: Upload | null = null;
  private readonly anisotropy: { name: number; most: number } | null;

  constructor(private readonly gl: GL) {
    this.sky = new Program(gl, COVER, SKY);
    this.stars = new Program(gl, STARS, STAR_DOT);
    this.beam = new Program(gl, BEAM, BEAM_LIGHT);
    this.dot = new Program(gl, DOT, DOT_FILL);
    this.blank = gl.createVertexArray();
    // Sharper towards the edge of the globe, for eight times the reading. A
    // graphics card does that for nothing, a processor does not.
    const extension = softwareGraphics() ? null : gl.getExtension('EXT_texture_filter_anisotropic');
    this.anisotropy = extension && {
      name: extension.TEXTURE_MAX_ANISOTROPY_EXT,
      most: Math.min(8, gl.getParameter(extension.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number),
    };
  }

  /** Compiles what one projection needs, ahead of the first frame that uses it. */
  prepare(kind: 'globe' | 'flat') {
    this.earth[kind] ??= new Program(this.gl, COVER, EARTH(kind === 'flat'));
    return this.earth[kind];
  }

  // Everything below only takes note of its data. The graphics card gets it
  // inside draw(), because outside it the context belongs to someone else.

  setImagery(imagery: Imagery) {
    if (imagery.detail <= Math.max(this.detail, this.upload?.imagery.detail ?? 0)) return;
    this.drop(this.upload?.textures);
    this.upload = { imagery, textures: [], layer: 0, row: 0 };
  }

  setSky(picture: Picture) {
    this.pendingSky = picture;
  }

  setStars(stars: Stars) {
    this.pendingStars = stars;
  }

  setPlaces(places: readonly Place[]) {
    this.pendingPlaces = places;
  }

  /** True once there is an Earth to draw. */
  get ready() {
    return this.ground !== null;
  }

  /**
   * Sends one piece of waiting data. True while there is more to send. Without a
   * graphics card everything goes at once: drawing one more frame takes longer
   * than sending all of it.
   */
  feed(): boolean {
    const { gl } = this;
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    gl.activeTexture(gl.TEXTURE0);
    if (this.pendingPlaces) {
      this.sendPlaces(this.pendingPlaces);
      this.pendingPlaces = null;
    }
    do this.sendNext();
    while (this.waiting && softwareGraphics());
    return this.waiting;
  }

  private get waiting() {
    return !!(this.upload || this.pendingStars || this.pendingSky);
  }

  private sendNext() {
    if (this.upload) this.sendStrip(this.upload);
    else if (this.pendingStars) {
      this.sendStars(this.pendingStars);
      this.pendingStars = null;
    } else if (this.pendingSky) this.sendSky(this.pendingSky);
  }

  private texture(minify: number) {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minify);
    return texture;
  }

  /** One half of the picture at a time. */
  private sendSky({ luma, chroma }: Picture) {
    const { gl } = this;
    const [plane, inside, format] = this.skyTextures.length
      ? ([chroma!, gl.RG8, gl.RG] as const)
      : ([luma, gl.R8, gl.RED] as const);
    this.skyTextures.push(this.texture(gl.LINEAR));
    const { width, height, data } = plane;
    gl.texImage2D(gl.TEXTURE_2D, 0, inside, width, height, 0, format, gl.UNSIGNED_BYTE, data);
    if (this.skyTextures.length === 2) this.pendingSky = null;
  }

  private sendStrip(upload: Upload) {
    const { gl } = this;
    const { imagery } = upload;
    const layers = [
      { ...imagery.luma, inside: gl.R8, format: gl.RED, bytes: 1 },
      { ...imagery.chroma, inside: gl.RG8, format: gl.RG, bytes: 2 },
      { ...imagery.night, inside: gl.R8, format: gl.RED, bytes: 1 },
    ];
    const { width, height, data, inside, format, bytes } = layers[upload.layer]!;
    if (upload.row === 0) {
      upload.textures.push(this.texture(gl.LINEAR_MIPMAP_LINEAR));
      if (this.anisotropy)
        gl.texParameterf(gl.TEXTURE_2D, this.anisotropy.name, this.anisotropy.most);
      gl.texStorage2D(gl.TEXTURE_2D, Math.log2(width) + 1, inside, width, height);
    } else gl.bindTexture(gl.TEXTURE_2D, upload.textures[upload.layer]!);
    const rows = Math.min(STRIP, height - upload.row);
    const start = upload.row * width * bytes;
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      upload.row,
      width,
      rows,
      format,
      gl.UNSIGNED_BYTE,
      data.subarray(start, start + rows * width * bytes),
    );
    upload.row += rows;
    if (upload.row < height) return;
    gl.generateMipmap(gl.TEXTURE_2D);
    upload.row = 0;
    if (++upload.layer < layers.length) return;
    // Complete: take over from the softer images in one step.
    this.drop(this.ground);
    this.ground = upload.textures;
    this.detail = imagery.detail;
    this.upload = null;
  }

  private drop(textures?: WebGLTexture[] | null) {
    for (const texture of textures ?? []) this.gl.deleteTexture(texture);
  }

  private buffer(data: Float32Array<ArrayBuffer>) {
    const { gl } = this;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return buffer;
  }

  private sendStars(stars: Stars) {
    const { gl } = this;
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    const buffers = (
      [
        [stars.direction, 3],
        [stars.distance, 1],
        [stars.magnitude, 1],
        [stars.colour, 3],
      ] as const
    ).map(([data, size], index) => {
      const buffer = this.buffer(data);
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, size, gl.FLOAT, false, 0, 0);
      return buffer;
    });
    gl.bindVertexArray(null);
    this.starList = { array, buffers, count: stars.count };
  }

  private sendPlaces(places: readonly Place[]) {
    const { gl } = this;
    const at = new Float32Array(places.length * 3);
    const beam = new Float32Array(places.length * 4);
    const dot = new Float32Array(places.length * 4);
    places.forEach((place, i) => {
      at.set(toUnit(place.lng, place.lat), i * 3);
      beam.set([...place.colour, beamHeight(place.count)], i * 4);
      dot.set([...place.colour, place.radius], i * 4);
    });
    for (const buffer of this.placeList?.buffers ?? []) gl.deleteBuffer(buffer);
    const beams = this.placeList?.beams ?? gl.createVertexArray();
    const dots = this.placeList?.dots ?? gl.createVertexArray();
    const buffers = [at, beam, dot].map((data) => this.buffer(data));
    for (const [array, look, each] of [
      [beams, buffers[1]!, 1],
      [dots, buffers[2]!, 0],
    ] as const) {
      gl.bindVertexArray(array);
      for (const [index, buffer, size] of [
        [0, buffers[0]!, 3],
        [1, look, 4],
      ] as const) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.enableVertexAttribArray(index);
        gl.vertexAttribPointer(index, size, gl.FLOAT, false, 0, 0);
        gl.vertexAttribDivisor(index, each);
      }
    }
    gl.bindVertexArray(null);
    this.placeList = { buffers, beams, dots, count: places.length };
  }

  /** Sets up a program for this camera. Blends light the premultiplied way. */
  private use(program: Program, view: EarthView) {
    const { gl } = this;
    gl.useProgram(program.handle);
    if (!this.checked.has(program)) {
      program.check();
      this.checked.add(program);
    }
    gl.uniform3fv(program.at('uEye'), view.eye);
    gl.uniform3fv(program.at('uAxis'), view.axis);
    gl.uniform3fv(program.at('uRight'), view.right);
    gl.uniform3fv(program.at('uUp'), view.up);
    gl.uniform2f(program.at('uHalf'), view.width / 2 / view.focal, view.height / 2 / view.focal);
    gl.uniform2f(
      program.at('uShift'),
      (view.x / view.width) * 2 - 1,
      1 - (view.y / view.height) * 2,
    );
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.colorMask(true, true, true, true);
  }

  private turn(program: Program, time: number) {
    const angle = (siderealDeg(time) * Math.PI) / 180;
    this.gl.uniform2f(program.at('uTurn'), Math.cos(angle), Math.sin(angle));
  }

  private bind(unit: number, texture: WebGLTexture) {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.bindSampler(unit, null);
  }

  /** The Milky Way and the stars. `from` is the camera in light-years from the Sun. */
  drawSky(
    view: EarthView,
    { time, ratio, from = [0, 0, 0], milkyWay = 1, light = 1, hollow = false }: SkyOptions,
  ) {
    const { gl } = this;
    if (this.skyTextures.length === 2) {
      this.use(this.sky, view);
      this.turn(this.sky, time);
      this.bind(0, this.skyTextures[0]!);
      this.bind(1, this.skyTextures[1]!);
      gl.uniform1i(this.sky.at('uLuma'), 0);
      gl.uniform1i(this.sky.at('uChroma'), 1);
      gl.uniform1f(this.sky.at('uLight'), SKY_LIGHT * milkyWay);
      gl.uniform1f(this.sky.at('uHollow'), hollow ? 1 : 0);
      gl.bindVertexArray(this.blank);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (this.starList && light > 0) {
      this.use(this.stars, view);
      this.turn(this.stars, time);
      gl.uniform3fv(this.stars.at('uFrom'), from);
      gl.uniform1f(this.stars.at('uRatio'), ratio);
      gl.uniform1f(this.stars.at('uLight'), light);
      gl.uniform1f(this.stars.at('uHollow'), hollow ? 1 : 0);
      gl.bindVertexArray(this.starList.array);
      gl.drawArrays(gl.POINTS, 0, this.starList.count);
    }
    gl.bindVertexArray(null);
  }

  /** `depth` is for three.js: metres per unit and the factor of its log depth. */
  drawEarth(
    view: EarthView,
    {
      time,
      ratio,
      opacity = 1,
      depth,
    }: { time: number; ratio: number; opacity?: number; depth?: { scale: number; factor: number } },
  ) {
    const { gl } = this;
    if (!this.ground || opacity <= 0) return;
    const program = this.prepare(view.flat ? 'flat' : 'globe')!;
    this.use(program, view);
    const sun = sunPoint(time);
    gl.uniform3fv(program.at('uSun'), toUnit(sun.lng, sun.lat));
    gl.uniform1f(program.at('uOpacity'), opacity);
    ['uLuma', 'uChroma', 'uNight'].forEach((name, unit) => {
      this.bind(unit, this.ground![unit]!);
      gl.uniform1i(program.at(name), unit);
    });
    if (view.flat) {
      const { x, y, world } = view.flat;
      gl.uniform4f(program.at('uFlat'), x, y, view.width / 2 / world, view.height / 2 / world);
    } else {
      gl.uniform1f(program.at('uPixel'), 1 / (view.focal * ratio));
      gl.uniform3f(program.at('uDepth'), depth?.scale ?? 0, depth?.factor ?? 0, depth ? 1 : 0);
      if (depth) {
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(true);
      }
    }
    gl.bindVertexArray(this.blank);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
  }

  drawBeams(view: EarthView, { ratio, opacity = 1, tall = 1 }: PlaceOptions & { tall?: number }) {
    const { gl, beam } = this;
    if (!this.placeList?.count || opacity <= 0) return;
    this.use(beam, view);
    gl.uniform2f(beam.at('uPixels'), (view.width * ratio) / 2, (view.height * ratio) / 2);
    gl.uniform1f(beam.at('uRatio'), ratio);
    gl.uniform1f(beam.at('uTall'), tall);
    gl.uniform1f(beam.at('uOpacity'), opacity);
    gl.bindVertexArray(this.placeList.beams);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.placeList.count);
    gl.bindVertexArray(null);
  }

  drawDots(view: EarthView, { ratio, opacity = 1 }: PlaceOptions) {
    const { gl, dot } = this;
    if (!this.placeList?.count || opacity <= 0) return;
    this.use(dot, view);
    gl.uniform1f(dot.at('uRatio'), ratio);
    gl.uniform1f(dot.at('uOpacity'), opacity);
    gl.uniform3f(dot.at('uRim'), 0.02, 0.03, 0.05);
    gl.bindVertexArray(this.placeList.dots);
    gl.drawArrays(gl.POINTS, 0, this.placeList.count);
    gl.bindVertexArray(null);
  }

  dispose() {
    const { gl } = this;
    this.drop(this.ground);
    this.drop(this.upload?.textures);
    this.drop(this.skyTextures);
    for (const buffer of [...(this.starList?.buffers ?? []), ...(this.placeList?.buffers ?? [])])
      gl.deleteBuffer(buffer);
    for (const array of [
      this.blank,
      this.starList?.array,
      this.placeList?.beams,
      this.placeList?.dots,
    ])
      if (array) gl.deleteVertexArray(array);
    for (const program of [this.sky, this.stars, this.beam, this.dot, ...Object.values(this.earth)])
      if (program) gl.deleteProgram(program.handle);
    this.ground = this.upload = this.starList = this.placeList = null;
    this.skyTextures = [];
  }
}

export interface SkyOptions {
  time: number;
  ratio: number;
  from?: Vec3;
  /** Brightness of the Milky Way and of the stars, 0 to 1. */
  milkyWay?: number;
  light?: number;
  /** Leaves out the globe's disc, for a map that draws its own ground there. */
  hollow?: boolean;
}
interface PlaceOptions {
  ratio: number;
  opacity?: number;
}
