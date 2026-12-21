# 撮影専用ページ（capture.html）

解説動画などの素材として、Coloralyzer の絵を「場面の指定」から撮るためのページ。ボタンや説明は出さず、指定どおりに描くだけ。

```
外の道具（見えないブラウザ）──場面の指定（JSON）──▶ capture.html ──▶ 静止画 / コマごとの絵
```

- 開けるのは開発サーバーだけ（`npm run dev` → `/capture.html`）。公開ビルドには入れていない。
- 実時間では動かない。同じ指定と同じ時刻なら、いつ描いても同じ絵になる（回転や線が伸びる動きも、時刻 t を渡して 1 コマずつ描く）。
- いま描けるのは 3D ガマットだけ（視点・回転、画像の色の点、色を直接指定した点、線）。

## 外から呼ぶ口（`window.__capture`）

| 呼び方 | すること |
|---|---|
| `await __capture.set(場面)` | 場面を組み立てる。`{ duration, size }` を返す |
| `__capture.frame(t)` | 時刻 t（秒）の絵を描く |
| `__capture.png()` | いま描いてある絵を PNG の data URL で返す |

## 場面の指定

型と各項目の意味は `src/capture/sceneSpec.ts` の `CaptureScene`。

```json
{
  "view": "gamut3d",
  "size": [1920, 1080],
  "camera": [{ "t": 0, "azimuth": 45 }, { "t": 4, "azimuth": 225 }],
  "points": [{ "colors": ["#ffff00", "#0000ff"], "size": 4 }],
  "lines": [{ "from": "#ffff00", "to": "#0000ff", "via": "oklch", "draw": [0.5, 1.5] }]
}
```

## コードの場所

| 役割 | ファイル |
|---|---|
| 入口（`window.__capture`） | `src/capture/main.ts` |
| 指定の型、色・道すじ・時刻の計算 | `src/capture/sceneSpec.ts` |
| 3D ガマットを描く | `src/capture/gamutStage.ts` |
| 色域の枠（画面の 3D ガマットと共用） | `src/features/gamut-3d/referenceGrid.ts` |

見た目は画面の 3D ガマットにそろえている（色域の枠は同じコード、点の大きさと描画の設定は同じ値）。画面側の見た目を変えたら、`gamutStage.ts` の値も合わせる。
