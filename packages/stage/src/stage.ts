/**
 * The 3D stage: a twin pack, the events to play and a time, drawn with three.js.
 *
 * Everything with a shape here comes out of the pack's model, which is built from cartridges of the
 * hyperobjects commons. The stage adds materials, one light, a camera and flat marks on the targets;
 * it models nothing. A string is the pack's own cylinder, cut finer along its length so that a shader
 * can bend it. Frets and tuners are drawn as instances of the pack's own meshes.
 *
 * The stage owns no renderer and no clock. A host gives it a time and draws `object` through
 * `camera`, or calls `render`. The same time always gives the same picture.
 */

import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DirectionalLight,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  MeshPhongMaterial,
  NormalBlending,
  type Object3D,
  PerspectiveCamera,
  Points,
  ShaderLib,
  ShaderMaterial,
  Vector2,
  Vector3,
  type WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { frameAssembly, frameNeck, neckSpan, type StageView } from './camera.js';
import type { StageEvent } from './events.js';
import { buildStageModel, type StageFrame, type StageModel, type StageSettings, stageFrame } from './frame.js';
import { fitAxisScale, longestAxis, sameSurface, sliceAlongAxis } from './geometry.js';
import type { TwinPack } from './pack.js';
import { finish } from './surface.js';
import { indexTwin, type TwinNode, type TwinString } from './twin.js';

/** Colours as 0xRRGGBB. The pack carries no material: a page sets its own. */
export interface StagePalette {
  readonly soundboard: number;
  readonly rim: number;
  readonly back: number;
  readonly brace: number;
  readonly bridge: number;
  readonly inlay: number;
  readonly neck: number;
  readonly board: number;
  readonly nut: number;
  readonly fret: number;
  readonly string: number;
  readonly hardware: number;
  /** The glow of a fret that is held and of a string that sounds. */
  readonly lit: number;
  readonly markSounding: number;
  readonly markNext: number;
  readonly markComing: number;
}

export const DEFAULT_PALETTE: StagePalette = {
  soundboard: 0xe6ac64,
  rim: 0x70371d,
  back: 0x994d29,
  brace: 0xf0c681,
  bridge: 0x49271e,
  inlay: 0x653322,
  neck: 0x8a5a3c,
  board: 0x2b1d17,
  nut: 0xe9e2cf,
  fret: 0xb9bcc4,
  string: 0xd9d4c4,
  hardware: 0x9aa0aa,
  lit: 0x00f5ff,
  markSounding: 0xffffff,
  markNext: 0x00f5ff,
  markComing: 0x8be9ff,
};

export interface StageOptions {
  readonly palette?: Partial<StagePalette>;
  readonly settings?: Partial<StageSettings>;
  /** Slices a string is cut into along its length, so that it can bend. */
  readonly stringSegments?: number;
}

export interface StageCounts {
  /** Objects the renderer draws each frame. */
  readonly drawn: number;
  readonly triangles: number;
  /** Parts of the pack drawn as instances of another part's mesh. */
  readonly instanced: number;
  readonly nodes: number;
}

/** Slices a string is cut into along its length. Each is about 14 mm on a 650 mm scale. */
const DEFAULT_STRING_PIECES = 48;
/** Marks drawn at once at most: more than any hand plays together, with what is coming. */
const MAX_MARKS = 96;
/** The diameter of a mark at its target, in millimetres. */
const MARK_MM = 9;
/** How much larger a coming mark starts, before it closes in. */
const MARK_APPROACH_GROWTH = 1.7;
/** Two meshes are one shape stretched when their vertices agree within this, in millimetres. */
const SAME_SHAPE_MM = 0.03;
/** Two normals are one direction when their components agree within this. */
const SAME_NORMAL = 0.02;
/** The share of a part's own colour it shows where the light does not reach. */
const SHADE = 0.3;

