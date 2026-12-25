/**
 * The scene of the page (053 design §2, §3, §5): the nine places, the way
 * between them, the particles on it and the camera. It draws what `show` was
 * told and looks at no DOM: the canvas, the sizes, the boxes of the overlay and
 * the wish for less motion come from the caller.
 *
 * Lengths are units of the scene: x to the right, y up, z towards the viewer.
 * The approved look rests on how `three` 0.160.0 handles light and colour, so
 * the version is exact.
 */
import {
  AddEquation,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  ColorManagement,
  CustomBlending,
  DoubleSide,
  Euler,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  type IUniform,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  ShaderMaterial,
  SrcColorFactor,
  Texture,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
  ZeroFactor,
} from "three";

import { MODEL_FILE, SCENE_BLUE, SHADOW_FILES } from "../assets";
import { PLACE_IDS, type PlaceId, type View, WHOLE } from "../model/view";
import { FrameClock } from "./clock";
import {
  type Area,
  type Arrangement,
  ARRANGEMENTS,
  arrangementFor,
  freeArea,
  type LabelFrame,
  labelFrame,
  NO_ORBIT,
  type Orbit,
  SCENE_PARTS,
  type ScenePart,
  schoolSpots,
  type Shot,
  shotFor,
  type StageBoxes,
} from "./framing";
import {
  FLOOR_VERTEX,
  GLASS_FRAGMENT,
  GLASS_VERTEX,
  GROUND_FRAGMENT,
  PART_FRAGMENT,
  PART_VERTEX,
  WAY_FRAGMENT,
} from "./shaders";
import { ModelFileError, type ModelPart } from "./unpack";
import { unpackOffThread } from "./unpack-off-thread";

// The shaders count with the colours as they are written. Set before the first
// `Color` is made: `three` converts a colour when it is given its value.
ColorManagement.enabled = false;

const DEGREE = Math.PI / 180;
/** Points of the way. */
const WAY = 1400;
/** Half of the width of the way. */
const HALF = 1.25;
/** The ground under dimmed places and around the copies of the model. */
const GROUND = 0x2f7bee;
const HIDDEN = -900;
const MAX_PIXEL_RATIO = 2;

/** A place on the ground: to the right, away from the viewer, up. */
const spot = (x: number, y: number, height = 0) => new Vector3(x, height, -y);

/** Half width, half depth and turn of a platform; the fund stands on a disc. */
const PLATFORMS: Readonly<Record<PlaceId, readonly [number, number, number]>> =
  {
    book: [9.4, 6.25, 0],
    phone: [3.78, 3.47, -10],
    club: [5.04, 3.47, -16],
    practice: [4.3, 3.88, -16],
    clinic: [4.2, 3.5, -10],
    council: [4.3, 3.2, -5],
    partner: [4.72, 3.36, 14],
    fund: [4.3, 0, 0],
    workshop: [4.7, 3.5, 9],
  };

/** Offset, height, normal to the side and up, and own shade of the trough. */
const PROFILE: readonly (readonly [number, number, number, number, number])[] =
  [
    [-HALF, 0, -1, 0, 0.7],
    [-HALF, 0.3, -1, 0.2, 1],
    [-HALF + 0.05, 0.38, -0.6, 0.8, 1],
    [-HALF + 0.16, 0.4, 0, 1, 1],
    [-HALF + 0.26, 0.37, 0.6, 0.8, 1],
    [-HALF + 0.36, 0.27, 0.3, 0.95, 0.86],
    [-HALF + 0.6, 0.27, 0, 1, 0.97],
    [HALF - 0.6, 0.27, 0, 1, 0.97],
    [HALF - 0.36, 0.27, -0.3, 0.95, 0.86],
    [HALF - 0.26, 0.37, -0.6, 0.8, 1],
    [HALF - 0.16, 0.4, 0, 1, 1],
    [HALF - 0.05, 0.38, 0.6, 0.8, 1],
    [HALF, 0.3, 1, 0.2, 1],
    [HALF, 0, 1, 0, 0.7],
  ];

/** Offset and brightness of the shadow along the way. */
const WAY_SHADOW: readonly (readonly [number, number])[] = [
  [-HALF - 0.75, 1],
  [-HALF - 0.1, 0.62],
  [HALF + 0.25, 0.62],
  [HALF + 1, 1],
];

