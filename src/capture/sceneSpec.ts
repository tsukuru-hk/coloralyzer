/**
 * 撮影専用ページが受け取る「場面の指定」の型と、色・道すじ・時刻の計算。
 * three.js に依存しない（描くのは gamutStage.ts）。
 */
import { converter, interpolate, oklch, formatHex } from 'culori'
import type { WireframeGamut } from '@/domain/colorSpace'
import { oklchToPosition } from '@/domain/oklchTo3d'
import type { Point3D } from '@/domain/oklchTo3d'

/** 色の指し方。CSS の色の文字列（`#ffff00`・`oklch(0.7 0.2 140)` など）か、OKLCH の数値。 */
export type ColorRef = string | { l: number; c: number; h: number }

/** 動きの緩急。`inOut` はゆっくり始まってゆっくり止まる、`linear` は一定の速さ。 */
export type Ease = 'inOut' | 'linear'

/** 視点。書かなかった項目は `view` の型（なければ初期視点）の値になる。 */
export interface CameraSpec {
  /** 視点の型。default = アプリの初期視点、top = 真上、side = 真横、bottom = 真下 */
  view?: 'default' | 'top' | 'side' | 'bottom'
  /** カメラが立つ方角（度）。色相の角度と同じ向き（0 = 赤み、90 = 黄み、180 = 緑み、270 = 青み のあたり） */
  azimuth?: number
  /** 見下ろす角度（度）。0 = 真横、90 = 真上、負なら下から */
  elevation?: number
  /** 注視点までの距離。小さいほど寄る（初期視点は約 11.1） */
  distance?: number
  /** 画面のまん中に置く色（立体の中の位置）。書かなければ立体の中心（L 0.5 の無彩色） */
  lookAt?: ColorRef
  /** 画角（度）。初期値 20 */
  fov?: number
}

/** 視点のキーフレーム。`t` 秒の時点でこの視点になる。 */
export interface CameraKey extends CameraSpec {
  t: number
  /** 前のキーからここまでの緩急。初期値 inOut */
  ease?: Ease
}

/** 色の道すじ。`colors` で並べるか、`from`→`to` を `via` の色空間でつなぐ。 */
export interface PathSpec {
  colors?: ColorRef[]
  from?: ColorRef
  to?: ColorRef
  /** つなぎ方。rgb = RGB でまっすぐ、oklch = 色相をまわる、oklab = 立体の中をまっすぐ。初期値 oklab */
  via?: 'rgb' | 'oklch' | 'oklab'
  /** `from`→`to` を何個の色に分けるか。初期値 48 */
  steps?: number
  /**
   * sRGB で表せない色を、画面に出る色（RGB の各値を 0–1 に切りつめた色）の場所に打つか。初期値 true。
   * false にすると、計算上の場所にそのまま打つ（色域の枠の外へはみ出すことがある）。
   */
  clip?: boolean
}

/** 少しずつ出す指定。`[始まる秒, 終わる秒]` の間に、道すじの先頭から順に出る。 */
export type DrawSpec = [number, number]

/** 点の集まり。画像の色か、色の道すじ。 */
export interface PointsSpec extends PathSpec {
  /** 画像（data URL か、このページから読める URL）。その画像に入っている色を点で打つ */
  image?: string
  /** 画像から拾う点の上限。初期値 20000 */
  max?: number
  /** 点の大きさ（1 = アプリの画像の点と同じ）。初期値は、画像なら 1、道すじなら 2.4 */
  size?: number
  draw?: DrawSpec
  ease?: Ease
}

/** 立体の中に引く線。 */
export interface LineSpec extends PathSpec {
  /** 線の色。書かなければ、通っている場所の色そのもの */
  color?: string
  /** 線の太さ（ピクセル）。初期値 5 */
  width?: number
  draw?: DrawSpec
  ease?: Ease
}

/** 場面の指定の全体。 */
export interface CaptureScene {
  /** どの画面か。いまは 3D ガマットだけ */
  view: 'gamut3d'
  /** 絵の大きさ [幅, 高さ]。初期値 [1920, 1080] */
  size?: [number, number]
  /** 背景の色。初期値はアプリと同じ #a0a0a0 */
  background?: string
  /** 色域の枠。false で出さない。初期値 srgb */
  wireframe?: WireframeGamut | false
  /** 視点。1 つ書けば止まった視点、キーフレームの並びを書けば動く */
  camera?: CameraSpec | CameraKey[]
  points?: PointsSpec[]
  lines?: LineSpec[]
}

/** すべての項目が埋まった視点。 */
export interface ResolvedCamera {
  azimuth: number
  elevation: number
  distance: number
  lookAt: Point3D
  fov: number
}

/** 道すじの上の 1 点。 */
export interface PathPoint {
  position: Point3D
  /** 表示する色（sRGB の 16 進） */
  hex: string
}

// アプリの初期視点（カメラ [7, 5, 7]・注視点は原点・画角 20°）を、方角・見下ろす角度・距離で表したもの
const DEFAULT_DISTANCE = Math.hypot(7, 5, 7)
const DEFAULT_ELEVATION = (Math.asin(5 / DEFAULT_DISTANCE) * 180) / Math.PI
const VIEW_ANGLES: Record<NonNullable<CameraSpec['view']>, { azimuth: number; elevation: number }> = {
  default: { azimuth: 45, elevation: DEFAULT_ELEVATION },
  // 真上・真下では、azimuth の色相が画面の下（手前）に来る
  top: { azimuth: 90, elevation: 90 },
  side: { azimuth: 90, elevation: 0 },
  bottom: { azimuth: 90, elevation: -90 },
}