const MARK_SHAPE = { stop: 0, open: 1, harmonic: 2 } as const;
const MARK_STATE = { sounding: 0, next: 1, coming: 2 } as const;

interface Part {
  readonly node: string;
  readonly source: TwinNode['source'] | undefined;
  readonly geometry: BufferGeometry;
  /** The part's own frame in the twin's frame. */
  readonly matrix: Matrix4;
}

interface StringView {
  readonly material: MeshLambertMaterial;
  readonly uniforms: {
    readonly uAcross: { value: Vector3 };
    readonly uStop: { value: number };
    readonly uLength: { value: number };
    readonly uDeflection: { value: number };
    readonly uMode: { value: number };
  };
}

function sourceKey(source: TwinNode['source'] | undefined): string {
  if (!source) return 'unknown';
  if (source.type === 'standard') return `standard:${source.key}`;
  if (source.type === 'cartridge') return `cartridge:${source.slug}/${source.part}`;
  return `external:${source.name}`;
}

/** The colour of a part, by what the commons calls the thing it was drawn from. */
function colourOf(source: TwinNode['source'] | undefined, palette: StagePalette): number {
  if (source?.type === 'standard') {
    if (source.key === 'fret-wire') return palette.fret;
    if (source.key === 'instrument-string') return palette.string;
    return palette.hardware;
  }
  if (source?.type === 'cartridge') {
    if (source.slug === 'fingerboard') return palette.board;
    if (source.slug === 'string-nut' || source.slug === 'guitar-saddle') return palette.nut;
    if (source.slug === 'guitar-plate') return source.part === 'back' ? palette.back : palette.soundboard;
    if (source.slug === 'guitar-rim') return palette.rim;
    if (source.slug === 'guitar-bridge') return palette.bridge;
    if (source.slug === 'guitar-rosette') return palette.inlay;
    if (source.slug === 'guitar-brace') return palette.brace;
  }
  return palette.neck;
}

/** A material lit by the stage's one light, with a share of its own colour in the shade. */
function shadedMaterial(colour: number): MeshLambertMaterial {
  return new MeshLambertMaterial({ color: colour, emissive: colour, emissiveIntensity: SHADE });
}

