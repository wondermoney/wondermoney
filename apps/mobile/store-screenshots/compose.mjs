#!/usr/bin/env node
/**
 * Composes the App Store and Google Play screenshots (issue #795) from raw captures.
 *
 *   pnpm --filter @wondermoney/mobile store:compose --in <raw dir> --out <out dir>
 *     [--locale en --locale pt-PT …] [--target app-store-iphone-6.9 …]
 *
 * <raw dir> holds `<device>/<locale>/<nn>-<frame>.png` as the app-screenshots skill names them
 * (`iphone-6.9`, `ipad-13`, `android-phone`). Each output is the brand violet, the frame's caption
 * from `captions.json` at the top (first sentence white, the next in lavender) and the capture in a
 * plain device frame with a shadow, flattened to an RGB PNG (no alpha: both stores reject it) at
 * the size the store asks for. Also writes one Play feature graphic per locale and an `index.html`
 * contact sheet. Outputs go to <out dir>, never the repository.
 *
 * Drawn with @napi-rs/canvas (Skia) and the app's own Geist file, so the text needs no system
 * fonts; sharp drops the alpha channel. Colours are DESIGN.md tokens as sRGB.
 */
import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { createCanvas, GlobalFonts, loadImage } from "@napi-rs/canvas"
import sharp from "sharp"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MOBILE_ROOT = path.resolve(HERE, "..")

const COLORS = {
  background: "#6044b5", // primary oklch(0.48 0.17 290)
  caption: "#ffffff",
  captionSecond: "#d9d0f7", // violet 290 at L 0.87, 5:1 on the background
  bezel: "#0a090f", // overlay-scrim
  bezelEdge: "#3a3647",
  shadow: "rgba(14, 8, 36, 0.42)",
}

const FONT_FAMILY = "WonderMoneyStore"
GlobalFonts.registerFromPath(path.join(MOBILE_ROOT, "assets/fonts/Geist-Variable.ttf"), FONT_FAMILY)
const WORDMARK = path.join(MOBILE_ROOT, "assets/images/wondermoney-logo.png")

/** Frames in story order; `file` is the raw capture's name without `.png`. */
const FRAMES = [
  { id: "01", file: "01-home" },
  { id: "02", file: "02-bank-sync" },
  { id: "02b", file: "02b-investments" },
  { id: "03", file: "03-budgets" },
  { id: "04", file: "04-spending" },
  { id: "05", file: "05-goals" },
  { id: "06", file: "06-household" },
  { id: "07", file: "07-ai-client" },
  { id: "08", file: "08-privacy" },
  { id: "08b", file: "08b-welcome" },
]

/**
 * One entry per store image set. Sizes: App Store 6.9" iPhone accepts 1320×2868 (also 1290×2796,
 * 1260×2736) and 13" iPad 2064×2752 (or 2048×2732), up to 10 each. Google Play phone: 9:16, each
 * side 320–3840 px, 2 to 8 images, so goals (05) and privacy (08) are left out there.
 *
 * Fractions are of the output width (W) or height (H). `screen.radius` and `screen.bezel` are of
 * the drawn screen's width. `screen.crop` trims the raw capture (iPadOS 26 draws a window-resize
 * grabber in the bottom-right corner); `screen.statusBar` paints over that many raw pixels at the
 * top (the Android emulator's status icons are white on the light app bar) and `screen.camera`
 * draws a punch-hole there instead.
 */
const TARGETS = [
  {
    name: "app-store-iphone-6.9",
    source: "iphone-6.9",
    width: 1320,
    height: 2868,
    frames: FRAMES.map((frame) => frame.id),
    caption: { size: 112, minSize: 76, width: 0.86, top: 0.04 },
    device: { top: 0.235, bottom: 0.035, maxWidth: 0.82 },
    screen: { radius: 0.13, bezel: 0.032 },
  },
  {
    name: "app-store-ipad-13",
    source: "ipad-13",
    width: 2064,
    height: 2752,
    frames: FRAMES.map((frame) => frame.id),
    caption: { size: 140, minSize: 96, width: 0.8, top: 0.04 },
    device: { top: 0.23, bottom: 0.04, maxWidth: 0.86 },
    screen: { radius: 0.035, bezel: 0.03, crop: { bottom: 64 } },
  },
  {
    name: "google-play-phone",
    source: "android-phone",
    width: 1440,
    height: 2560,
    frames: FRAMES.map((frame) => frame.id).filter((id) => id !== "05" && id !== "08"),
    caption: { size: 116, minSize: 80, width: 0.9, top: 0.04 },
    device: { top: 0.25, bottom: 0.035, maxWidth: 0.82 },
    screen: { radius: 0.09, bezel: 0.035, statusBar: 100, camera: true },
  },
]