function linear(hex: number): Vector3 {
  const channel = (shift: number) => {
    const c = ((hex >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return new Vector3(channel(16), channel(8), channel(0));
}

/** What the scene is built from. */
export interface SceneAssets {
  readonly parts: ReadonlyMap<string, ModelPart>;
  readonly shadows: Readonly<Record<PlaceId, TexImageSource>>;
}

/**
 * Loads the static files from the folder the app serves them at. It rejects
 * when a file is refused, cut or damaged; the caller then keeps the text.
 */
export async function loadSceneAssets(
  assetsPath: string,
  signal?: AbortSignal,
): Promise<SceneAssets> {
  const model = async () => {
    const url = `${assetsPath}/${MODEL_FILE}`;
    const response = await fetch(url, signal ? { signal } : {});
    if (!response.ok)
      throw new ModelFileError(`the model file answered ${response.status}`);
    return unpackOffThread(await response.arrayBuffer(), signal);
  };
  const shadow = async (id: PlaceId) => {
    const image = new Image();
    image.src = `${assetsPath}/${SHADOW_FILES[id]}`;
    // An image takes no signal: without its address it stops loading.
    signal?.addEventListener("abort", () => (image.src = ""), { once: true });
    await image.decode();
    return [id, image] as const;
  };
  const [parts, shadows] = await Promise.all([
    model(),
    Promise.all(PLACE_IDS.map(shadow)),
  ]);
  signal?.throwIfAborted();
  return {
    parts,
    shadows: Object.fromEntries(shadows) as SceneAssets["shadows"],
  };
}

export interface WorldOptions {
  readonly canvas: HTMLCanvasElement;
  readonly assets: SceneAssets;
  /** `devicePixelRatio`; the scene never takes more than 2. */
  readonly pixelRatio: number;
  readonly reducedMotion: boolean;
  /** A phone: the shadow map takes a quarter of the memory. */
  readonly smallScreen?: boolean;
  /** Once, after the first frame has been drawn. */
  readonly onFirstFrame?: () => void;
  /** After every frame, for the names that follow the scene. */
  readonly onFrame?: (labels: LabelFrame) => void;
  /** The context is gone and the scene has stopped: show the text again. */
  readonly onContextLost?: () => void;
}

export interface ShowOptions {
  readonly orbit?: Orbit;
  /** Without a flight: for an opened address, a drag, a zoom, a resize. */
  readonly instant?: boolean;
}

/** Where the camera stands. */
interface CameraView {
  /** The point of the scene drawn at `cx`, `cy` of the stage. */
  readonly p: Vector3;
  /** Pixels per unit of the scene. */
  readonly z: number;
  readonly az: number;
  readonly el: number;
  readonly cx: number;
  readonly cy: number;
}

interface Flight {
  readonly from: CameraView;
  readonly to: CameraView;
  readonly start: number;
  readonly duration: number;
  /** The way of the marker, in turns. */
  readonly marker: readonly [number, number] | null;
}

interface PlaceNode {
  readonly group: Group;
  readonly dim: IUniform<number>;
  dimTo: number;
  /** Every 61st vertex: enough to fit the place into the stage. */
  readonly outline: readonly Vector3[];
}

interface Flow {
  readonly mesh: InstancedMesh;
  readonly count: number;
  readonly from: number;
  readonly span: number;
  readonly firstSpot: number;
}

/** All that is built anew for another arrangement. */
interface Ground {
  readonly name: Arrangement;
  readonly near: Group;
  readonly far: Group;
  readonly points: readonly Vector3[];
  /** The length of the way. */
  readonly length: number;
  /** Where the way passes the places, in turns, with the full turn last. */
  readonly stations: readonly number[];
  readonly flows: readonly Flow[];
  readonly spots: InstancedMesh;
  readonly marker: Group;
  readonly faces: readonly [Mesh, Mesh];
  readonly schools: Group;
  /** The picture of the model the schools are drawn with. */
  picture: WebGLRenderTarget | null;
}

export class World {
  readonly #canvas: HTMLCanvasElement;
  readonly #options: WorldOptions;
  readonly #renderer: WebGLRenderer;
  readonly #scene = new Scene();
  readonly #model = new Group();
  readonly #camera = new PerspectiveCamera(12, 1, 10, 900);
  readonly #probe = new PerspectiveCamera();
  readonly #clock = new FrameClock();
  readonly #uniforms = {
    uCam: { value: new Vector3() },
    uGround: { value: new Color(GROUND) },
    uSh: { value: null as Texture | null },
    uBox: { value: new Vector4(0, 0, 1, 1) },
  };
  readonly #geometry = new Map<ScenePart, BufferGeometry>();
  readonly #places = new Map<PlaceId, PlaceNode>();
  readonly #shadows = new Map<PlaceId, Texture>();
  readonly #shadowMap: WebGLRenderTarget;

  #width = 1;
  #height = 1;
  #pixelRatio = 1;
  #reducedMotion: boolean;
  #view: View = WHOLE;
  #ground: Ground | null = null;
  #at: CameraView | null = null;
  #flight: Flight | null = null;
  /** The marker of the case, in turns of the way. */
  #markerAt = 0;
  #schoolsStay = false;
  #pointer: readonly [number, number] = [0, 0];
  #sway: [number, number] = [0, 0];
  #request: number | null = null;
  #drawn = false;
  /** Something has changed since the last frame. */
  #stale = true;
  /** No more frames: the context is gone or the scene is disposed of. */
  #over = false;

  /** Throws without WebGL and when the model lacks a part of the scene. */
  constructor(options: WorldOptions) {
    const { canvas, assets } = options;
    for (const id of SCENE_PARTS) {
      const part = assets.parts.get(id);
      if (!part) throw new ModelFileError(`the model file has no part "${id}"`);
      this.#geometry.set(id, partGeometry(part));
    }

    this.#canvas = canvas;
    this.#options = options;
    this.#reducedMotion = options.reducedMotion;
    this.#renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.#renderer.outputColorSpace = LinearSRGBColorSpace;
    this.setPixelRatio(options.pixelRatio);
    canvas.addEventListener("webglcontextlost", this.#onContextLost);

    this.#scene.background = new Color(SCENE_BLUE);
    this.#scene.add(this.#model);
    for (const id of PLACE_IDS) {
      this.#places.set(id, this.#buildPlace(id, assets.parts.get(id)?.glass));
      const texture = new Texture(assets.shadows[id]);
      texture.needsUpdate = true;
      this.#shadows.set(id, texture);
    }

    const side = Math.min(
      this.#renderer.capabilities.maxTextureSize,
      options.smallScreen ? 2048 : 4096,
    );
    this.#shadowMap = new WebGLRenderTarget(side, side, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
    });
    this.#shadowMap.texture.anisotropy = 4;
    this.#uniforms.uSh.value = this.#shadowMap.texture;
  }

  /**
   * Turns the camera to a view. Called with the new boxes on a resize and with
   * the new orbit on a drag as well; the size of the stage comes with the boxes.
   */
  show(
    view: View,
    boxes: StageBoxes,
    { orbit = NO_ORBIT, instant = false }: ShowOptions = {},
  ): void {
    if (this.#over) return;
    this.#stale = true;
    const resized =
      boxes.width !== this.#width || boxes.height !== this.#height;
    if (resized) {
      this.#width = boxes.width;
      this.#height = boxes.height;
      this.#renderer.setSize(boxes.width, boxes.height, false);
    }
    this.#view = view;
    const arrangement = arrangementFor(view, boxes);
    const rearranged = this.#ground?.name !== arrangement;
    const ground = rearranged ? this.#arrange(arrangement) : this.#ground;
    if (!ground) return;

    const shot = shotFor(view, orbit);
    const station =
      shot.station === null ? null : this.#station(ground, shot.station);
    const face = shot.face === "case" ? 0 : 1;
    ground.faces.forEach((mesh, index) => {
      mesh.visible = index === face;
    });
    const framed = this.#frame(ground, shot, station, freeArea(view, boxes));
    this.#go(
      ground,
      { ...framed, z: framed.z * orbit.zoom },
      shot,
      station,
      instant || resized || rearranged,
    );
  }

  /** `x` and `y` of the pointer over the stage, 0 to 1. */
  setPointer(x: number, y: number): void {
    this.#pointer = [0.5 - x, y - 0.5];
  }

  setPixelRatio(ratio: number): void {
    const next = Math.min(ratio || 1, MAX_PIXEL_RATIO);
    if (next === this.#pixelRatio) return;
    this.#pixelRatio = next;
    this.#stale = true;
    this.#renderer.setPixelRatio(next);
  }

  setReducedMotion(reduced: boolean): void {
    this.#reducedMotion = reduced;
    this.#stale = true;
  }

  /** Draws the scene as it stands once more, for names of another size. */
  refresh(): void {
    this.#stale = true;
  }

  /** The place under a press on the stage; none in the case (EARS-6). */
  placeAt(x: number, y: number): PlaceId | null {
    if (!this.#at || this.#view.kind === "case") return null;
    let nearest: PlaceId | null = null;
    let least = this.#at.z * 7;
    for (const [id, { group }] of this.#places) {
      const point = this.#project(group.position.x, 2.4, group.position.z);
      const distance = Math.hypot(point.x - x, (point.y - y) * 1.1);
      if (distance < least) {
        least = distance;
        nearest = id;
      }
    }
    return nearest;
  }

  /** The names as the last drawn frame leaves them. */
  labels(): LabelFrame | null {
    if (!this.#ground || !this.#at) return null;
    return labelFrame({
      view: this.#view,
      arrangement: this.#ground.name,
      stageWidth: this.#width,
      camera: { az: this.#at.az, zoom: this.#at.z },
      flying: this.#flight !== null,
      project: (x, height, z) => this.#project(x, height, z),
    });
  }

  /** What the last frame cost, for the measurements of the page. */
  get cost(): { readonly triangles: number; readonly calls: number } {
    const { triangles, calls } = this.#renderer.info.render;
    return { triangles, calls };
  }

  /** Whether the camera is on its way to a view. */
  get flying(): boolean {
    return this.#flight !== null;
  }

  get running(): boolean {
    return this.#request !== null;
  }

  /**
   * Draws frames until `stop`; time goes on from where it stood. Without motion
   * the picture is still, and only a change of it is worth a frame.
   */
  start(): void {
    if (this.#over || this.#request !== null) return;
    this.#stale = true;
    const frame = (stamp: number) => {
      this.#request = requestAnimationFrame(frame);
      const now = this.#clock.frame(stamp);
      if (this.#reducedMotion && !this.#stale && !this.#flight) return;
      this.#stale = false;
      this.#draw(now);
    };
    this.#request = requestAnimationFrame(frame);
  }

  stop(): void {
    if (this.#request !== null) cancelAnimationFrame(this.#request);
    this.#request = null;
    this.#clock.pause();
  }

  /**
   * Frees every buffer, texture and program and gives the context up. The
   * canvas draws nothing after this: another scene needs a canvas of its own.
   */
  dispose(): void {
    this.#end();
    this.#canvas.removeEventListener("webglcontextlost", this.#onContextLost);
    this.#dropGround();
    for (const { group } of this.#places.values()) disposeTree(group);
    for (const geometry of this.#geometry.values()) geometry.dispose();
    for (const texture of this.#shadows.values()) texture.dispose();
    this.#shadowMap.dispose();
    this.#renderer.dispose();
    if (!this.#renderer.getContext().isContextLost())
      this.#renderer.forceContextLoss();
  }

  #end(): void {
    this.#over = true;
    this.stop();
  }

  readonly #onContextLost = (): void => {
    this.#end();
    this.#options.onContextLost?.();
  };

  #part(id: ScenePart): BufferGeometry {
    const geometry = this.#geometry.get(id);
    if (!geometry) throw new ModelFileError(`the model has no part "${id}"`);
    return geometry;
  }

  #place(id: PlaceId): PlaceNode {
    const node = this.#places.get(id);
    if (!node) throw new Error(`the scene has no place "${id}"`);
    return node;
  }

  // The parts of the scene

  #buildPlace(id: PlaceId, glass: ModelPart["glass"] | undefined): PlaceNode {
    const dim: IUniform<number> = { value: 0 };
    const group = new Group();
    group.add(new Mesh(this.#part(id), this.#partMaterial({ dim })));
    if (glass) {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(glass.position, 3));
      geometry.setIndex(new BufferAttribute(glass.index, 1));
      geometry.computeVertexNormals();
      const pane = new Mesh(
        geometry,
        new ShaderMaterial({
          uniforms: { ...this.#uniforms, uDim: dim },
          transparent: true,
          depthWrite: false,
          vertexShader: GLASS_VERTEX,
          fragmentShader: GLASS_FRAGMENT,
        }),
      );
      pane.renderOrder = 3;
      group.add(pane);
    }
    const position = this.#part(id).getAttribute("position");
    const outline: Vector3[] = [];
    for (let i = 0; i < position.count; i += 61)
      outline.push(
        new Vector3(position.getX(i), position.getY(i), position.getZ(i)),
      );
    this.#model.add(group);
    return { group, dim, dimTo: 0, outline };
  }

  #partMaterial({
    dim = { value: 0 },
    cell = false,
  }: { dim?: IUniform<number>; cell?: boolean } = {}): ShaderMaterial {
    return new ShaderMaterial({
      uniforms: {
        ...this.#uniforms,
        uDim: dim,
        uCell: { value: cell ? 1 : 0 },
      },
      vertexShader: PART_VERTEX,
      fragmentShader: PART_FRAGMENT,
    });
  }

  #floorMaterial(
    uniforms: Record<string, IUniform>,
    fragmentShader: string,
  ): ShaderMaterial {
    return new ShaderMaterial({
      uniforms: { ...this.#uniforms, ...uniforms },
      side: DoubleSide,
      vertexShader: FLOOR_VERTEX,
      fragmentShader,
    });
  }

  #arrange(name: Arrangement): Ground {
    this.#dropGround();
    const map = ARRANGEMENTS[name];
    for (const id of PLACE_IDS)
      this.#place(id).group.position.copy(spot(...map.at[id]));

    const curve = new CatmullRomCurve3(
      map.path.map((point) =>
        typeof point === "string" ? spot(...map.at[point]) : spot(...point),
      ),
      true,
      "centripetal",
    );
    curve.arcLengthDivisions = map.path.length * 100;
    const lengths = curve.getLengths();
    const length = lengths[lengths.length - 1] ?? 1;
    const points = curve.getSpacedPoints(WAY);
    const stations: number[] = [];
    map.path.forEach((point, index) => {
      if (typeof point === "string")
        stations.push((lengths[index * 100] ?? 0) / length);
    });
    stations.push(1);

    const near = new Group();
    const far = new Group();
    this.#model.add(near);
    this.#scene.add(far);
    this.#drawShadowMap(map.at);
    far.add(this.#buildGround(map.glow), buildWayShadow(points));
    for (let i = 0; i < 10; i++) {
      const from = Math.round((stations[i] ?? 0) * WAY);
      const to = Math.round((stations[i + 1] ?? 1) * WAY);
      near.add(this.#buildWay(points, from, to, i > 5));
    }
    const { flows, spots } = this.#buildFlows(length, stations[6] ?? 1);
    near.add(...flows.map((flow) => flow.mesh), spots);

    const face = (part: ScenePart) =>
      new Mesh(this.#part(part), this.#partMaterial());
    const faces = [face("tokcase"), face("tokcoin")] as const;
    const marker = new Group();
    marker.add(...faces);
    marker.visible = false;
    this.#markerAt = 0;
    const schools = new Group();
    schools.visible = false;
    far.add(marker, schools);

    this.#ground = {
      name,
      near,
      far,
      points,
      length,
      stations,
      flows,
      spots,
      marker,
      faces,
      schools,
      picture: null,
    };
    return this.#ground;
  }

  #dropGround(): void {
    if (!this.#ground) return;
    const { near, far, picture } = this.#ground;
    this.#model.remove(near);
    this.#scene.remove(far);
    const shared = new Set(this.#geometry.values());
    disposeTree(near, shared);
    disposeTree(far, shared);
    picture?.dispose();
    this.#ground = null;
  }

  /** The shadows of all places in one map, seen from above. */
  #drawShadowMap(at: Readonly<Record<PlaceId, readonly [number, number]>>) {
    const xs = PLACE_IDS.map((id) => at[id][0]);
    const ys = PLACE_IDS.map((id) => at[id][1]);
    const left = Math.min(...xs) - 14;
    const right = Math.max(...xs) + 14;
    const front = Math.min(...ys) - 14;
    const back = Math.max(...ys) + 14;
    this.#uniforms.uBox.value.set(left, -back, right - left, back - front);

    const scene = new Scene();
    scene.background = new Color(0xffffff);
    for (const [id, map] of this.#shadows) {
      const mesh = new Mesh(
        new PlaneGeometry(32, 32),
        new MeshBasicMaterial({ map, ...MULTIPLY }),
      );
      mesh.position.set(at[id][0], at[id][1], 0);
      scene.add(mesh);
    }
    const camera = new OrthographicCamera(left, right, back, front, -10, 10);
    this.#renderer.setRenderTarget(this.#shadowMap);
    this.#renderer.render(scene, camera);
    this.#renderer.setRenderTarget(null);
    disposeTree(scene);
  }

  #buildGround([x, y, across, away]: readonly [
    number,
    number,
    number,
    number,
  ]): Mesh {
    const plane = new PlaneGeometry(900, 900);
    plane.rotateX(-Math.PI / 2);
    plane.setAttribute("ao", new Float32BufferAttribute([1, 1, 1, 1], 1));
    const ground = new Mesh(
      plane,
      this.#floorMaterial(
        {
          uA: { value: linear(0x1f68dd) },
          uB: { value: linear(0x3f92ff) },
          uGlow: { value: new Vector4(x, -y, across, away) },
        },
        GROUND_FRAGMENT,
      ),
    );
    ground.renderOrder = -2;
    return ground;
  }

  /** A stretch of the way: a flat trough with rims. */
  #buildWay(
    points: readonly Vector3[],
    from: number,
    to: number,
    partners: boolean,
  ): Mesh {
    const position: number[] = [];
    const normal: number[] = [];
    const ao: number[] = [];
    const index: number[] = [];
    const along = new Vector3();
    for (let j = from; j <= to; j++) {
      const p = wayPoint(points, j);
      along
        .subVectors(wayPoint(points, j + 1), wayPoint(points, j - 1))
        .normalize();
      for (const [aside, height, side, up, shade] of PROFILE) {
        position.push(p.x - along.z * aside, height, p.z + along.x * aside);
        const size = Math.hypot(side, up);
        normal.push(
          (-along.z * side) / size,
          up / size,
          (along.x * side) / size,
        );
        ao.push(shade);
      }
    }
    const row = PROFILE.length;
    for (let i = 0; i < to - from; i++)
      for (let j = 0; j < row - 1; j++) {
        const k = i * row + j;
        index.push(k, k + 1, k + row, k + 1, k + row + 1, k + row);
      }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(normal, 3));
    geometry.setAttribute("ao", new Float32BufferAttribute(ao, 1));
    geometry.setIndex(index);
    const colour = linear(partners ? 0xffd2be : 0xf4f7fb);
    return new Mesh(
      geometry,
      this.#floorMaterial({ uA: { value: colour } }, WAY_FRAGMENT),
    );
  }

  /** The particles of the two circles and the soft spot under each. */
  #buildFlows(
    length: number,
    doctors: number,
  ): { flows: readonly Flow[]; spots: InstancedMesh } {
    const gap = 2.35;
    const flow = (
      part: ScenePart,
      from: number,
      span: number,
      firstSpot: number,
    ): Flow => {
      const count = Math.floor((length * span) / gap);
      const mesh = new InstancedMesh(
        this.#part(part),
        this.#partMaterial({ cell: true }),
        count,
      );
      mesh.frustumCulled = false;
      return { mesh, count, from, span, firstSpot };
    };
    const big = flow("cellb", 0, doctors, 0);
    const small = flow("cello", doctors, 1 - doctors, big.count);

    const plane = new PlaneGeometry(2.1, 2.1);
    plane.rotateX(-Math.PI / 2);
    const spots = new InstancedMesh(
      plane,
      new MeshBasicMaterial({
        map: softSpot(this.#canvas.ownerDocument),
        transparent: true,
        depthWrite: false,
      }),
      big.count + small.count,
    );
    spots.frustumCulled = false;
    spots.renderOrder = 1;
    return { flows: [big, small], spots };
  }

  #moveParticles(ground: Ground, time: number): void {
    const { points, length, flows, spots } = ground;
    const matrix = new Matrix4();
    const turn = new Quaternion();
    const euler = new Euler();
    const p = new Vector3();
    const one = new Vector3(1, 1, 1);
    const speed = 1.25 / length;
    for (const { mesh, count, from, span, firstSpot } of flows) {
      for (let i = 0; i < count; i++) {
        const at = (from + (((i / count) * span + time * speed) % span)) * WAY;
        const j = Math.floor(at);
        p.lerpVectors(wayPoint(points, j), wayPoint(points, j + 1), at - j);
        const inside = this.#inside(p);
        // A particle dives under the edge of a platform.
        const dive = Math.max(0, Math.min(1, (inside + 1.1) / 1.1));
        const hidden = inside > 1.2;
        p.y = hidden ? HIDDEN : 0.27 - 0.28 * dive * dive;
        const tilt = 0.11 * (1 - dive);
        euler.set(
          Math.sin(i * 2.4 + time * 0.5) * tilt,
          i * 1.7,
          Math.cos(i * 1.9 + time * 0.4) * tilt,
        );
        mesh.setMatrixAt(i, matrix.compose(p, turn.setFromEuler(euler), one));
        p.y = hidden || inside > -0.7 ? HIDDEN : 0.285;
        p.x += 0.1;
        p.z -= 0.16;
        spots.setMatrixAt(
          firstSpot + i,
          matrix.compose(p, turn.identity(), one),
        );
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
    spots.instanceMatrix.needsUpdate = true;
  }

  /** How deep a point lies under a platform; below zero it is outside. */
  #inside(p: Vector3): number {
    let deepest = -9;
    for (const [id, { group }] of this.#places) {
      const [width, depth, turn] = PLATFORMS[id];
      const dx = p.x - group.position.x;
      const dy = group.position.z - p.z;
      if (depth === 0) {
        deepest = Math.max(deepest, width - Math.hypot(dx, dy));
        continue;
      }
      const cos = Math.cos(turn * DEGREE);
      const sin = Math.sin(turn * DEGREE);
      deepest = Math.max(
        deepest,
        Math.min(
          width - Math.abs(dx * cos + dy * sin),
          depth - Math.abs(dy * cos - dx * sin),
        ),
      );
    }
    return deepest;
  }

  /**
   * Where the marker of the case waits for a place, in turns: the free point of
   * the way before it, or after it when the place would hide the first one.
   */
  #station({ points, stations }: Ground, number: number): number {
    const index = (at: number) => Math.round((stations[at] ?? 1) * WAY);
    const own = index(number);
    const free = (to: number, by: 1 | -1) => {
      let best = own;
      let least = 9;
      for (let j = own; j !== to; j += by) {
        const inside = this.#inside(wayPoint(points, j));
        if (inside < least) {
          least = inside;
          best = j;
        }
        if (inside < -1.3) break;
      }
      return best;
    };
    const before = free(index(number - 1), -1);
    const after = free(index(number + 1), 1);
    const z = (j: number) => wayPoint(points, j).z;
    const behind = z(before) < z(own) - 3.5 && z(after) > z(before);
    return (behind ? after : before) / WAY;
  }

  #putMarker({ points, marker }: Ground, turns: number): void {
    const at = (((turns % 1) + 1) % 1) * WAY;
    const j = Math.floor(at);
    const p = wayPoint(points, j).clone();
    p.lerp(wayPoint(points, j + 1), at - j);
    marker.position.set(p.x, 0, p.z);
  }

  /**
   * The other schools stand on the same platform: one picture of the model is
   * drawn off the screen and put around it.
   */
  #placeSchools(ground: Ground, az: number, el: number): void {
    if (ground.picture) return;
    const renderer = this.#renderer;
    const { dir, right, up } = basis(az, el);
    const wide = ground.name === "wide";
    const [width, height] = wide ? [84, 50] : [44, 62];
    const centre = wide ? spot(5, 0, 2) : spot(0, -4, 2);
    const camera = new OrthographicCamera(
      -width / 2,
      width / 2,
      height / 2,
      -height / 2,
      1,
      400,
    );
    camera.position.copy(centre).addScaledVector(dir, 200);
    camera.up.copy(up);
    camera.lookAt(centre);

    const scale = 1024 / (wide ? width : height);
    const picture = new WebGLRenderTarget(
      Math.round(width * scale),
      Math.round(height * scale),
      {
        samples: 4,
        generateMipmaps: true,
        minFilter: LinearMipmapLinearFilter,
      },
    );
    ground.picture = picture;
    const { background } = this.#scene;
    const eye = this.#uniforms.uCam.value.clone();
    this.#scene.background = null;
    ground.far.visible = false;
    this.#uniforms.uCam.value.copy(camera.position);
    // The step may follow one that dims the places; a school is always bright.
    const dims = [...this.#places.values()].map(({ dim }) => dim);
    const dimmed = dims.map(({ value }) => value);
    for (const dim of dims) dim.value = 0;
    renderer.setClearColor(GROUND, 0);
    renderer.setRenderTarget(picture);
    renderer.clear();
    renderer.render(this.#scene, camera);
    renderer.setRenderTarget(null);
    this.#scene.background = background;
    ground.far.visible = true;
    this.#uniforms.uCam.value.copy(eye);
    dims.forEach((dim, index) => {
      dim.value = dimmed[index] ?? 0;
    });

    const plane = new PlaneGeometry(width, height);
    const material = new MeshBasicMaterial({
      map: picture.texture,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
      depthWrite: false,
    });
    const turn = new Quaternion().setFromRotationMatrix(
      new Matrix4().makeBasis(right, up, dir),
    );
    for (const [x, y] of schoolSpots(ground.name)) {
      const school = new Mesh(plane, material);
      school.position.copy(spot(x, y, 2));
      school.quaternion.copy(turn);
      ground.schools.add(school);
    }
  }

  // The camera

  /** A long lens: 22 degrees over the longer side of the stage. */
  #aim(view: CameraView, camera: PerspectiveCamera): void {
    const width = this.#width;
    const height = this.#height;
    const slope = Math.tan(11 * DEGREE) * (width > height ? height / width : 1);
    const distance = height / (2 * slope * view.z);
    const { dir, right, up } = basis(view.az, view.el);
    camera.fov = (2 * Math.atan(slope)) / DEGREE;
    camera.aspect = width / height;
    camera.near = Math.max(1, distance * 0.25);
    camera.far = distance * 3 + 300;
    camera.updateProjectionMatrix();
    camera.position
      .copy(view.p)
      .addScaledVector(right, -(view.cx - width / 2) / view.z)
      .addScaledVector(up, (view.cy - height / 2) / view.z)
      .addScaledVector(dir, distance);
    camera.up.copy(up);
    camera.lookAt(camera.position.clone().sub(dir));
    camera.updateMatrixWorld();
  }

  /** The view that fits a shot into the free part of the stage. */
  #frame(
    ground: Ground,
    shot: Shot,
    station: number | null,
    area: Area,
  ): CameraView {
    const { tag } = ARRANGEMENTS[ground.name];
    const points: Vector3[] = [];
    for (const id of shot.places) {
      const { group, outline } = this.#place(id);
      const at = group.position;
      for (const point of outline) points.push(point.clone().add(at));
      if (station !== null) {
        const marker = wayPoint(ground.points, Math.round(station * WAY));
        for (const aside of [-1.1, 1.1])
          for (const height of [0, 3.6])
            points.push(new Vector3(marker.x + aside, height, marker.z));
      }
      if (shot.nameRoom > 0) {
        const [aside, below] = tag[id];
        points.push(new Vector3(at.x + aside, 0, at.z + below + shot.nameRoom));
      }
    }
    if (shot.schools) {
      const [across, away] = ground.name === "wide" ? [30, 20] : [15, 26];
      for (const [x, y] of schoolSpots(ground.name))
        points.push(spot(x - across, y + away), spot(x + across, y - away));
    }

    const { right, up } = basis(shot.az, shot.el);
    const p = new Vector3();
    for (const point of points) p.add(point);
    p.divideScalar(points.length);
    const cx = area.x + area.width / 2;
    const cy = area.y + area.height / 2;
    let z = 10;
    const seen = new Vector3();
    for (let i = 0; i < 9; i++) {
      this.#aim({ p, z, az: shot.az, el: shot.el, cx, cy }, this.#probe);
      let left = 1e9;
      let top = 1e9;
      let end = -1e9;
      let bottom = -1e9;
      for (const point of points) {
        const { x, y } = this.#toStage(seen.copy(point).project(this.#probe));
        left = Math.min(left, x);
        end = Math.max(end, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
      p.addScaledVector(right, ((left + end) / 2 - cx) / z);
      p.addScaledVector(up, -((top + bottom) / 2 - cy) / z);
      z = Math.min(
        shot.closest,
        z * Math.min(area.width / (end - left), area.height / (bottom - top)),
      );
    }
    return { p, z, az: shot.az, el: shot.el, cx, cy };
  }

  #go(
    ground: Ground,
    to: CameraView,
    shot: Shot,
    station: number | null,
    instant: boolean,
  ): void {
    const from = this.#at;
    const flies = from !== null && !instant && !this.#reducedMotion;

    ground.marker.visible = station !== null;
    let marker: Flight["marker"] = null;
    if (station !== null) {
      let start = this.#markerAt;
      let end = station;
      if (end < start - 1e-6) end += 1;
      if (!flies || end - start > 0.6) start = end;
      this.#markerAt = end % 1;
      marker = [start, end];
      if (!flies) this.#putMarker(ground, end);
    }
    if (flies)
      this.#flight = {
        from,
        to,
        start: this.#clock.time,
        duration: shot.flight,
        marker,
      };
    else {
      this.#flight = null;
      this.#at = to;
    }

    for (const [id, node] of this.#places)
      node.dimTo = shot.bright && !shot.bright.includes(id) ? shot.dim : 0;
    if (shot.schools) {
      this.#placeSchools(ground, to.az, to.el);
      ground.schools.visible = true;
    }
    this.#schoolsStay = shot.schools;
  }

  #fly(ground: Ground, flight: Flight, now: number): void {
    const { from, to, marker } = flight;
    const k = Math.min(1, (now - flight.start) / flight.duration);
    const eased = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
    const mix = (a: number, b: number) => a + (b - a) * eased;
    // Between two places of the case the camera steps back a little.
    const back = marker ? Math.sin(Math.PI * k) * 0.32 : 0;
    this.#at = {
      p: from.p.clone().lerp(to.p, eased),
      z: Math.exp(mix(Math.log(from.z), Math.log(to.z)) - back),
      az: mix(from.az, to.az),
      el: mix(from.el, to.el),
      cx: mix(from.cx, to.cx),
      cy: mix(from.cy, to.cy),
    };
    if (marker) this.#putMarker(ground, mix(...marker));
    if (k >= 1) this.#flight = null;
  }

  #draw(now: number): void {
    const ground = this.#ground;
    if (!ground) return;
    if (this.#flight) this.#fly(ground, this.#flight, now);
    const view = this.#at;
    if (!view) return;

    const still = this.#reducedMotion;
    // The model leans a little after the pointer.
    const [px, py] = this.#pointer;
    if (still) this.#sway = [0, 0];
    else {
      this.#sway[0] += (px * 2.4 - this.#sway[0]) * 0.06;
      this.#sway[1] += (py * 1.6 - this.#sway[1]) * 0.06;
    }
    this.#aim(
      { ...view, az: view.az + this.#sway[0], el: view.el + this.#sway[1] },
      this.#camera,
    );
    this.#uniforms.uCam.value.copy(this.#camera.position);

    const time = still ? 0 : now / 1000;
    this.#moveParticles(ground, time);
    for (const { dim, dimTo } of this.#places.values())
      dim.value += (dimTo - dim.value) * (still ? 1 : 0.12);
    ground.marker.position.y = 1 + Math.sin(time * 2) * 0.12;
    ground.marker.rotation.y = view.az * DEGREE + Math.sin(time * 1.1) * 0.22;
    if (!this.#schoolsStay && !this.#flight) ground.schools.visible = false;

    this.#renderer.render(this.#scene, this.#camera);
    if (!this.#drawn) {
      this.#drawn = true;
      this.#options.onFirstFrame?.();
    }
    const labels = this.#options.onFrame && this.labels();
    if (labels) this.#options.onFrame?.(labels);
  }

  #project(x: number, height: number, z: number) {
    return this.#toStage(new Vector3(x, height, z).project(this.#camera));
  }

  #toStage(seen: Vector3) {
    return {
      x: ((seen.x + 1) / 2) * this.#width,
      y: ((1 - seen.y) / 2) * this.#height,
    };
  }
}