/** A material for instances, each of which can glow by its own `aLit`. */
function instanceMaterial(colour: number, lit: Color, slug: string) {
  const wood = slug.startsWith('guitar-') ? finish(slug) : '';
  const material = wood
    ? new MeshPhongMaterial({
        color: colour,
        emissive: colour,
        emissiveIntensity: 0.23,
        specular: slug === 'guitar-brace' ? 0x100d09 : 0x4d4133,
        shininess: 24,
      })
    : shadedMaterial(colour);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLit = { value: lit };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLit;\nvarying float vLit;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLit = aLit;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uLit;\nvarying float vLit;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uLit * vLit;',
      );
    if (wood) {
      const varying = 'varying vec3 vWood;\n';
      shader.vertexShader =
        varying +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvWood=position*vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));',
        );
      shader.fragmentShader =
        varying + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>\n${wood}`);
    }
  };
  material.customProgramCacheKey = () => `nuit-stage-instance-${slug}`;
  return material;
}

/** A material that bends a string between where it is stopped and its saddle. */
function stringMaterial(colour: number, string: TwinString, across: Vector3): StringView {
  const material = shadedMaterial(colour);
  const uniforms = {
    uAcross: { value: across },
    uStop: { value: 0 },
    uLength: { value: string.length },
    uDeflection: { value: 0 },
    uMode: { value: 1 },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        [
          '#include <common>',
          'attribute float aAlong;',
          'uniform vec3 uAcross;',
          'uniform float uStop;',
          'uniform float uLength;',
          'uniform float uDeflection;',
          'uniform float uMode;',
        ].join('\n'),
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          // Still from the nut to the stop, then half-waves to the saddle.
          'float nuitFree = max(uLength - uStop, 0.001);',
          'float nuitAt = clamp((aAlong - uStop) / nuitFree, 0.0, 1.0);',
          'transformed += uAcross * (uDeflection * sin(PI * uMode * nuitAt));',
        ].join('\n'),
      );
  };
  material.customProgramCacheKey = () => 'nuit-stage-string';
  // For whoever inspects the scene: the values the shader bends this string by.
  material.userData.uniforms = uniforms;
  return { material, uniforms };
}

const MARK_VERTEX = /* glsl */ `
attribute float aSize;
attribute float aShape;
attribute float aState;
attribute float aApproach;
uniform float uHalfHeight;
varying float vShape;
varying float vState;
varying float vApproach;
varying float vPixels;
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  // Millimetres to pixels at this depth: projectionMatrix[1][1] is 1 / tan(fov / 2).
  vPixels = max(aSize * projectionMatrix[1][1] * uHalfHeight / max(-mvPosition.z, 0.001), 1.0);
  gl_PointSize = vPixels;
  vShape = aShape;
  vState = aState;
  vApproach = aApproach;
}
`;

// Shape says what the target is: a circle is a stopped note, a square an open string, a diamond a
// harmonic. Fill says when: solid while it sounds, a heavy outline when it is next, a light one
// when it is coming. Colour only repeats what shape and fill already say.
const MARK_FRAGMENT = /* glsl */ `
uniform vec3 uSounding;
uniform vec3 uNext;
uniform vec3 uComing;
varying float vShape;
varying float vState;
varying float vApproach;
varying float vPixels;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = vShape < 0.5 ? length(p) : (vShape < 1.5 ? max(abs(p.x), abs(p.y)) : abs(p.x) + abs(p.y));
  float edge = 2.5 / vPixels;
  float inside = 1.0 - smoothstep(1.0 - edge, 1.0, d);
  float alpha;
  vec3 colour;
  if (vState < 0.5) {
    colour = uSounding;
    alpha = inside;
  } else {
    float width = vState < 1.5 ? 0.3 : 0.16;
    float ring = smoothstep(1.0 - width - edge, 1.0 - width, d);
    colour = vState < 1.5 ? uNext : uComing;
    alpha = inside * ring * (vState < 1.5 ? 1.0 : 0.35 + 0.45 * vApproach);
  }
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(colour, alpha);
  #include <colorspace_fragment>
}
`;

/** Reads the pack's model into parts: one per mesh, named after its node, placed in the twin's frame. */
async function readParts(pack: TwinPack): Promise<{ parts: Part[]; frame: Matrix4 }> {
  const gltf = await new GLTFLoader().parseAsync(pack.model, '');
  const scene: Object3D = gltf.scene;
  scene.updateMatrixWorld(true);

  const named = (object: Object3D): string => {
    const original: unknown = object.userData.name;
    return typeof original === 'string' ? original : object.name;
  };
  // The root node is named after the slug and turns the cartridge's Z up into glTF's Y up.
  let root: Object3D = scene;
  scene.traverse((object) => {
    if (root === scene && named(object) === pack.twin.slug) root = object;
  });

  const sources = new Map(pack.twin.nodes.map((node) => [node.name, node.source]));
  const fromWorld = new Matrix4().copy(root.matrixWorld).invert();
  const parts: Part[] = [];
  for (const child of root.children) {
    const node = named(child);
    child.traverse((object) => {
      if (!(object instanceof Mesh) || !(object.geometry instanceof BufferGeometry)) return;
      parts.push({
        node,
        source: sources.get(node),
        geometry: object.geometry,
        matrix: new Matrix4().multiplyMatrices(fromWorld, object.matrixWorld),
      });
    });
  }
  return { parts, frame: root.matrix.clone() };
}

function arraysOf(geometry: BufferGeometry): { positions: Float32Array; normals?: Float32Array; indices: Uint32Array } {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const positions = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i += 1) {
    positions.set([position.getX(i), position.getY(i), position.getZ(i)], i * 3);
  }
  let normals: Float32Array | undefined;
  if (normal) {
    normals = new Float32Array(normal.count * 3);
    for (let i = 0; i < normal.count; i += 1) normals.set([normal.getX(i), normal.getY(i), normal.getZ(i)], i * 3);
  }
  const index = geometry.getIndex();
  const indices = index
    ? Uint32Array.from({ length: index.count }, (_, i) => index.getX(i))
    : Uint32Array.from({ length: position.count }, (_, i) => i);
  return normals ? { positions, normals, indices } : { positions, indices };
}

/** The length, in the twin's millimetres, of one unit of a part's own frame. */
function unitLength(matrix: Matrix4): number {
  return new Vector3().setFromMatrixColumn(matrix, 0).length() || 1;
}

/**
 * The stage patches three's Lambert shader by the names of its parts. A three.js that lacks one of
 * them would draw strings that do not move and frets that do not light, in silence: refuse it.
 */
function assertShaderParts(): void {
  const { vertexShader, fragmentShader } = ShaderLib.lambert;
  const wanted: [string, string][] = [
    [vertexShader, '#include <common>'],
    [vertexShader, '#include <begin_vertex>'],
    [fragmentShader, '#include <common>'],
    [fragmentShader, '#include <emissivemap_fragment>'],
    [fragmentShader, 'totalEmissiveRadiance'],
  ];
  const missing = wanted.filter(([source, part]) => !source.includes(part)).map(([, part]) => part);
  if (missing.length > 0) throw new Error(`this three.js has no ${missing.join(', ')} in its Lambert shader`);
}

type Layer = 'outside' | 'rim' | 'front' | 'rear';

function layerOf(node: string): Layer {
  if (node === 'rim') return 'rim';
  if (node === 'back' || node.startsWith('brace_back_')) return 'rear';
  if (node === 'soundboard' || node === 'rosette' || node.startsWith('brace_')) return 'front';
  return 'outside';
}

export class Stage {
  /** Everything to draw: the instrument, the marks and the one light. World units are millimetres. */
  readonly object: Group;
  readonly camera: PerspectiveCamera;
  readonly model: StageModel;
  readonly counts: StageCounts;

  private readonly frame: Group;
  private readonly strings: (StringView | null)[];
  private readonly litSlots: Map<string, { attribute: InstancedBufferAttribute; index: number }[]>;
  private readonly litColour: Color;
  private readonly stringColour: Color;
  private readonly marks: Points<BufferGeometry, ShaderMaterial>;
  private readonly disposables: { dispose(): void }[] = [];
  private lit: string[] = [];
  private lastTime = Number.NaN;
  private stale = true;
  private current: StageFrame;
  private aspect = 16 / 9;
  private readonly layers = new Map<Object3D, Layer>();
  private readonly boxes = { outside: new Box3(), rim: new Box3(), front: new Box3(), rear: new Box3() };
  private view: StageView = 'neck';
  private tilt = 24;
  private readonly keyLight: DirectionalLight;
  private readonly interior: { material: MeshLambertMaterial | MeshPhongMaterial; colour: Color }[] = [];

  private constructor(
    pack: TwinPack,
    events: readonly StageEvent[],
    options: StageOptions,
    read: { parts: Part[]; frame: Matrix4 },
  ) {
    const palette: StagePalette = { ...DEFAULT_PALETTE, ...options.palette };
    const twin = indexTwin(pack.twin);
    this.model = buildStageModel(twin, events, options.settings);
    this.litColour = new Color(palette.lit);
    this.stringColour = new Color(palette.string);

    this.object = new Group();
    this.object.name = 'nuit-stage';
    this.frame = new Group();
    this.frame.name = pack.twin.slug;
    this.frame.applyMatrix4(read.frame);
    this.object.add(this.frame);

    const stringByNode = new Map(twin.strings.map((string, i) => [string.playable.node, i]));
    this.strings = twin.strings.map(() => null);
    this.litSlots = new Map();
    let triangles = 0;
    let drawn = 0;
    let instanced = 0;

    // Strings: each its own mesh, cut along its length and bent by its material.
    const fixed: Part[] = [];
    for (const part of read.parts) {
      part.geometry.computeBoundingBox();
      const bounds = part.geometry.boundingBox;
      if (bounds) this.boxes[layerOf(part.node)].union(bounds.clone().applyMatrix4(part.matrix));
      const stringIndex = stringByNode.get(part.node);
      const string = stringIndex === undefined ? undefined : twin.strings[stringIndex];
      if (stringIndex === undefined || !string || this.strings[stringIndex]) {
        fixed.push(part);
        continue;
      }
      const geometry = this.bendable(part, string, options.stringSegments ?? DEFAULT_STRING_PIECES);
      const across = new Vector3(...string.across).transformDirection(new Matrix4().copy(part.matrix).invert());
      // One millimetre across the string, in the part's own units.
      across.multiplyScalar(1 / unitLength(part.matrix));
      const view = stringMaterial(colourOf(part.source, palette), string, across);
      const mesh = new Mesh(geometry, view.material);
      mesh.name = part.node;
      mesh.applyMatrix4(part.matrix);
      // The shader moves vertices off the mesh's own bounds.
      mesh.frustumCulled = false;
      this.frame.add(mesh);
      this.layers.set(mesh, 'outside');
      this.strings[stringIndex] = view;
      this.disposables.push(geometry, view.material);
      triangles += (geometry.getIndex()?.count ?? 0) / 3;
      drawn += 1;
    }

    // Everything else: parts drawn from one thing whose meshes are one shape are instances of it.
    const groups = new Map<string, { reference: Part; members: { part: Part; scale: [number, number, number] }[] }[]>();
    for (const part of fixed) {
      const key = `${layerOf(part.node)}/${sourceKey(part.source)}`;
      const sameSource = groups.get(key) ?? [];
      groups.set(key, sameSource);
      const tolerance = SAME_SHAPE_MM / unitLength(part.matrix);
      let placedIn = false;
      for (const group of sameSource) {
        const scale = Stage.sameShape(group.reference.geometry, part.geometry, tolerance);
        if (scale) {
          group.members.push({ part, scale });
          placedIn = true;
          break;
        }
      }
      if (!placedIn) sameSource.push({ reference: part, members: [{ part, scale: [1, 1, 1] }] });
    }
    for (const sameSource of groups.values()) {
      for (const group of sameSource) {
        const geometry = group.reference.geometry.clone();
        const attribute = new InstancedBufferAttribute(new Float32Array(group.members.length), 1);
        attribute.setUsage(DynamicDrawUsage);
        geometry.setAttribute('aLit', attribute);
        const source = group.reference.source;
        const material = instanceMaterial(
          colourOf(source, palette),
          this.litColour,
          source?.type === 'cartridge' ? source.slug : '',
        );
        const mesh = new InstancedMesh(geometry, material, group.members.length);
        mesh.name = sourceKey(group.reference.source);
        const stretch = new Matrix4();
        const placed = new Matrix4();
        group.members.forEach(({ part, scale }, i) => {
          placed.multiplyMatrices(part.matrix, stretch.makeScale(...scale));
          mesh.setMatrixAt(i, placed);
          const slots = this.litSlots.get(part.node) ?? [];
          slots.push({ attribute, index: i });
          this.litSlots.set(part.node, slots);
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        this.frame.add(mesh);
        this.layers.set(mesh, layerOf(group.reference.node));
        if (layerOf(group.reference.node) === 'rear') this.interior.push({ material, colour: material.color.clone() });
        this.disposables.push(geometry, material, mesh);
        triangles +=
          ((geometry.getIndex()?.count ?? geometry.getAttribute('position').count) / 3) * group.members.length;
        drawn += 1;
        instanced += group.members.length - 1;
      }
    }

    this.marks = this.buildMarks(palette);
    this.frame.add(this.marks);
    drawn += 1;

    // One fixed key. The assembly uses a cached shadow of its own surfaces.
    const light = new DirectionalLight(0xffffff, 2.6);
    light.position.set(-0.35, 1, 0.55);
    this.object.add(light);
    this.keyLight = light;
    if (!this.boxes.rim.isEmpty()) {
      const bounds = this.boxes.outside.clone().union(this.boxes.rim).union(this.boxes.front).union(this.boxes.rear);
      const radius = bounds.getSize(new Vector3()).length() * 0.54;
      const camera = light.shadow.camera;
      Object.assign(camera, {
        left: -radius,
        right: radius,
        top: radius,
        bottom: -radius,
        near: radius * 0.5,
        far: radius * 4,
      });
      camera.updateProjectionMatrix();
      light.shadow.mapSize.set(2048, 2048);
      light.shadow.normalBias = 0.32;
      light.shadow.bias = -0.00008;
      light.shadow.radius = 2.8;
      light.castShadow = true;
      light.shadow.autoUpdate = false;
      for (const mesh of this.layers.keys()) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
      this.object.add(light.target);
      this.disposables.push(light.shadow);
      bounds.getCenter(light.target.position).applyMatrix4(this.frame.matrix);
      this.lightAssembly();
    }

    this.camera = new PerspectiveCamera();
    this.counts = { drawn, triangles: Math.round(triangles), instanced, nodes: pack.twin.nodes.length };
    this.current = stageFrame(this.model, 0);
    this.setAspect(this.aspect);
  }

  /** Builds the stage for one pack and one part. Rejects when the model cannot be read. */
  static async create(pack: TwinPack, events: readonly StageEvent[], options: StageOptions = {}): Promise<Stage> {
    assertShaderParts();
    return new Stage(pack, events, options, await readParts(pack));
  }

  /**
   * The stretch along each axis that turns `reference` into `candidate`, or null when they are
   * different shapes. They are one shape when every vertex of one is a vertex of the other
   * stretched, in the same order and with the same normal, and their triangles cover the same
   * surface. The instance is then drawn as the reference, stretched.
   */
  private static sameShape(
    reference: BufferGeometry,
    candidate: BufferGeometry,
    tolerance: number,
  ): [number, number, number] | null {
    if (reference === candidate) return [1, 1, 1];
    const a = arraysOf(reference);
    const b = arraysOf(candidate);
    // Normals on both, or on neither: a mesh without them cannot be told flat from curved.
    if ((a.normals === undefined) !== (b.normals === undefined)) return null;
    if (a.normals && b.normals) {
      const theirs = b.normals;
      if (a.normals.length !== theirs.length) return null;
      if (!a.normals.every((value, i) => Math.abs(value - (theirs[i] ?? 0)) <= SAME_NORMAL)) return null;
    }
    const scale = fitAxisScale(a.positions, b.positions, tolerance);
    if (!scale || !sameSurface(a.positions, a.normals, a.indices, b.indices)) return null;
    return scale;
  }

  /** The pack's string, cut along its length, with each vertex's distance from the nut end. */
  private bendable(part: Part, string: TwinString, segments: number): BufferGeometry {
    const source = arraysOf(part.geometry);
    const axis = longestAxis(source.positions);
    const cut = sliceAlongAxis(source, axis, segments);

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(cut.positions, 3));
    if (cut.normals) geometry.setAttribute('normal', new BufferAttribute(cut.normals, 3));
    else geometry.computeVertexNormals();
    geometry.setIndex(new BufferAttribute(cut.indices, 1));

    const along = new Float32Array(cut.positions.length / 3);
    const nut = new Vector3(...string.nut);
    const direction = new Vector3(...string.along);
    const point = new Vector3();
    for (let i = 0; i < along.length; i += 1) {
      point
        .fromArray(cut.positions, i * 3)
        .applyMatrix4(part.matrix)
        .sub(nut);
      along[i] = point.dot(direction);
    }
    geometry.setAttribute('aAlong', new BufferAttribute(along, 1));
    return geometry;
  }

  private buildMarks(palette: StagePalette): Points<BufferGeometry, ShaderMaterial> {
    const geometry = new BufferGeometry();
    const dynamic = (size: number): BufferAttribute => {
      const attribute = new BufferAttribute(new Float32Array(MAX_MARKS * size), size);
      attribute.setUsage(DynamicDrawUsage);
      return attribute;
    };
    geometry.setAttribute('position', dynamic(3));
    geometry.setAttribute('aSize', dynamic(1));
    geometry.setAttribute('aShape', dynamic(1));
    geometry.setAttribute('aState', dynamic(1));
    geometry.setAttribute('aApproach', dynamic(1));
    geometry.setDrawRange(0, 0);

    // Half the height of the picture in pixels: a mark's size is in millimetres.
    const halfHeight = { value: 1 };
    const material = new ShaderMaterial({
      uniforms: {
        uHalfHeight: halfHeight,
        uSounding: { value: new Color(palette.markSounding) },
        uNext: { value: new Color(palette.markNext) },
        uComing: { value: new Color(palette.markComing) },
      },
      vertexShader: MARK_VERTEX,
      fragmentShader: MARK_FRAGMENT,
      transparent: true,
      blending: NormalBlending,
      depthTest: false,
      depthWrite: false,
    });
    const marks = new Points(geometry, material);
    marks.name = 'marks';
    marks.frustumCulled = false;
    marks.renderOrder = 10;
    const size = new Vector2();
    marks.onBeforeRender = (renderer) => {
      halfHeight.value = renderer.getDrawingBufferSize(size).y / 2;
    };
    this.disposables.push(geometry, material);
    return marks;
  }

  private lightAssembly() {
    const inside = this.view === 'back' || this.view === 'braces';
    for (const { material, colour } of this.interior) {
      material.color.copy(colour).multiplyScalar(inside ? 1 : 0.085);
      material.emissiveIntensity = inside ? 0.22 : 0.016;
    }
    const light = this.keyLight;
    if (!light.castShadow) return;
    // Use a lower raking angle on the open plates to show the bar tapers.
    light.position
      .set(inside ? -0.43 : -0.29, this.view === 'braces' ? -1 : 1, inside ? 0.23 : 0.58)
      .setLength(light.shadow.camera.far * 0.55)
      .add(light.target.position);
    light.shadow.needsUpdate = true;
  }

  setView(view: StageView, tilt = 24) {
    if (this.view === view && tilt === this.tilt) return;
    const changed = view !== this.view;
    this.view = view;
    this.tilt = tilt;
    const inside = view === 'braces' || view === 'back';
    for (const [object, layer] of this.layers) {
      // Removing the rear exposes the top from underneath. Removing the top
      // exposes the three bars of the back. Every retained transform is original.
      object.visible = !inside || layer === 'rim' || layer === (view === 'braces' ? 'front' : 'rear');
    }
    this.marks.visible = view === 'neck';
    if (changed) this.lightAssembly();
    this.setAspect(this.aspect);
  }

  /** Tells the stage the shape of what it is drawn on, as width over height. */
  setAspect(aspect: number): void {
    this.aspect = Number.isFinite(aspect) && aspect > 0 ? aspect : this.aspect;
    const box = this.boxes.rim.clone();
    if (this.view !== 'back') box.union(this.boxes.front);
    if (this.view !== 'braces') box.union(this.boxes.rear);
    if (this.view === 'guitar') box.union(this.boxes.outside);
    const framing =
      this.view === 'neck' || box.isEmpty()
        ? frameNeck(neckSpan(this.model.twin, this.model.placed), { aspect: this.aspect })
        : frameAssembly(box.min.toArray(), box.max.toArray(), this.aspect, this.tilt, this.view === 'braces');
    this.object.updateMatrixWorld(true);
    const toWorld = this.frame.matrixWorld;
    this.camera.fov = framing.fovDegrees;
    this.camera.aspect = this.aspect;
    this.camera.near = framing.near;
    this.camera.far = framing.far;
    this.camera.position.set(...framing.position).applyMatrix4(toWorld);
    this.camera.up.set(0, 0, 1).transformDirection(toWorld);
    this.camera.lookAt(new Vector3(...framing.target).applyMatrix4(toWorld));
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
    this.stale = true;
  }

  /** The frame last shown. */
  get shown(): StageFrame {
    return this.current;
  }

  /**
   * Sets the stage to `time` seconds of the song. Returns true when the picture changed and needs
   * drawing again: while the time stands still, nothing does.
   */
  update(time: number): boolean {
    const t = Number.isFinite(time) ? time : 0;
    if (t === this.lastTime && !this.stale) return false;
    const frame = stageFrame(this.model, t);

    frame.strings.forEach((motion, i) => {
      const view = this.strings[i];
      if (!view) return;
      view.uniforms.uDeflection.value = motion.deflection;
      view.uniforms.uStop.value = motion.stopDistance;
      view.uniforms.uMode.value = motion.mode;
      // A string that sounds glows as well as moves.
      view.material.emissive.copy(motion.sounding ? this.litColour : this.stringColour);
      view.material.emissiveIntensity = motion.sounding ? 0.35 + 0.65 * motion.level : SHADE;
    });

    for (const node of this.lit) this.setLit(node, 0);
    for (const node of frame.litFretNodes) this.setLit(node, 1);
    this.lit = [...frame.litFretNodes];

    this.writeMarks(frame);
    this.current = frame;
    this.lastTime = t;
    this.stale = false;
    return true;
  }

  private setLit(node: string, value: number): void {
    for (const slot of this.litSlots.get(node) ?? []) {
      slot.attribute.setX(slot.index, value);
      slot.attribute.needsUpdate = true;
    }
  }

  private writeMarks(frame: StageFrame): void {
    const geometry = this.marks.geometry;
    const position = geometry.getAttribute('position') as BufferAttribute;
    const size = geometry.getAttribute('aSize') as BufferAttribute;
    const shape = geometry.getAttribute('aShape') as BufferAttribute;
    const state = geometry.getAttribute('aState') as BufferAttribute;
    const approach = geometry.getAttribute('aApproach') as BufferAttribute;
    // What is coming is drawn first, so that what sounds lies on top of it.
    const ordered = [...frame.marks].sort((a, b) => MARK_STATE[b.state] - MARK_STATE[a.state]).slice(-MAX_MARKS);
    ordered.forEach((mark, i) => {
      const point = mark.placement.point;
      position.setXYZ(i, point[0], point[1], point[2]);
      size.setX(i, MARK_MM * (mark.state === 'sounding' ? 1 : 1 + MARK_APPROACH_GROWTH * (1 - mark.approach)));
      shape.setX(i, MARK_SHAPE[mark.placement.kind]);
      state.setX(i, MARK_STATE[mark.state]);
      approach.setX(i, mark.approach);
    });
    for (const attribute of [position, size, shape, state, approach]) attribute.needsUpdate = true;
    geometry.setDrawRange(0, ordered.length);
  }

  /** Draws the stage as it stands, for a host that has a renderer and no scene of its own. */
  render(renderer: WebGLRenderer): void {
    renderer.render(this.object, this.camera);
  }

  /** Frees what the stage made on the graphics card. The host frees its own renderer. */
  dispose(): void {
    this.object.removeFromParent();
    for (const item of this.disposables) item.dispose();
    this.disposables.length = 0;
  }
}