const FEATURE_GRAPHIC = { width: 1024, height: 500, source: "android-phone", frame: "01-home" }

const CAPTION_MAX_LINES = 4
const LINE_HEIGHT = 1.08
const TRACKING = -0.02 // em, as the landing display type

function parseCli() {
  const { values } = parseArgs({
    // pnpm passes a `--` separator through to the script.
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    options: {
      in: { type: "string" },
      out: { type: "string" },
      locale: { type: "string", multiple: true },
      target: { type: "string", multiple: true },
    },
  })
  if (!values.in || !values.out) {
    throw new Error("Usage: compose.mjs --in <raw captures dir> --out <output dir> [--locale …] [--target …]")
  }
  const out = path.resolve(values.out)
  const repoRoot = path.resolve(MOBILE_ROOT, "../..")
  if (out === repoRoot || out.startsWith(repoRoot + path.sep)) {
    throw new Error(`Refusing to write inside the repository (${out}): use a scratch directory.`)
  }
  return { input: path.resolve(values.in), out, locales: values.locale, targets: values.target }
}

async function loadCaptions() {
  const raw = JSON.parse(await readFile(path.join(HERE, "captions.json"), "utf8"))
  delete raw["//"]
  for (const [locale, captions] of Object.entries(raw)) {
    for (const frame of FRAMES) {
      if (!captions[frame.id]?.trim()) throw new Error(`captions.json: ${locale} has no caption for ${frame.id}`)
    }
  }
  return raw
}

/** Splits a caption into sentences; the first is drawn white, the rest lavender, each on its own line. */
function sentences(caption) {
  return caption.split(/(?<=\.)\s+/).map((text, index) => ({
    text,
    color: index === 0 ? COLORS.caption : COLORS.captionSecond,
  }))
}

function setFont(ctx, size, weight = 700) {
  ctx.font = `${weight} ${size}px ${FONT_FAMILY}`
  ctx.letterSpacing = `${(TRACKING * size).toFixed(2)}px`
}

function greedyLines(ctx, words, maxWidth) {
  const lines = []
  let line = ""
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line)
      line = word
    } else {
      line = candidate
    }
  }
  if (line) lines.push(line)
  return lines
}

/**
 * Word-wraps each sentence to `maxWidth`, balanced: the narrowest width that needs no more lines
 * than `maxWidth` does, so a caption never ends on one orphaned word. Returns the coloured lines.
 */
function wrap(ctx, parts, maxWidth) {
  const lines = []
  for (const part of parts) {
    const words = part.text.split(/\s+/)
    const count = greedyLines(ctx, words, maxWidth).length
    let low = Math.max(...words.map((word) => ctx.measureText(word).width))
    let high = maxWidth
    while (high - low > 1) {
      const mid = (low + high) / 2
      if (greedyLines(ctx, words, mid).length <= count) high = mid
      else low = mid
    }
    for (const text of greedyLines(ctx, words, high)) lines.push({ text, color: part.color })
  }
  const widest = Math.max(...lines.map((line) => ctx.measureText(line.text).width))
  return { lines, fits: widest <= maxWidth }
}

/** The largest caption size from `size` down to `minSize` that fits the lines and the box. */
function fitCaption(ctx, caption, { size, minSize, maxWidth, maxHeight, maxLines }) {
  const parts = sentences(caption)
  for (let current = size; current >= minSize; current -= 2) {
    setFont(ctx, current)
    const { lines, fits } = wrap(ctx, parts, maxWidth)
    if (fits && lines.length <= maxLines && lines.length * current * LINE_HEIGHT <= maxHeight) {
      return { size: current, lines }
    }
  }
  throw new Error(`Caption does not fit even at ${minSize}px: "${caption}"`)
}

