import { mediaUrl } from '../api'
import { deceased, fullName, type Graph, initials, lifespan } from '../graph'
import { CARD_H, CARD_W } from '../layout'

const SIZE = 2048
const LAYERS = 6
const LEVELS = 6
const SCALE = devicePixelRatio >= 1.75 ? 2 : 1.5
const PAD = 4

const NAME_FONT = '700 18px "Cormorant Garamond", Georgia, serif'
const YEARS_FONT = '13px "Source Serif 4", Georgia, serif'
const INITIALS_FONT = '700 17px "Cormorant Garamond", Georgia, serif'
const NAME_LINE = 20
const YEARS_LINE = 17
const TEXT_X = 76
const TEXT_W = CARD_W - TEXT_X - 14

export interface AtlasSlot {
  layer: number
  u0: number
  v0: number
  u1: number
  v1: number
}

interface Measure {
  lines: string[]
  years: string
  h: number
}

export class CardAtlas {
  readonly texture: WebGLTexture
  private gl: WebGL2RenderingContext
  private slots = new Map<string, AtlasSlot>()
  private measures = new Map<string, Measure>()
  private photos = new Map<string, HTMLImageElement | 'loading' | 'failed'>()
  private layer = 0
  private filled = 1
  private frameNo = 1
  private layerUsed = new Float64Array(LAYERS)
  private x = 0
  private y = 0
  private rowH = 0
  private mipCanvases = Array.from({ length: LEVELS - 1 }, () => document.createElement('canvas'))
  private canvas = document.createElement('canvas')
  private ctx: CanvasRenderingContext2D
  graph: Graph | null = null
  onPhoto: (handle: string) => void = () => {}

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.texture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture)
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, LEVELS, gl.RGBA8, SIZE, SIZE, LAYERS)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAX_LEVEL, LEVELS - 1)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!
  }

  reset() {
    this.slots.clear()
    this.measures.clear()
    this.layer = this.x = this.y = this.rowH = 0
    this.filled = 1
    this.layerUsed.fill(0)
  }

  nextFrame() {
    this.frameNo++
  }

  forget(handle: string) {
    this.slots.delete(handle)
    this.measures.delete(handle)
  }

  height(handle: string) {
    return this.measure(handle).h
  }

  get(handle: string) {
    const slot = this.slots.get(handle)
    if (slot) this.layerUsed[slot.layer] = this.frameNo
    return slot
  }

  private nextLayer() {
    this.x = this.y = this.rowH = 0
    if (this.filled < LAYERS) {
      this.layer = this.filled++
      return true
    }
    let victim = -1
    for (let l = 0; l < LAYERS; l++) {
      if (l !== this.layer && this.layerUsed[l] < this.frameNo && (victim < 0 || this.layerUsed[l] < this.layerUsed[victim])) victim = l
    }
    if (victim < 0) return false
    for (const [h, s] of this.slots) if (s.layer === victim) this.slots.delete(h)
    this.layer = victim
    return true
  }

  /** Returns null when every layer is in use this frame: reset and draw again. */
  draw(handle: string): AtlasSlot | null {
    const m = this.measure(handle)
    const w = Math.ceil(CARD_W * SCALE)
    const h = Math.ceil(m.h * SCALE)
    if (this.x + w > SIZE) {
      this.x = 0
      this.y += this.rowH + PAD
      this.rowH = 0
    }
    if (this.y + h > SIZE && !this.nextLayer()) return null
    this.layerUsed[this.layer] = this.frameNo
    this.paint(handle, m, w, h)
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, this.x, this.y, this.layer, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.ctx.getImageData(0, 0, w, h))
    this.uploadMips(w, h)
    this.slots.delete(handle)
    const slot = { layer: this.layer, u0: this.x / SIZE, v0: this.y / SIZE, u1: (this.x + w) / SIZE, v1: (this.y + h) / SIZE }
    this.slots.set(handle, slot)
    this.x += w + PAD
    this.rowH = Math.max(this.rowH, h)
    return slot
  }

  private uploadMips(w: number, h: number) {
    const gl = this.gl
    let src: HTMLCanvasElement = this.canvas
    let sw = w
    let sh = h
    for (let level = 1; level < LEVELS; level++) {
      const lx = this.x >> level
      const ly = this.y >> level
      const lw = Math.max(1, ((this.x + w) >> level) - lx)
      const lh = Math.max(1, ((this.y + h) >> level) - ly)
      const c = this.mipCanvases[level - 1]
      if (c.width < lw || c.height < lh) {
        c.width = Math.max(c.width, lw)
        c.height = Math.max(c.height, lh)
      }
      const ctx = c.getContext('2d', { willReadFrequently: true })!
      ctx.clearRect(0, 0, c.width, c.height)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(src, 0, 0, sw, sh, 0, 0, lw, lh)
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, level, lx, ly, this.layer, lw, lh, 1, gl.RGBA, gl.UNSIGNED_BYTE, ctx.getImageData(0, 0, lw, lh))
      src = c
      sw = lw
      sh = lh
    }
  }

  private measure(handle: string): Measure {
    const known = this.measures.get(handle)
    if (known) return known
    const p = this.graph!.people.get(handle)!
    const ctx = this.ctx
    ctx.font = NAME_FONT
    const lines = wrap(ctx, fullName(p) || '—', TEXT_W)
    const years = lifespan(p)
    const block = lines.length * NAME_LINE + (years ? YEARS_LINE + 2 : 0)
    const m = { lines, years, h: Math.max(CARD_H, block + 22) }
    this.measures.set(handle, m)
    return m
  }

  private paint(handle: string, m: Measure, w: number, h: number) {
    const p = this.graph!.people.get(handle)!
    const c = this.canvas
    if (c.width < w || c.height < h) {
      c.width = Math.max(c.width, w)
      c.height = Math.max(c.height, h)
    }
    const ctx = this.ctx
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0)

    const py = (m.h - 54) / 2
    ctx.save()
    ctx.shadowColor = 'rgba(60, 40, 20, 0.25)'
    ctx.shadowBlur = 3 * SCALE
    ctx.shadowOffsetY = 1 * SCALE
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(10, py, 54, 54)
    ctx.restore()
    ctx.fillStyle = '#cdb992'
    ctx.fillRect(13, py + 3, 48, 48)
    const photo = p.photo ? this.photo(handle, p.photo) : null
    if (photo) {
      ctx.save()
      ctx.filter = 'sepia(0.25)'
      const s = Math.min(photo.naturalWidth, photo.naturalHeight)
      ctx.drawImage(photo, (photo.naturalWidth - s) / 2, (photo.naturalHeight - s) / 2, s, s, 13, py + 3, 48, 48)
      ctx.restore()
    } else {
      ctx.fillStyle = '#3b2a1a'
      ctx.font = INITIALS_FONT
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(initials(p), 37, py + 28)
    }
    if (deceased(p)) mourningBand(ctx, 10, py, 54)

    const block = m.lines.length * NAME_LINE + (m.years ? YEARS_LINE + 2 : 0)
    let ty = (m.h - block) / 2
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.fillStyle = '#2e2418'
    ctx.font = NAME_FONT
    for (const line of m.lines) {
      ctx.fillText(line, TEXT_X, ty + 1)
      ty += NAME_LINE
    }
    if (m.years) {
      ctx.fillStyle = '#65543f'
      ctx.font = YEARS_FONT
      ctx.fillText(m.years, TEXT_X, ty + 3)
    }
  }

  private photo(handle: string, media: string) {
    const known = this.photos.get(media)
    if (known instanceof HTMLImageElement) return known
    if (known) return null
    this.photos.set(media, 'loading')
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      this.photos.set(media, img)
      this.slots.delete(handle)
      this.onPhoto(handle)
    }
    img.onerror = () => this.photos.set(media, 'failed')
    img.src = mediaUrl(`/api/media/${media}/thumbnail/160?square=true`)
    return null
  }
}

function mourningBand(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const at = 15
  const width = 7
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, size, size)
  ctx.clip()
  ctx.translate(x + size, y)
  ctx.rotate(Math.PI / 4)
  ctx.shadowColor = 'rgba(0, 0, 0, 0.3)'
  ctx.shadowBlur = 2 * SCALE
  ctx.fillStyle = '#231c15'
  ctx.fillRect(-size, at - width / 2, size * 2, width)
  ctx.shadowColor = 'transparent'
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)'
  ctx.fillRect(-size, at - width / 2 + 1, size * 2, 0.6)
  ctx.restore()
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number) {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word
    if (ctx.measureText(next).width <= max) {
      line = next
      continue
    }
    if (line) lines.push(line)
    line = ''
    let rest = word
    while (ctx.measureText(rest).width > max) {
      let cut = rest.length - 1
      while (cut > 1 && ctx.measureText(rest.slice(0, cut)).width > max) cut--
      lines.push(rest.slice(0, cut))
      rest = rest.slice(cut)
    }
    line = rest
  }
  if (line) lines.push(line)
  return lines
}