/** 色の指定を OKLCH にする。読めない色ならエラー。 */
export function toOklch(ref: ColorRef): { l: number; c: number; h: number } {
  if (typeof ref !== 'string') return { l: ref.l, c: ref.c, h: ref.h }
  const color = oklch(ref)
  if (!color) throw new Error(`色として読めない: ${ref}`)
  return { l: color.l, c: color.c, h: color.h ?? 0 }
}

/** 色の指定を、立体の中の位置にする。 */
export function toPosition(ref: ColorRef): Point3D {
  const { l, c, h } = toOklch(ref)
  return oklchToPosition(l, c, h)
}

const toRgb = converter('rgb')
const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

function toPathPoint(ref: ColorRef, clip: boolean): PathPoint {
  const raw = toOklch(ref)
  const hex = formatHex({ mode: 'oklch', ...raw })
  if (!clip) return { position: oklchToPosition(raw.l, raw.c, raw.h), hex }
  // 画面に出る色（切りつめた色）が、立体の中で実際にある場所
  const rgb = toRgb({ mode: 'oklch', ...raw })
  const shown = rgb && oklch({ mode: 'rgb', r: clamp01(rgb.r), g: clamp01(rgb.g), b: clamp01(rgb.b) })
  if (!shown) throw new Error('道すじの色を計算できない')
  return { position: oklchToPosition(shown.l, shown.c, shown.h ?? 0), hex }
}

/** 道すじの指定を、点の並びにする。 */
export function resolvePath(spec: PathSpec): PathPoint[] {
  const clip = spec.clip ?? true
  if (spec.colors) return spec.colors.map((c) => toPathPoint(c, clip))
  if (spec.from === undefined || spec.to === undefined) {
    throw new Error('道すじには colors か、from と to が要る')
  }
  const steps = Math.max(2, Math.round(spec.steps ?? 48))
  const from = toOklch(spec.from)
  const to = toOklch(spec.to)
  const mix = interpolate(
    [{ mode: 'oklch', ...from }, { mode: 'oklch', ...to }],
    spec.via ?? 'oklab',
  )
  const points: PathPoint[] = []
  for (let i = 0; i < steps; i++) {
    const color = oklch(mix(i / (steps - 1)))
    if (!color) throw new Error('道すじの色を計算できない')
    points.push(toPathPoint({ l: color.l, c: color.c, h: color.h ?? 0 }, clip))
  }
  return points
}

/** 0–1 の進み具合に緩急をかける。 */
export function applyEase(p: number, ease: Ease = 'inOut'): number {
  const x = Math.min(1, Math.max(0, p))
  if (ease === 'linear') return x
  return x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2
}

/** `draw` の指定から、時刻 t でどこまで出ているか（0–1）を返す。指定がなければ、ずっと全部出ている。 */
export function drawProgress(t: number, draw?: DrawSpec, ease: Ease = 'linear'): number {
  if (!draw) return 1
  const [start, end] = draw
  if (end <= start) return t >= start ? 1 : 0
  return applyEase((t - start) / (end - start), ease)
}

function resolveCamera(spec: CameraSpec): ResolvedCamera {
  const base = VIEW_ANGLES[spec.view ?? 'default']
  return {
    azimuth: spec.azimuth ?? base.azimuth,
    elevation: spec.elevation ?? base.elevation,
    distance: spec.distance ?? DEFAULT_DISTANCE,
    lookAt: spec.lookAt === undefined ? { x: 0, y: 0, z: 0 } : toPosition(spec.lookAt),
    fov: spec.fov ?? 20,
  }
}

const lerp = (a: number, b: number, p: number): number => a + (b - a) * p

/**
 * 時刻 t の視点を返す関数を作る。
 * キーフレームの間は、方角・角度・距離・注視点をそれぞれ補間する（方角は 360 を超えて書けば、その分だけまわる）。
 */
export function createCameraTrack(spec: CaptureScene['camera']): (t: number) => ResolvedCamera {
  if (!Array.isArray(spec)) {
    const fixed = resolveCamera(spec ?? {})
    return () => fixed
  }
  if (spec.length === 0) throw new Error('camera のキーフレームが空')
  const keys = [...spec].sort((a, b) => a.t - b.t).map((k) => ({ t: k.t, ease: k.ease, cam: resolveCamera(k) }))
  return (t) => {
    const first = keys[0]!
    const last = keys[keys.length - 1]!
    if (t <= first.t) return first.cam
    if (t >= last.t) return last.cam
    const i = keys.findIndex((k) => k.t > t)
    const a = keys[i - 1]!
    const b = keys[i]!
    const p = applyEase((t - a.t) / (b.t - a.t), b.ease)
    return {
      azimuth: lerp(a.cam.azimuth, b.cam.azimuth, p),
      elevation: lerp(a.cam.elevation, b.cam.elevation, p),
      distance: lerp(a.cam.distance, b.cam.distance, p),
      lookAt: {
        x: lerp(a.cam.lookAt.x, b.cam.lookAt.x, p),
        y: lerp(a.cam.lookAt.y, b.cam.lookAt.y, p),
        z: lerp(a.cam.lookAt.z, b.cam.lookAt.z, p),
      },
      fov: lerp(a.cam.fov, b.cam.fov, p),
    }
  }
}

/** 場面の動きが終わる時刻（秒）。動きがなければ 0。 */
export function sceneDuration(scene: CaptureScene): number {
  const ends: number[] = [0]
  if (Array.isArray(scene.camera)) ends.push(...scene.camera.map((k) => k.t))
  for (const item of [...(scene.points ?? []), ...(scene.lines ?? [])]) {
    if (item.draw) ends.push(item.draw[1])
  }
  return Math.max(...ends)
}