function basis(az: number, el: number) {
  const a = az * DEGREE;
  const e = el * DEGREE;
  const dir = new Vector3(
    Math.sin(a) * Math.cos(e),
    Math.sin(e),
    Math.cos(a) * Math.cos(e),
  );
  const right = new Vector3(Math.cos(a), 0, -Math.sin(a));
  return { dir, right, up: new Vector3().crossVectors(dir, right) };
}

/** A point of the closed way; any whole number is good. */
function wayPoint(points: readonly Vector3[], index: number): Vector3 {
  return points[((index % WAY) + WAY) % WAY]!;
}

/** Darkens what lies below it, whatever the order of drawing. */
const MULTIPLY = {
  blending: CustomBlending,
  blendEquation: AddEquation,
  blendSrc: ZeroFactor,
  blendDst: SrcColorFactor,
  depthTest: false,
  depthWrite: false,
  transparent: true,
} as const;

/** The soft shadow on both sides of the way. */
function buildWayShadow(points: readonly Vector3[]): Mesh {
  const position: number[] = [];
  const colour: number[] = [];
  const along = new Vector3();
  const at = (j: number, aside: number) => {
    const p = wayPoint(points, j);
    along
      .subVectors(wayPoint(points, j + 1), wayPoint(points, j - 1))
      .normalize();
    return [
      p.x + 0.12 - along.z * aside,
      -p.z + 0.2 - along.x * aside,
      0,
    ] as const;
  };
  for (let j = 0; j < WAY; j++)
    for (let k = 0; k < WAY_SHADOW.length - 1; k++) {
      const [a, shadeA] = WAY_SHADOW[k]!;
      const [b, shadeB] = WAY_SHADOW[k + 1]!;
      const nearA = at(j, a);
      const nearB = at(j, b);
      const farA = at(j + 1, a);
      const farB = at(j + 1, b);
      position.push(...nearA, ...nearB, ...farA, ...nearB, ...farB, ...farA);
      for (const c of [shadeA, shadeB, shadeA, shadeB, shadeB, shadeA])
        colour.push(c, c, c * 0.6 + 0.4);
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colour, 3));
  const shadow = new Mesh(
    geometry,
    new MeshBasicMaterial({
      ...MULTIPLY,
      vertexColors: true,
      side: DoubleSide,
      transparent: false,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = -1;
  return shadow;
}

function partGeometry(part: ModelPart): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(part.position, 3));
  geometry.setAttribute("normal", new BufferAttribute(part.normal, 3, true));
  geometry.setAttribute("tint", new BufferAttribute(part.tint, 3, true));
  geometry.setAttribute("gl", new BufferAttribute(part.gloss, 1));
  geometry.setIndex(new BufferAttribute(part.index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

function softSpot(document: Document): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("the browser draws no 2D canvas");
  const gradient = context.createRadialGradient(32, 32, 12, 32, 32, 32);
  gradient.addColorStop(0, "rgba(24,60,130,.42)");
  gradient.addColorStop(1, "rgba(24,60,130,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  return new CanvasTexture(canvas);
}

/** Frees the geometry, the materials and the textures under a node. */
function disposeTree(
  root: Group | Scene,
  shared: ReadonlySet<BufferGeometry> = new Set(),
): void {
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    const mesh = node as Mesh<BufferGeometry, Material>;
    if (!shared.has(mesh.geometry)) mesh.geometry.dispose();
    if (mesh.material instanceof MeshBasicMaterial)
      if (mesh.material.map instanceof CanvasTexture)
        mesh.material.map.dispose();
    mesh.material.dispose();
    if (mesh instanceof InstancedMesh) mesh.dispose();
  });
}
