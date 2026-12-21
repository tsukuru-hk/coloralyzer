/**
 * 撮影専用ページの入口。外（見えないブラウザを動かす道具）から呼ぶ口を `window.__capture` に置く。
 *
 *   await __capture.set(場面の指定)  … 場面を組み立てる。{ duration, size } を返す
 *   __capture.frame(t)               … 時刻 t（秒）の絵を描く
 *   __capture.png()                  … いま描いてある絵を PNG の data URL で返す
 *
 * 場面の指定の書き方は docs/capture.md。
 */
import { createGamutStage } from './gamutStage'
import type { GamutStage } from './gamutStage'
import type { CaptureScene } from './sceneSpec'

/** `window.__capture` の形。 */
export interface CaptureApi {
  set: (scene: CaptureScene) => Promise<{ duration: number; size: [number, number] }>
  frame: (t: number) => void
  png: () => string
}

declare global {
  interface Window {
    __capture: CaptureApi
  }
}

let stage: GamutStage | null = null

window.__capture = {
  async set(scene) {
    if (scene.view !== 'gamut3d') throw new Error(`まだ撮れない画面: ${String(scene.view)}（いまは gamut3d だけ）`)
    if (stage) {
      stage.dispose()
      stage.canvas.remove()
      stage = null
    }
    const canvas = document.createElement('canvas')
    document.body.appendChild(canvas)
    stage = await createGamutStage(scene, canvas)
    stage.render(0)
    return { duration: stage.duration, size: [canvas.width, canvas.height] }
  },
  frame(t) {
    if (!stage) throw new Error('先に set で場面を渡す')
    stage.render(t)
  },
  png() {
    if (!stage) throw new Error('先に set で場面を渡す')
    return stage.canvas.toDataURL('image/png')
  },
}