function drawCaption(ctx, fitted, centerX, top) {
  setFont(ctx, fitted.size)
  ctx.textAlign = "center"
  ctx.textBaseline = "top"
  fitted.lines.forEach((line, index) => {
    ctx.fillStyle = line.color
    ctx.fillText(line.text, centerX, top + index * fitted.size * LINE_HEIGHT)
  })
}

/** Loads a raw capture, applying the target's crop and status-bar clean-up. */
async function prepareScreen(file, screen) {
  const image = await loadImage(await readFile(file))
  const crop = screen.crop ?? {}
  const width = image.width - (crop.left ?? 0) - (crop.right ?? 0)
  const height = image.height - (crop.top ?? 0) - (crop.bottom ?? 0)
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext("2d")
  ctx.drawImage(image, -(crop.left ?? 0), -(crop.top ?? 0))
  if (screen.statusBar) {
    const [r, g, b] = ctx.getImageData(Math.round(width / 2), 4, 1, 1).data
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`
    ctx.fillRect(0, 0, width, screen.statusBar)
  }
  return canvas
}

/**
 * Draws `screenImage` in a device frame whose screen is `screenWidth` wide with its top-left at
 * (x, y) of the outer frame. Returns the frame's outer box.
 */
function drawDevice(ctx, screenImage, { x, y, screenWidth, screen, shadowScale }) {
  const scale = screenWidth / screenImage.width
  const screenHeight = screenImage.height * scale
  const bezel = screen.bezel * screenWidth
  const edge = Math.max(3, bezel * 0.16)
  const screenRadius = screen.radius * screenWidth
  const outer = { x, y, width: screenWidth + bezel * 2, height: screenHeight + bezel * 2 }

  ctx.save()
  ctx.shadowColor = COLORS.shadow
  ctx.shadowBlur = 90 * shadowScale
  ctx.shadowOffsetY = 36 * shadowScale
  ctx.fillStyle = COLORS.bezelEdge
  ctx.beginPath()
  ctx.roundRect(outer.x, outer.y, outer.width, outer.height, screenRadius + bezel)
  ctx.fill()
  ctx.restore()

  ctx.fillStyle = COLORS.bezel
  ctx.beginPath()
  ctx.roundRect(outer.x + edge, outer.y + edge, outer.width - edge * 2, outer.height - edge * 2, screenRadius + bezel - edge)
  ctx.fill()

  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x + bezel, y + bezel, screenWidth, screenHeight, screenRadius)
  ctx.clip()
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(screenImage, x + bezel, y + bezel, screenWidth, screenHeight)
  ctx.restore()

  if (screen.camera) {
    ctx.fillStyle = COLORS.bezel
    ctx.beginPath()
    ctx.arc(x + bezel + screenWidth / 2, y + bezel + (screen.statusBar / 2) * scale, 17 * scale, 0, Math.PI * 2)
    ctx.fill()
  }
  return outer
}

/** Encodes the canvas as a PNG without an alpha channel. */
async function writeRgbPng(canvas, file) {
  await mkdir(path.dirname(file), { recursive: true })
  await sharp(await canvas.encode("png"))
    .flatten({ background: COLORS.background })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(file)
}

/** Where a target's caption goes: from `caption.top` down to a gap above the device. */
function captionBox(target) {
  const top = target.caption.top * target.height
  const height = target.device.top * target.height - top - 0.025 * target.height
  return { top, height, maxWidth: target.caption.width * target.width }
}

/**
 * The caption size for one target and language: the largest at which every frame's caption fits,
 * so the captions of a set side by side in the store are all the same size.
 */
function captionSize(target, captionsByFrame) {
  const ctx = createCanvas(16, 16).getContext("2d")
  const box = captionBox(target)
  return Math.min(
    ...captionsByFrame.map(
      (caption) =>
        fitCaption(ctx, caption, {
          size: target.caption.size,
          minSize: target.caption.minSize,
          maxWidth: box.maxWidth,
          maxHeight: box.height,
          maxLines: CAPTION_MAX_LINES,
        }).size,
    ),
  )
}

async function composeScreenshot(target, caption, size, rawFile, outFile) {
  const { width: W, height: H } = target
  const canvas = createCanvas(W, H)
  const ctx = canvas.getContext("2d")
  ctx.fillStyle = COLORS.background
  ctx.fillRect(0, 0, W, H)

  const deviceTop = target.device.top * H
  const box = captionBox(target)
  const fitted = fitCaption(ctx, caption, {
    size,
    minSize: size,
    maxWidth: box.maxWidth,
    maxHeight: box.height,
    maxLines: CAPTION_MAX_LINES,
  })
  const blockHeight = (fitted.lines.length - 1) * fitted.size * LINE_HEIGHT + fitted.size
  drawCaption(ctx, fitted, W / 2, box.top + (box.height - blockHeight) / 2)

  const screenImage = await prepareScreen(rawFile, target.screen)
  const aspect = screenImage.width / screenImage.height
  const deviceHeight = H * (1 - target.device.bottom) - deviceTop
  // outer height = screenH + 2·bezel·screenW, with screenW = screenH·aspect
  let screenWidth = (deviceHeight / (1 + 2 * target.screen.bezel * aspect)) * aspect
  screenWidth = Math.min(screenWidth, (target.device.maxWidth * W) / (1 + 2 * target.screen.bezel))
  const outerWidth = screenWidth * (1 + 2 * target.screen.bezel)
  drawDevice(ctx, screenImage, {
    x: (W - outerWidth) / 2,
    y: deviceTop,
    screenWidth,
    screen: target.screen,
    shadowScale: W / 1320,
  })

  await writeRgbPng(canvas, outFile)
  return { lines: fitted.lines.length, size: fitted.size }
}

/** The Play feature graphic: wordmark, the 01 caption and 08b under it, and the home screen. */
async function composeFeatureGraphic(captions, rawFile, outFile) {
  const { width: W, height: H } = FEATURE_GRAPHIC
  const canvas = createCanvas(W, H)
  const ctx = canvas.getContext("2d")
  ctx.fillStyle = COLORS.background
  ctx.fillRect(0, 0, W, H)

  const pad = 64
  const textWidth = 520

  // The wordmark in white: its alpha, filled.
  const logo = await loadImage(await readFile(WORDMARK))
  const logoWidth = 176
  const logoHeight = (logo.height / logo.width) * logoWidth
  const tinted = createCanvas(Math.round(logoWidth), Math.round(logoHeight))
  const tctx = tinted.getContext("2d")
  tctx.drawImage(logo, 0, 0, logoWidth, logoHeight)
  tctx.globalCompositeOperation = "source-in"
  tctx.fillStyle = COLORS.caption
  tctx.fillRect(0, 0, logoWidth, logoHeight)

  const headline = fitCaption(ctx, captions["01"], {
    size: 58,
    minSize: 40,
    maxWidth: textWidth,
    maxHeight: 200,
    maxLines: 3,
  })
  headline.lines.forEach((line) => (line.color = COLORS.caption))
  setFont(ctx, 26, 500)
  ctx.letterSpacing = "0px"
  const sub = wrap(ctx, sentences(captions["08b"]), textWidth).lines

  const headlineHeight = headline.lines.length * headline.size * LINE_HEIGHT
  const subLine = 26 * 1.35
  const blockHeight = logoHeight + 40 + headlineHeight + 22 + sub.length * subLine
  let y = (H - blockHeight) / 2
  ctx.drawImage(tinted, pad, y)
  y += logoHeight + 40
  setFont(ctx, headline.size)
  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  headline.lines.forEach((line, index) => {
    ctx.fillStyle = line.color
    ctx.fillText(line.text, pad, y + index * headline.size * LINE_HEIGHT)
  })
  y += headlineHeight + 22
  setFont(ctx, 26, 500)
  ctx.letterSpacing = "0px"
  ctx.fillStyle = COLORS.captionSecond
  sub.forEach((line, index) => ctx.fillText(line.text, pad, y + index * subLine))

  const screen = TARGETS.find((target) => target.source === FEATURE_GRAPHIC.source).screen
  const screenImage = await prepareScreen(rawFile, screen)
  const screenWidth = 300
  drawDevice(ctx, screenImage, {
    x: W - pad - screenWidth * (1 + 2 * screen.bezel),
    y: 56,
    screenWidth,
    screen,
    shadowScale: 0.45,
  })

  await writeRgbPng(canvas, outFile)
}

function contactSheet(sections) {
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
  const body = sections
    .map(
      (section) => `<section class="${section.title.includes("feature") ? "feature" : ""}"><h2>${esc(section.title)} <span>${esc(section.meta)}</span></h2>${section.rows
        .map(
          (row) => `<h3>${esc(row.locale)}</h3><div class="row">${row.items
            .map(
              (item) =>
                `<figure><a href="${esc(item.href)}"><img src="${esc(item.href)}" loading="lazy" alt="${esc(item.label)}"></a><figcaption>${esc(item.label)}</figcaption></figure>`,
            )
            .join("")}</div>`,
        )
        .join("")}</section>`,
    )
    .join("")
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Store screenshots</title><style>
:root{color-scheme:light dark;--bg:#faf9fe;--fg:#0a0a0a;--muted:#6b6b72;--line:#e5e4ea}
@media (prefers-color-scheme:dark){:root{--bg:#121117;--fg:#f5f5f5;--muted:#a09fa8;--line:#2c2a34}}
body{margin:0;padding:24px 16px 64px;background:var(--bg);color:var(--fg);font:14px/1.4 system-ui,sans-serif}
h1{font-size:24px;margin:0 0 8px}h2{font-size:18px;margin:40px 0 8px;border-top:1px solid var(--line);padding-top:16px}
h2 span,figcaption,p{color:var(--muted);font-weight:400;font-size:13px}h3{font-size:14px;margin:16px 0 8px}
.row{display:flex;gap:12px;overflow-x:auto;padding-bottom:8px}figure{margin:0;flex:none}
img{display:block;height:320px;width:auto;border-radius:6px;border:1px solid var(--line)}
.feature img{height:180px}
</style></head><body><h1>Store screenshots</h1><p>Composed by apps/mobile/store-screenshots/compose.mjs. Click an image for full size.</p>${body}</body></html>`
}

async function main() {
  const cli = parseCli()
  const captions = await loadCaptions()
  const locales = cli.locales ?? Object.keys(captions)
  const targets = cli.targets ? TARGETS.filter((target) => cli.targets.includes(target.name)) : TARGETS
  for (const locale of locales) if (!captions[locale]) throw new Error(`captions.json has no ${locale}`)

  const missing = []
  for (const target of targets)
    for (const locale of locales)
      for (const id of target.frames) {
        const file = path.join(cli.input, target.source, locale, `${FRAMES.find((f) => f.id === id).file}.png`)
        if (!existsSync(file)) missing.push(file)
      }
  if (missing.length) throw new Error(`Missing raw captures:\n${missing.join("\n")}`)

  const sections = []
  for (const target of targets) {
    const rows = []
    for (const locale of locales) {
      const items = []
      const size = captionSize(
        target,
        target.frames.map((id) => captions[locale][id]),
      )
      for (const id of target.frames) {
        const frame = FRAMES.find((f) => f.id === id)
        const rel = path.join(target.name, locale, `${id}.png`)
        const fit = await composeScreenshot(
          target,
          captions[locale][id],
          size,
          path.join(cli.input, target.source, locale, `${frame.file}.png`),
          path.join(cli.out, rel),
        )
        items.push({ href: rel, label: `${id} · ${fit.size}px, ${fit.lines} line${fit.lines > 1 ? "s" : ""}` })
      }
      rows.push({ locale, items })
      console.log(`${target.name} ${locale}: ${items.length} images, captions at ${size}px`)
    }
    sections.push({ title: target.name, meta: `${target.width}×${target.height}`, rows })
  }

  if (!cli.targets || cli.targets.includes("google-play-feature-graphic")) {
    const rows = []
    for (const locale of locales) {
      const raw = path.join(cli.input, FEATURE_GRAPHIC.source, locale, `${FEATURE_GRAPHIC.frame}.png`)
      const rel = path.join("google-play-feature-graphic", locale, "feature-graphic.png")
      await composeFeatureGraphic(captions[locale], raw, path.join(cli.out, rel))
      rows.push({ locale, items: [{ href: rel, label: "feature graphic" }] })
    }
    sections.push({
      title: "google-play-feature-graphic",
      meta: `${FEATURE_GRAPHIC.width}×${FEATURE_GRAPHIC.height}`,
      rows,
    })
    console.log(`google-play-feature-graphic: ${rows.length}`)
  }

  await writeFile(path.join(cli.out, "index.html"), contactSheet(sections))
  console.log(`Contact sheet: ${path.join(cli.out, "index.html")}`)
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
