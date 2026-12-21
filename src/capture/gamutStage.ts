/**
 * 撮影専用ページの 3D ガマット。場面の指定から three.js の場面を組み立て、時刻 t の絵を描く。
 *
 * 画面の 3D ガマット（features/gamut-3d/GamutScene.vue）と同じ見た目にするため、
 * 色域の枠・点の大きさ・描画の設定をそろえている。
 * 実時間では動かない: 同じ指定と同じ t なら、いつ描いても同じ絵になる。
 */
import {
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  NoToneMapping,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import { buildReferenceGrid } from '@/features/gamut-3d/referenceGrid'
import { generateGamutPointCloud } from '@/infrastructure/gamutPointCloudGenerator'
import {
  createCameraTrack,
  drawProgress,
  resolvePath,
  sceneDuration,
} from './sceneSpec'
import type { CaptureScene, DrawSpec, Ease, PathPoint, ResolvedCamera } from './sceneSpec'

/** 画像の点の半径（GamutPointCloud.vue の POINT_SIZE と同じ） */
const POINT_SIZE = 0.025
/** 道すじの点の大きさの初期値（画像の点の何倍か） */
const PATH_POINT_SIZE = 2.4
const DEG = Math.PI / 180

/** 時刻で出る量が変わる部品 */
interface Drawable {
  draw?: DrawSpec
  ease?: Ease
  /** 0–1 の出ている量を反映する */
  apply: (progress: number) => void
}

/** 組み立て済みの場面。 */
export interface GamutStage {
  /** 動きが終わる時刻（秒） */
  readonly duration: number
  readonly canvas: HTMLCanvasElement
  /** 時刻 t（秒）の絵を描く */
  render: (t: number) => void
  dispose: () => void
}

/** 画像を読み込んで、ピクセルの並びにする（sRGB として読む）。 */
async function loadImageData(src: string): Promise<ImageData> {
  const img = new Image()
  img.src = src
  await img.decode().catch(() => {
    throw new Error('画像を読み込めない')
  })
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' })
  if (!ctx) throw new Error('画像を読むための canvas を作れない')
  ctx.drawImage(img, 0, 0)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

/** 点の集まりを 1 つのメッシュにする。 */
function buildPointMesh(
  positions: ArrayLike<number>,
  colorAt: (i: number, out: Color) => void,
  count: number,
  radius: number,
  detail: [number, number] = [8, 6],
): InstancedMesh {
  const mesh = new InstancedMesh(new SphereGeometry(1, ...detail), new MeshBasicMaterial(), count)
  const m = new Matrix4()
  const pos = new Vector3()
  const color = new Color()
  for (let i = 0; i < count; i++) {
    pos.set(positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!)
    m.makeScale(radius, radius, radius)
    m.setPosition(pos)
    mesh.setMatrixAt(i, m)
    colorAt(i, color)
    mesh.setColorAt(i, color)
  }
  mesh.instanceMatrix.needsUpdate = true
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  return mesh
}

function flatPositions(path: PathPoint[]): number[] {
  return path.flatMap((p) => [p.position.x, p.position.y, p.position.z])
}

function placeCamera(camera: PerspectiveCamera, cam: ResolvedCamera): void {
  // 真上・真下ちょうどは向きが決まらないので、ほんの少しだけ傾ける
  const elevation = Math.max(-89.9, Math.min(89.9, cam.elevation)) * DEG
  const azimuth = cam.azimuth * DEG
  const horizontal = cam.distance * Math.cos(elevation)
  camera.position.set(
    cam.lookAt.x + horizontal * Math.cos(azimuth),
    cam.lookAt.y + cam.distance * Math.sin(elevation),
    cam.lookAt.z + horizontal * Math.sin(azimuth),
  )
  camera.up.set(0, 1, 0)
  camera.lookAt(cam.lookAt.x, cam.lookAt.y, cam.lookAt.z)
  if (camera.fov !== cam.fov) {
    camera.fov = cam.fov
    camera.updateProjectionMatrix()
  }
}

/**
 * 場面の指定から、描ける場面を組み立てる。
 *
 * @param spec 場面の指定
 * @param canvas 描く先
 */
export async function createGamutStage(spec: CaptureScene, canvas: HTMLCanvasElement): Promise<GamutStage> {
  const [width, height] = spec.size ?? [1920, 1080]

  // 画面の 3D ガマット（GamutScene.vue の TresCanvas）と同じ設定（アンチエイリアスあり・トーンマッピングなし・sRGB 出力）。
  // トーンマッピングを切るのは、点の色を元の色のまま出すため
  const renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(1)
  renderer.setSize(width, height, false)
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
  renderer.toneMapping = NoToneMapping
  renderer.outputColorSpace = SRGBColorSpace
  renderer.setClearColor(new Color(spec.background ?? '#a0a0a0'), 1)

  const scene = new Scene()
  const camera = new PerspectiveCamera(20, width / height, 0.1, 1000)
  const drawables: Drawable[] = []

  if (spec.wireframe !== false) scene.add(buildReferenceGrid(spec.wireframe ?? 'srgb'))

  for (const item of spec.points ?? []) {
    if (item.image !== undefined) {
      const imageData = await loadImageData(item.image)
      const cloud = generateGamutPointCloud({ imageData, colorSpace: 'srgb' }, item.max)
      if (!cloud.isSuccess()) throw new Error('画像から点を作れない')
      const { positions, colors, count } = cloud.value
      const mesh = buildPointMesh(
        positions,
        (i, out) => out.setRGB(colors[i * 3]!, colors[i * 3 + 1]!, colors[i * 3 + 2]!, SRGBColorSpace),
        count,
        POINT_SIZE * (item.size ?? 1),
      )
      scene.add(mesh)
      drawables.push({ draw: item.draw, ease: item.ease, apply: (p) => { mesh.count = Math.round(count * p) } })
    } else {
      const path = resolvePath(item)
      const mesh = buildPointMesh(
        flatPositions(path),
        (i, out) => out.set(path[i]!.hex),
        path.length,
        POINT_SIZE * (item.size ?? PATH_POINT_SIZE),
        [24, 16], // 大きく出すことが多いので、角が見えないよう細かくする
      )
      scene.add(mesh)
      drawables.push({ draw: item.draw, ease: item.ease, apply: (p) => { mesh.count = Math.round(path.length * p) } })
    }
  }

  for (const item of spec.lines ?? []) {
    const path = resolvePath(item)
    if (path.length < 2) throw new Error('線には 2 つ以上の色が要る')
    const geometry = new LineGeometry()
    geometry.setPositions(flatPositions(path))
    const color = new Color()
    geometry.setColors(path.flatMap((p) => {
      color.set(item.color ?? p.hex)
      return [color.r, color.g, color.b]
    }))
    const material = new LineMaterial({ linewidth: item.width ?? 5, vertexColors: true })
    material.resolution.set(width, height)
    const line = new Line2(geometry, material)
    scene.add(line)
    const segments = path.length - 1
    drawables.push({
      draw: item.draw,
      ease: item.ease,
      apply: (p) => {
        geometry.instanceCount = Math.round(segments * p)
        line.visible = geometry.instanceCount > 0
      },
    })
  }

  const cameraAt = createCameraTrack(spec.camera)

  return {
    duration: sceneDuration(spec),
    canvas,
    render(t) {
      placeCamera(camera, cameraAt(t))
      for (const d of drawables) d.apply(drawProgress(t, d.draw, d.ease))
      renderer.render(scene, camera)
    },
    dispose() {
      renderer.dispose()
    },
  }
}
