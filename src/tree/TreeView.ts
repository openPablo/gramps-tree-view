import { bloodline, deceased, type Family, fullName, type Graph, lifespan } from '../graph'
import { CARD_W, type Point } from '../layout'
import { CardAtlas } from './atlas'
import { CARD_FS, CARD_VS, LINE_FS, LINE_VS } from './shaders'

const STIFFNESS = 170
const DAMPING = 2 * Math.sqrt(STIFFNESS) * 0.8
const MIN_ZOOM = 0.12
const MAX_ZOOM = 2
const CARD_FLOATS = 13
const LINE_FLOATS = 6
const TEXT_ZOOM = 0.3
const DRAWS_PER_FRAME = 12
const FLIGHT_MS = 1100
const MINIMAP_W = 220
const MINIMAP_MAX_H = 150
const MINIMAP_MIN_H = 64
const COMPACT_MAP_H = 150
const COMPACT_VIEW_SHARE = 0.3
const HINT_GLYPH = { up: '↑', down: '↓', left: '←', right: '→' } as const

export type Direction = keyof typeof HINT_GLYPH

const PORTAL_DIST = 1500
const DIM = 0.3
const FAINT = 0.22
const PORTAL_ZOOM = 0.55

interface Portal {
  key: string
  x: number
  y: number
  text: string
  target: string
  align: 'left' | 'center' | 'right'
  above?: boolean
  op: number
}

interface Spring {
  v: number
  vel: number
  to: number
}

const spring = (v: number): Spring => ({ v, vel: 0, to: v })

function step(s: Spring, dt: number) {
  const a = STIFFNESS * (s.to - s.v) - DAMPING * s.vel
  s.vel += a * dt
  s.v += s.vel * dt
  if (Math.abs(s.to - s.v) < 0.05 && Math.abs(s.vel) < 0.05) {
    s.v = s.to
    s.vel = 0
    return false
  }
  return true
}

function fade(current: number, target: number, dt: number) {
  const next = current + (target - current) * Math.min(1, dt * 9)
  return Math.abs(target - next) < 0.01 ? target : next
}

function tiltFor(handle: string) {
  let h = 0
  for (let i = 0; i < handle.length; i++) h = (h * 31 + handle.charCodeAt(i)) | 0
  return (((h >>> 0) % 1000) / 1000 - 0.5) * 0.024
}

interface Node {
  handle: string
  x: Spring
  y: Spring
  scale: Spring
  op: number
  opTo: number
  vis: number
  visTo: number
  h: number
  tilt: number
  button: HTMLButtonElement
}

export interface TreeViewOptions {
  onSelect: (handle: string) => void
  onHover?: (handle: string) => void
  onTab?: (tab: CardTab) => void
}

export interface CardTab {
  handle: string
  side: 'below' | 'above'
  text: string
  title: string
  pressed?: boolean
  kind?: string
}

export class TreeView {
  private root: HTMLElement
  private canvas: HTMLCanvasElement
  private a11y: HTMLDivElement
  private gl: WebGL2RenderingContext
  private atlas: CardAtlas
  private cardProg: WebGLProgram
  private lineProg: WebGLProgram
  private cardVao: WebGLVertexArrayObject
  private lineVao: WebGLVertexArrayObject
  private cardBuf: WebGLBuffer
  private lineBuf: WebGLBuffer
  private cardData = new Float32Array(CARD_FLOATS * 256)
  private lineData = new Float32Array(LINE_FLOATS * 1024)
  private nodes = new Map<string, Node>()
  private fams: Family[] = []
  private graph: Graph | null = null
  private focus: string | null = null
  private hover: string | null = null
  private camX = spring(0)
  private camY = spring(0)
  private zoom = 1
  private originX = 0
  private originY = 0
  private bounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  private minimap: HTMLCanvasElement
  private mapH = MINIMAP_MAX_H
  private hints = new Map<Direction, { handle: string; el: HTMLSpanElement }>()
  private hintLayer: HTMLDivElement
  private portalLayer: HTMLDivElement
  private tabLayer: HTMLDivElement
  private tabs: CardTab[] = []
  private tabEls = new Map<string, HTMLButtonElement>()
  private portals: Portal[] = []
  private portalEls = new Map<string, HTMLButtonElement>()
  private lens: { blood: Set<string>; line: Set<string>; kin: Set<string> } | null = null
  private lensOn = true
  private mapDrag = false
  private mapKey = ''
  private compactQuery = matchMedia('(max-width: 860px), (pointer: coarse)')
  private mapGesture: { x: number; y: number; camX: number; camY: number; k: number; moved: boolean } | null = null
  private flight: { t0: number; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; zMid: number } | null = null
  private frame = 0
  private last = 0
  private reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  private pointers = new Map<number, { x: number; y: number }>()
  private pinch: { dist: number; zoom: number } | null = null
  private dragged = false
  private opts: TreeViewOptions
  private w = 0
  private h = 0
  private famBox = new Map<string, [number, number, number, number]>()
  private laneOf = new Map<string, number>()
  private famsDirty = true
  private mapDirty = true
  private mapCache = document.createElement('canvas')
  private resize = new ResizeObserver(entries => {
    const r = entries[entries.length - 1].contentRect
    this.w = r.width
    this.h = r.height
    this.mapDirty = true
    this.kick()
  })

  constructor(root: HTMLElement, opts: TreeViewOptions) {
    this.root = root
    this.opts = opts
    root.classList.add('tree')
    this.canvas = document.createElement('canvas')
    this.canvas.className = 'tree-canvas'
    this.canvas.setAttribute('aria-hidden', 'true')
    this.a11y = document.createElement('div')
    this.a11y.className = 'visually-hidden'
    this.a11y.setAttribute('role', 'group')
    this.a11y.setAttribute('aria-label', 'Family tree')
    this.minimap = document.createElement('canvas')
    this.minimap.className = 'tree-minimap'
    this.minimap.setAttribute('aria-hidden', 'true')
    this.hintLayer = document.createElement('div')
    this.hintLayer.className = 'tree-hints'
    this.hintLayer.setAttribute('aria-hidden', 'true')
    this.portalLayer = document.createElement('div')
    this.portalLayer.className = 'tree-portals'
    this.portalLayer.setAttribute('aria-hidden', 'true')
    this.tabLayer = document.createElement('div')
    this.tabLayer.className = 'tree-tabs'
    root.append(this.canvas, this.portalLayer, this.tabLayer, this.hintLayer, this.a11y, this.minimap)
    const mapTo = (e: PointerEvent) => {
      const r = this.minimap.getBoundingClientRect()
      const m = this.mapTransform()
      const wx = (((e.clientX - r.left) * MINIMAP_W) / r.width - m.ox) / m.k
      const wy = (((e.clientY - r.top) * this.mapH) / r.height - m.oy) / m.k
      this.camX.to = -wx * this.zoom
      this.camY.to = -wy * this.zoom
      if (this.mapDrag) {
        this.camX.v = this.camX.to
        this.camY.v = this.camY.to
      }
      this.kick()
    }
    this.minimap.addEventListener('pointerdown', e => {
      e.stopPropagation()
      this.minimap.setPointerCapture(e.pointerId)
      if (this.compact()) {
        const r = this.minimap.getBoundingClientRect()
        this.mapGesture = { x: e.clientX, y: e.clientY, camX: this.camX.v, camY: this.camY.v, k: (this.mapTransform().k * r.width) / MINIMAP_W, moved: false }
        return
      }
      mapTo(e)
      this.mapDrag = true
    })
    this.minimap.addEventListener('pointermove', e => {
      e.stopPropagation()
      const g = this.mapGesture
      if (g) {
        const dx = e.clientX - g.x
        const dy = e.clientY - g.y
        if (!g.moved && Math.hypot(dx, dy) < 5) return
        g.moved = true
        this.flight = null
        this.camX.v = this.camX.to = g.camX - (dx / g.k) * this.zoom
        this.camY.v = this.camY.to = g.camY - (dy / g.k) * this.zoom
        this.kick()
      } else if (this.mapDrag) mapTo(e)
    })
    const endDrag = (e: PointerEvent) => {
      e.stopPropagation()
      if (this.mapGesture && !this.mapGesture.moved && e.type === 'pointerup') mapTo(e)
      this.mapGesture = null
      this.mapDrag = false
    }
    this.minimap.addEventListener('pointerup', endDrag)
    this.minimap.addEventListener('pointercancel', endDrag)
    this.minimap.addEventListener('click', e => e.stopPropagation())
    this.minimap.addEventListener('dblclick', e => e.stopPropagation())
    this.minimap.addEventListener('wheel', e => e.stopPropagation(), { passive: true })
    this.compactQuery.addEventListener('change', this.onCompactChange)

    const gl = this.canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: true, alpha: true })
    if (!gl) throw new Error('This browser does not support WebGL 2.')
    this.gl = gl
    this.atlas = new CardAtlas(gl)
    this.atlas.onPhoto = () => this.kick()
    this.cardProg = program(gl, CARD_VS, CARD_FS)
    this.lineProg = program(gl, LINE_VS, LINE_FS)

    const quad = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, quad)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)

    this.cardBuf = gl.createBuffer()!
    this.cardVao = gl.createVertexArray()!
    gl.bindVertexArray(this.cardVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, quad)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cardBuf)
    instanced(gl, 1, 4, CARD_FLOATS, 0)
    instanced(gl, 2, 4, CARD_FLOATS, 4)
    instanced(gl, 3, 4, CARD_FLOATS, 8)
    instanced(gl, 4, 1, CARD_FLOATS, 12)

    this.lineBuf = gl.createBuffer()!
    this.lineVao = gl.createVertexArray()!
    gl.bindVertexArray(this.lineVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, quad)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf)
    instanced(gl, 1, 4, LINE_FLOATS, 0)
    instanced(gl, 2, 2, LINE_FLOATS, 4)
    gl.bindVertexArray(null)

    root.addEventListener('pointerdown', this.onDown)
    root.addEventListener('pointermove', this.onMove)
    root.addEventListener('pointerup', this.onUp)
    root.addEventListener('pointercancel', this.onUp)
    root.addEventListener('pointerleave', this.onLeave)
    root.addEventListener('click', this.onClick)
    root.addEventListener('wheel', this.onWheel, { passive: false })
    root.addEventListener('dblclick', () => this.recenter())
    this.w = root.clientWidth
    this.h = root.clientHeight
    this.resize.observe(root)

    const fonts = ['700 18px "Cormorant Garamond"', '13px "Source Serif 4"'].map(f => document.fonts.load(f))
    void Promise.all(fonts).then(() => this.redrawCards())
  }

  destroy() {
    cancelAnimationFrame(this.frame)
    this.resize.disconnect()
    this.canvas.remove()
    this.a11y.remove()
    this.minimap.remove()
    this.compactQuery.removeEventListener('change', this.onCompactChange)
    this.hintLayer.remove()
    this.portalLayer.remove()
    this.tabLayer.remove()
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  setGraph(g: Graph, spots: Map<string, Point>) {
    this.graph = g
    this.atlas.graph = g
    let dx = 0
    let dy = 0
    const anchor = this.focus ? this.nodes.get(this.focus) : undefined
    const next = this.focus ? spots.get(this.focus) : undefined
    if (anchor && next) {
      dx = anchor.x.to - next.x
      dy = anchor.y.to - next.y
    }
    for (const n of [...this.nodes.values()]) {
      if (!spots.has(n.handle)) this.dropNode(n)
    }
    this.bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
    for (const [h, spot] of spots) {
      const x = spot.x + dx
      const y = spot.y + dy
      let n = this.nodes.get(h)
      if (!n) {
        n = this.createNode(h, x, y)
        n.scale = spring(0.92)
      }
      n.x.to = x
      n.y.to = y
      n.scale.to = 1
      n.opTo = 1
      this.bounds.minX = Math.min(this.bounds.minX, x - CARD_W / 2)
      this.bounds.maxX = Math.max(this.bounds.maxX, x + CARD_W / 2)
      this.bounds.minY = Math.min(this.bounds.minY, y - 60)
      this.bounds.maxY = Math.max(this.bounds.maxY, y + 60)
    }
    this.sizeMinimap()
    this.redrawCards()
    this.collectFamilies()
    this.famsDirty = true
    this.mapDirty = true
    if (this.focus) this.setFocus(this.focus, true)
  }

  setFocus(handle: string, force = false) {
    if (!this.graph || (!force && handle === this.focus)) return
    const first = this.focus === null
    this.focus = handle
    for (const n of this.nodes.values()) n.button.setAttribute('aria-current', n.handle === handle ? 'true' : 'false')
    this.applyLens()
    const n = this.nodes.get(handle)
    if (n) {
      this.originX = n.x.to
      this.originY = n.y.to
    }
    if (first) {
      this.zoom = this.fitZoom()
      this.flight = null
      this.camX.v = this.camX.to = -this.originX * this.zoom
      this.camY.v = this.camY.to = -this.originY * this.zoom
    } else {
      this.aimCamera()
    }
    this.kick()
  }

  recenter() {
    this.zoom = this.fitZoom()
    this.aimCamera()
    this.kick()
  }

  setHints(next: Partial<Record<Direction, string>>) {
    for (const dir of Object.keys(HINT_GLYPH) as Direction[]) {
      const handle = next[dir]
      const cur = this.hints.get(dir)
      if (!handle) {
        cur?.el.remove()
        this.hints.delete(dir)
      } else if (cur) {
        cur.handle = handle
      } else {
        const el = document.createElement('span')
        el.className = `tree-hint tree-hint-${dir}`
        el.textContent = HINT_GLYPH[dir]
        this.hintLayer.append(el)
        this.hints.set(dir, { handle, el })
      }
    }
    this.kick()
  }

  setTabs(tabs: CardTab[]) {
    this.tabs = tabs
    this.kick()
  }

  setLens(on: boolean) {
    this.lensOn = on
    this.applyLens()
    this.kick()
  }

  private applyLens() {
    this.lens = this.lensOn && this.graph && this.focus ? bloodline(this.graph, this.focus) : null
    for (const n of this.nodes.values()) n.visTo = this.lens && !this.lens.line.has(n.handle) ? DIM : 1
    this.mapDirty = true
  }

  zoomBy(factor: number) {
    const r = this.root.getBoundingClientRect()
    this.setZoom(this.zoom * factor, r.left + r.width / 2, r.top + r.height * 0.46)
  }

  focusCard(handle: string) {
    this.nodes.get(handle)?.button.focus({ preventScroll: true })
  }

  private fitZoom() {
    const w = this.w
    return Math.min(1, Math.max(w < 600 ? 0.6 : 0.45, w / 1000))
  }

  private aimCamera() {
    const cx = -this.camX.v / this.zoom
    const cy = -this.camY.v / this.zoom
    const dist = Math.hypot(this.originX - cx, this.originY - cy)
    const w = this.w
    const z1 = this.flight ? this.flight.z1 : this.zoom
    if (!this.reduced.matches && (this.flight || dist * this.zoom > w * 1.2)) {
      const zMid = Math.max(MIN_ZOOM, Math.min(this.zoom, z1, (w * 0.7) / Math.max(dist, 1)))
      this.flight = { t0: performance.now(), x0: cx, y0: cy, z0: this.zoom, x1: this.originX, y1: this.originY, z1, zMid }
      return
    }
    this.flight = null
    this.camX.to = -this.originX * this.zoom
    this.camY.to = -this.originY * this.zoom
  }

  private fly(now: number) {
    const f = this.flight!
    const t = Math.min(1, (now - f.t0) / FLIGHT_MS)
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
    const base = Math.log(f.z0) + (Math.log(f.z1) - Math.log(f.z0)) * e
    const dip = Math.min(0, Math.log(f.zMid) - (Math.log(f.z0) + Math.log(f.z1)) / 2)
    this.zoom = Math.exp(base + dip * Math.sin(Math.PI * e))
    const x = f.x0 + (f.x1 - f.x0) * e
    const y = f.y0 + (f.y1 - f.y0) * e
    this.camX.v = this.camX.to = -x * this.zoom
    this.camY.v = this.camY.to = -y * this.zoom
    this.camX.vel = this.camY.vel = 0
    if (t >= 1) this.flight = null
    return t < 1
  }

  private redrawCards() {
    this.atlas.reset()
    for (const n of this.nodes.values()) n.h = this.atlas.height(n.handle)
    this.kick()
  }

  private createNode(h: string, x: number, y: number): Node {
    const p = this.graph!.people.get(h)!
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = [fullName(p), lifespan(p), deceased(p) && !p.death?.date ? 'deceased' : ''].filter(Boolean).join(', ')
    button.addEventListener('click', () => this.opts.onSelect(h))
    button.addEventListener('focus', () => {
      this.setHover(h)
      this.opts.onHover?.(h)
    })
    button.addEventListener('blur', () => this.setHover(null))
    this.a11y.append(button)
    const n: Node = {
      handle: h,
      x: spring(x),
      y: spring(y),
      scale: spring(1),
      op: 0,
      opTo: 1,
      vis: this.lens && !this.lens.line.has(h) ? DIM : 1,
      visTo: this.lens && !this.lens.line.has(h) ? DIM : 1,
      h: this.atlas.height(h),
      tilt: tiltFor(h),
      button,
    }
    this.nodes.set(h, n)
    return n
  }

  private dropNode(n: Node) {
    this.famsDirty = true
    n.button.remove()
    this.atlas.forget(n.handle)
    this.nodes.delete(n.handle)
  }

  private collectFamilies() {
    const g = this.graph!
    const seen = new Set<string>()
    this.fams = []
    for (const n of this.nodes.values()) {
      const p = g.people.get(n.handle)
      if (!p) continue
      for (const fh of [...p.families, ...p.parentFamilies]) {
        if (seen.has(fh)) continue
        seen.add(fh)
        const f = g.families.get(fh)
        if (f) this.fams.push(f)
      }
    }
    this.famBox.clear()
    for (const f of this.fams) {
      let box: [number, number, number, number] | undefined
      for (const h of [f.father, f.mother, ...f.children.map(c => c.ref)]) {
        const n = h ? this.nodes.get(h) : undefined
        if (!n) continue
        const x = n.x.to
        const y = n.y.to
        if (!box) box = [x, x, y, y]
        else {
          box[0] = Math.min(box[0], x)
          box[1] = Math.max(box[1], x)
          box[2] = Math.min(box[2], y)
          box[3] = Math.max(box[3], y)
        }
      }
      if (box) this.famBox.set(f.handle, box)
    }
    this.buildLines(true)
  }

  private kick() {
    if (this.frame) return
    this.last = performance.now()
    this.frame = requestAnimationFrame(this.tick)
  }

  private tick = (now: number) => {
    this.frame = 0
    const dt = Math.min(1 / 30, (now - this.last) / 1000)
    this.last = now
    const snap = this.reduced.matches
    let moving = false
    let nodesMoving = false
    for (const n of [...this.nodes.values()]) {
      if (snap) {
        n.x.v = n.x.to
        n.y.v = n.y.to
        n.scale.v = n.scale.to
        n.op = n.opTo
        n.vis = n.visTo
      } else {
        moving = step(n.x, dt) || moving
        moving = step(n.y, dt) || moving
        moving = step(n.scale, dt) || moving
        const op = fade(n.op, n.opTo, dt)
        if (op !== n.op) moving = true
        n.op = op
        const vis = fade(n.vis, n.visTo, dt * 0.6)
        if (vis !== n.vis) moving = true
        n.vis = vis
      }
      if (n.opTo === 0 && n.op === 0) this.dropNode(n)
    }
    if (moving) {
      nodesMoving = true
      this.mapDirty = true
    }
    if (this.flight) {
      moving = this.fly(now) || moving
    } else if (snap) {
      this.camX.v = this.camX.to
      this.camY.v = this.camY.to
    } else {
      moving = step(this.camX, dt) || moving
      moving = step(this.camY, dt) || moving
    }
    if (this.render()) moving = true
    if (moving) this.kick()
    else if (this.famsDirty && !nodesMoving) {
      this.famsDirty = false
      this.collectFamilies()
    }
  }

  private offset() {
    return { x: this.w / 2 + this.camX.v, y: this.h * 0.46 + this.camY.v }
  }

  private rank(n: Node) {
    if (n.handle === this.focus) return 3
    if (n.handle === this.hover) return 2
    return n.opTo === 1 ? n.vis : 0
  }

  /** Returns true when another frame is needed (atlas was full). */
  private render() {
    const gl = this.gl
    const dpr = Math.min(devicePixelRatio || 1, 3)
    const w = this.w
    const h = this.h
    const pw = Math.round(w * dpr)
    const ph = Math.round(h * dpr)
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw
      this.canvas.height = ph
    }
    const off = this.offset()
    const visible = (n: Node) => {
      const sx = off.x + n.x.v * this.zoom
      const sy = off.y + n.y.v * this.zoom
      const rx = (CARD_W / 2 + 40) * this.zoom
      const ry = (n.h / 2 + 40) * this.zoom
      return sx + rx > 0 && sx - rx < w && sy + ry > 0 && sy - ry < h
    }

    this.atlas.nextFrame()
    const order = [...this.nodes.values()].filter(n => n.op > 0.001 && visible(n))
    order.sort((a, b) => this.rank(a) - this.rank(b))
    if (this.cardData.length < order.length * CARD_FLOATS) this.cardData = new Float32Array(order.length * CARD_FLOATS * 2)
    const cards = this.cardData
    let count = 0
    let again = false
    let budget = DRAWS_PER_FRAME
    for (const n of order) {
      let slot = this.zoom < TEXT_ZOOM ? undefined : this.atlas.get(n.handle)
      if (!slot && this.zoom >= TEXT_ZOOM) {
        if (budget > 0) {
          budget--
          slot = this.atlas.draw(n.handle) ?? undefined
          if (!slot && !again) this.atlas.reset()
        }
        if (!slot) again = true
      }
      slot ??= { layer: -1, u0: 0, v0: 0, u1: 0, v1: 0 }
      const o = count * CARD_FLOATS
      const isFocus = n.handle === this.focus
      cards[o] = n.x.v
      cards[o + 1] = n.y.v
      cards[o + 2] = CARD_W
      cards[o + 3] = n.h
      cards[o + 4] = n.scale.v
      cards[o + 5] = n.op * n.vis
      cards[o + 6] = isFocus ? 0 : n.tilt
      cards[o + 7] = isFocus ? 1 : n.handle === this.hover ? 2 : 0
      cards[o + 8] = slot.u0
      cards[o + 9] = slot.v0
      cards[o + 10] = slot.u1
      cards[o + 11] = slot.v1
      cards[o + 12] = slot.layer
      count++
    }

    const lines = this.buildLines()

    gl.viewport(0, 0, pw, ph)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

    gl.useProgram(this.lineProg)
    gl.uniform2f(gl.getUniformLocation(this.lineProg, 'uView'), w, h)
    gl.uniform3f(gl.getUniformLocation(this.lineProg, 'uCam'), off.x, off.y, this.zoom)
    gl.uniform1f(gl.getUniformLocation(this.lineProg, 'uDpr'), dpr)
    gl.uniform1f(gl.getUniformLocation(this.lineProg, 'uZoom'), this.zoom)
    gl.bindVertexArray(this.lineVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf)
    gl.bufferData(gl.ARRAY_BUFFER, this.lineData.subarray(0, lines * LINE_FLOATS), gl.DYNAMIC_DRAW)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lines)

    gl.useProgram(this.cardProg)
    gl.uniform2f(gl.getUniformLocation(this.cardProg, 'uView'), w, h)
    gl.uniform3f(gl.getUniformLocation(this.cardProg, 'uCam'), off.x, off.y, this.zoom)
    gl.uniform1i(gl.getUniformLocation(this.cardProg, 'uAtlas'), 0)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.atlas.texture)
    gl.bindVertexArray(this.cardVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cardBuf)
    gl.bufferData(gl.ARRAY_BUFFER, cards.subarray(0, count * CARD_FLOATS), gl.DYNAMIC_DRAW)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count)
    gl.bindVertexArray(null)
    this.drawMinimap()
    this.placeHints(off, w, h)
    this.placePortals(off, w, h)
    this.placeTabs(off, w, h)
    return again
  }

  private placeHints(off: { x: number; y: number }, w: number, h: number) {
    for (const [dir, { handle, el }] of this.hints) {
      const n = this.nodes.get(handle)
      if (!n || this.zoom < TEXT_ZOOM) {
        el.hidden = true
        continue
      }
      const hw = (CARD_W / 2) * n.scale.v * this.zoom
      const hh = (n.h / 2) * n.scale.v * this.zoom
      let x = off.x + n.x.v * this.zoom
      let y = off.y + n.y.v * this.zoom
      if (dir === 'up') y -= hh
      else if (dir === 'down') y += hh
      else if (dir === 'left') x -= hw
      else x += hw
      el.hidden = x < -20 || y < -20 || x > w + 20 || y > h + 20
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`
      el.style.opacity = String(n.op)
    }
  }

  private placePortals(off: { x: number; y: number }, w: number, h: number) {
    const used = new Set<string>()
    if (this.zoom >= PORTAL_ZOOM) {
      const k = Math.min(1, Math.max(0.6, this.zoom * 1.15))
      for (const p of this.portals) {
        const x = off.x + p.x * this.zoom
        const y = off.y + p.y * this.zoom
        if (x < -400 || x > w + 400 || y < -40 || y > h + 40) continue
        used.add(p.key)
        let el = this.portalEls.get(p.key)
        if (!el) {
          el = document.createElement('button')
          el.type = 'button'
          el.tabIndex = -1
          el.className = 'tree-portal'
          el.addEventListener('pointerdown', e => e.stopPropagation())
          this.portalLayer.append(el)
          this.portalEls.set(p.key, el)
        }
        if (el.textContent !== p.text) el.textContent = p.text
        const target = p.target
        el.onclick = e => {
          e.stopPropagation()
          this.opts.onSelect(target)
        }
        const shift = p.align === 'center' ? '-50%' : p.align === 'right' ? '-100%' : '0'
        el.classList.toggle('above', !!p.above)
        if (p.above) el.style.maxWidth = `${((CARD_W + 20) * this.zoom) / k}px`
        el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(${shift}, ${p.above ? '-100%' : '-50%'}) scale(${k.toFixed(3)})`
        el.style.transformOrigin = `${p.align === 'center' ? 'center' : p.align} ${p.above ? 'bottom' : 'center'}`
        el.style.opacity = String(Math.max(p.op, 0.45))
      }
    }
    for (const [key, el] of this.portalEls) {
      if (!used.has(key)) {
        el.remove()
        this.portalEls.delete(key)
      }
    }
  }

  private placeTabs(off: { x: number; y: number }, w: number, h: number) {
    const used = new Set<string>()
    const k = Math.min(1, Math.max(0.55, this.zoom * 1.15))
    if (this.zoom >= TEXT_ZOOM) {
      for (const t of this.tabs) {
        const n = this.nodes.get(t.handle)
        if (!n) continue
        const x = off.x + n.x.v * this.zoom
        const edge = (n.h / 2) * n.scale.v * this.zoom
        const y = off.y + n.y.v * this.zoom + (t.side === 'below' ? edge : -edge)
        if (x < -100 || x > w + 100 || y < -60 || y > h + 60) continue
        const key = `${t.side}:${t.handle}`
        used.add(key)
        let el = this.tabEls.get(key)
        if (!el) {
          el = document.createElement('button')
          el.type = 'button'
          el.tabIndex = -1
          el.className = `tree-tab tree-tab-${t.side}${t.kind ? ` tree-tab-${t.kind}` : ''}`
          el.addEventListener('pointerdown', e => e.stopPropagation())
          el.addEventListener('dblclick', e => e.stopPropagation())
          this.tabLayer.append(el)
          this.tabEls.set(key, el)
        }
        if (el.textContent !== t.text) el.textContent = t.text
        el.title = t.title
        el.setAttribute('aria-label', t.title)
        el.classList.toggle('pressed', !!t.pressed)
        el.onclick = e => {
          e.stopPropagation()
          this.opts.onTab?.(t)
        }
        el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, ${t.side === 'below' ? '0' : '-100%'}) scale(${k.toFixed(3)})`
        el.style.opacity = String(Math.max(n.op, 0.5))
      }
    }
    for (const [key, el] of this.tabEls) {
      if (!used.has(key)) {
        el.remove()
        this.tabEls.delete(key)
      }
    }
  }

  private compact() {
    return this.compactQuery.matches
  }

  private sizeMinimap() {
    const b = this.bounds
    const bw = Math.max(1, b.maxX - b.minX)
    const bh = Math.max(1, b.maxY - b.minY)
    const fit = Math.round(Math.min(MINIMAP_MAX_H, Math.max(MINIMAP_MIN_H, ((MINIMAP_W - 16) * bh) / bw + 16)))
    this.mapH = this.compact() ? COMPACT_MAP_H : fit
    this.minimap.style.aspectRatio = `${MINIMAP_W} / ${this.mapH}`
    this.mapDirty = true
  }

  private onCompactChange = () => {
    this.sizeMinimap()
    this.kick()
  }

  private mapTransform() {
    const b = this.bounds
    const bw = Math.max(1, b.maxX - b.minX)
    const bh = Math.max(1, b.maxY - b.minY)
    const k = Math.min((MINIMAP_W - 16) / bw, (this.mapH - 16) / bh)
    const local = (MINIMAP_W * COMPACT_VIEW_SHARE * this.zoom) / Math.max(1, this.w)
    if (!this.compact() || local <= k) return { k, ox: (MINIMAP_W - bw * k) / 2 - b.minX * k, oy: (this.mapH - bh * k) / 2 - b.minY * k }
    const cx = -this.camX.v / this.zoom
    const cy = -this.camY.v / this.zoom
    return { k: local, ox: MINIMAP_W / 2 - cx * local, oy: this.mapH / 2 - cy * local }
  }

  private drawMinimap() {
    const c = this.minimap
    const dpr = Math.min(devicePixelRatio || 1, 3)
    if (c.width !== MINIMAP_W * dpr || c.height !== this.mapH * dpr) {
      c.width = MINIMAP_W * dpr
      c.height = this.mapH * dpr
    }
    const m = this.mapTransform()
    const cache = this.mapCache
    const key = `${m.k.toFixed(5)},${m.ox.toFixed(1)},${m.oy.toFixed(1)}`
    if (this.mapDirty || key !== this.mapKey || cache.width !== c.width || cache.height !== c.height) {
      this.mapDirty = false
      this.mapKey = key
      cache.width = c.width
      cache.height = c.height
      const cc = cache.getContext('2d')!
      cc.setTransform(dpr, 0, 0, dpr, 0, 0)
      const cw = Math.max(1.5, CARD_W * m.k)
      const ch = Math.max(1.5, 70 * m.k)
      const lit: Node[] = []
      cc.fillStyle = this.lens ? '#cdbd98' : '#a8916c'
      for (const n of this.nodes.values()) {
        if (n.opTo !== 1) continue
        if (this.lens?.line.has(n.handle)) lit.push(n)
        else cc.fillRect(m.ox + n.x.v * m.k - cw / 2, m.oy + n.y.v * m.k - ch / 2, cw, ch)
      }
      cc.fillStyle = '#6f8f6a'
      for (const n of lit) cc.fillRect(m.ox + n.x.v * m.k - cw / 2, m.oy + n.y.v * m.k - ch / 2, cw, ch)
    }
    const ctx = c.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.drawImage(cache, 0, 0)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const focus = this.focus ? this.nodes.get(this.focus) : undefined
    const off = this.offset()
    const w = this.w
    const h = this.h
    const vx = m.ox + (-off.x / this.zoom) * m.k
    const vy = m.oy + (-off.y / this.zoom) * m.k
    ctx.strokeStyle = '#2f5d50'
    ctx.lineWidth = 1.5
    ctx.fillStyle = 'rgba(47, 93, 80, 0.08)'
    ctx.fillRect(vx, vy, (w / this.zoom) * m.k, (h / this.zoom) * m.k)
    ctx.strokeRect(vx, vy, (w / this.zoom) * m.k, (h / this.zoom) * m.k)
    if (focus) {
      ctx.fillStyle = '#2f5d50'
      ctx.beginPath()
      ctx.arc(m.ox + focus.x.v * m.k, m.oy + focus.y.v * m.k, 4, 0, Math.PI * 2)
      ctx.fill()
    }
    const b = this.bounds
    const bw = Math.max(1, b.maxX - b.minX)
    if (this.compact() && (this.w / this.zoom) * 1.2 < bw) {
      const x0 = 8
      const sw = MINIMAP_W - 16
      const y = this.mapH - 9
      ctx.fillStyle = 'rgba(111, 88, 60, 0.22)'
      ctx.fillRect(x0, y, sw, 4)
      const a = Math.max(0, Math.min(1, (-off.x / this.zoom - b.minX) / bw))
      const z = Math.max(0, Math.min(1, ((w - off.x) / this.zoom - b.minX) / bw))
      ctx.fillStyle = '#2f5d50'
      ctx.fillRect(x0 + a * sw, y - 1, Math.max(4, (z - a) * sw), 6)
    }
  }

  private buildLines(laneOnly = false) {
    let count = 0
    const later: [number, number, number, number, number, boolean][] = []
    const push = (ax: number, ay: number, bx: number, by: number, op: number, dashed: boolean, lit = false) => {
      if (lit) {
        later.push([ax, ay, bx, by, op, dashed])
        return
      }
      emit(ax, ay, bx, by, op, dashed, false)
    }
    const emit = (ax: number, ay: number, bx: number, by: number, op: number, dashed: boolean, lit: boolean) => {
      if (laneOnly) return
      if (this.lineData.length < (count + 1) * LINE_FLOATS) {
        const next = new Float32Array(this.lineData.length * 2)
        next.set(this.lineData)
        this.lineData = next
      }
      const o = count * LINE_FLOATS
      const d = this.lineData
      d[o] = ax
      d[o + 1] = ay
      d[o + 2] = bx
      d[o + 3] = by
      d[o + 4] = op
      d[o + 5] = (dashed ? 1 : 0) + (lit ? 2 : 0)
      count++
    }
    const polyline = (pts: number[], op: number, dashed: boolean, lit: boolean) => {
      for (let i = 0; i + 3 < pts.length; i += 2) push(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], op, dashed, lit)
    }
    const blood = this.lens?.blood
    const line = this.lens?.line
    const kin = this.lens?.kin
    const near = (h: string) => !!blood?.has(h) || !!kin?.has(h)
    const portals: Portal[] = []
    const alpha = (n: Node) => n.op * n.vis
    const name = (h: string) => {
      const p = this.graph?.people.get(h)
      return p ? fullName(p) : ''
    }
    const live = (h: string | null) => {
      const n = h ? this.nodes.get(h) : undefined
      return n && (laneOnly ? n.opTo === 1 : n.op > 0.001) ? n : undefined
    }
    const bottom = (n: Node) => n.y.v + (n.h / 2) * n.scale.v
    const groups: { f: Family; lit: (k: string) => boolean; jx: number; jy: number; jop: number; kids: { n: Node; adopted: boolean; top: number }[]; lo: number; hi: number; row: number }[] = []
    const off = this.offset()
    const margin = 300
    const vx0 = -off.x / this.zoom - margin
    const vx1 = (this.w - off.x) / this.zoom + margin
    const vy0 = -off.y / this.zoom - margin
    const vy1 = (this.h - off.y) / this.zoom + margin
    for (const f of this.fams) {
      if (!laneOnly) {
        const box = this.famBox.get(f.handle)
        if (box && (box[1] < vx0 || box[0] > vx1 || box[3] < vy0 || box[2] > vy1)) continue
      }
      const ps = [live(f.father), live(f.mother)].filter((n): n is Node => !!n)
      if (!ps.length) continue
      const parentBlood = ps.some(p => blood?.has(p.handle))
      const allKids: { n: Node; adopted: boolean; top: number }[] = []
      for (const c of f.children) {
        const n = live(c.ref)
        if (!n || n.y.v <= ps[0].y.v + 24) continue
        allKids.push({ n, adopted: c.frel !== 'Birth' && c.mrel !== 'Birth', top: n.y.v - (n.h / 2) * n.scale.v })
      }
      let jx: number
      let jy: number
      let jop: number
      let from = ps[0]
      if (ps.length === 2 && Math.abs(ps[0].y.v - ps[1].y.v) < 24) {
        const [a, b] = ps[0].x.v < ps[1].x.v ? ps : [ps[1], ps[0]]
        const ax = a.x.v + (CARD_W / 2) * a.scale.v
        const bx = b.x.v - (CARD_W / 2) * b.scale.v
        if (bx - ax > PORTAL_DIST) {
          push(ax, a.y.v, bx, b.y.v, Math.min(alpha(a), alpha(b)) * FAINT, true, !!line?.has(a.handle) && !!line?.has(b.handle) && (!!blood?.has(a.handle) || !!blood?.has(b.handle)))
          portals.push({ key: `r:${a.handle}:${b.handle}`, x: ax + 10, y: a.y.v, text: `→ ${name(b.handle)}`, target: b.handle, align: 'left', op: alpha(a) })
          portals.push({ key: `l:${b.handle}:${a.handle}`, x: bx - 10, y: b.y.v, text: `← ${name(a.handle)}`, target: a.handle, align: 'right', op: alpha(b) })
          const mean = allKids.length ? allKids.reduce((t, k) => t + k.n.x.v, 0) / allKids.length : a.x.v
          from = Math.abs(a.x.v - mean) <= Math.abs(b.x.v - mean) ? a : b
          jx = from.x.v
          jy = bottom(from)
          jop = alpha(from)
        } else {
          jx = (ax + bx) / 2
          jy = (a.y.v + b.y.v) / 2
          jop = Math.min(alpha(a), alpha(b))
          const lit = !!line?.has(a.handle) && !!line?.has(b.handle) && (!!blood?.has(a.handle) || !!blood?.has(b.handle))
          if (bx > ax) push(ax, jy, bx, jy, jop, false, lit)
        }
      } else {
        jx = from.x.v
        jy = bottom(from)
        jop = alpha(from)
      }
      const kids: typeof allKids = []
      const far: typeof allKids = []
      for (const k of allKids) {
        if (Math.abs(k.n.x.v - jx) <= PORTAL_DIST) {
          kids.push(k)
          continue
        }
        far.push(k)
        const lit = parentBlood && near(k.n.handle)
        const op = Math.min(jop, alpha(k.n))
        push(k.n.x.v, k.top, k.n.x.v, k.top - 12, op, k.adopted, lit)
        polyline(elbow(jx, jy, Math.max(jy + 40, k.top - 64), k.n.x.v, k.top - 12), op * FAINT, k.adopted, lit)
        portals.push({ key: `u:${k.n.handle}:${f.handle}`, x: k.n.x.v, y: k.top - 12, text: `↑ ${ps.map(p => name(p.handle)).join(' & ')}`, target: from.handle, align: 'center', above: true, op })
      }
      if (far.length) {
        const lit = parentBlood && far.some(k => near(k.n.handle))
        const op = Math.max(...far.map(k => Math.min(jop, alpha(k.n))))
        const cy = Math.max(...ps.map(bottom)) + 24
        push(jx, jy, jx, cy - 12, op, false, lit)
        const more = kids.length ? ' more' : ''
        const text = far.length === 1 ? `↓ ${name(far[0].n.handle)}` : `↓ ${far.length}${more} children`
        const target = (lit ? far.find(k => near(k.n.handle)) : undefined) ?? far[0]
        portals.push({ key: `d:${f.handle}`, x: jx, y: cy, text, target: target.n.handle, align: 'center', op })
      }
      if (!kids.length) continue
      const xs = [jx, ...kids.map(k => k.n.x.v)]
      groups.push({ f, lit: k => parentBlood && near(k), jx, jy, jop, kids, lo: Math.min(...xs), hi: Math.max(...xs), row: Math.round(Math.min(...kids.map(k => k.top)) / 10) })
    }
    if (laneOnly) {
      groups.sort((a, b) => a.row - b.row || a.lo - b.lo)
      const lanes = new Map<number, number[]>()
      this.laneOf.clear()
      for (const gr of groups) {
        const ends = lanes.get(gr.row) ?? []
        let lane = ends.findIndex(end => end < gr.lo - 12)
        if (lane < 0) lane = ends.length
        ends[lane] = gr.hi
        lanes.set(gr.row, ends)
        this.laneOf.set(gr.f.handle, lane)
      }
      return 0
    }
    for (const gr of groups) {
      const lane = this.laneOf.get(gr.f.handle) ?? 0
      const highest = Math.min(...gr.kids.map(k => k.top))
      let bus = highest - 18 - (lane % 6) * 9
      if (bus < gr.jy + 12) bus = (gr.jy + highest) / 2
      for (const k of gr.kids) polyline(elbow(gr.jx, gr.jy, bus, k.n.x.v, k.top), Math.min(gr.jop, alpha(k.n)), k.adopted, gr.lit(k.n.handle))
    }
    this.portals = portals
    for (const l of later) emit(...l, true)
    return count
  }

  private setHover(h: string | null) {
    if (h === this.hover) return
    this.hover = h
    this.kick()
  }

  private hit(clientX: number, clientY: number): string | null {
    const rect = this.root.getBoundingClientRect()
    const off = this.offset()
    const x = (clientX - rect.left - off.x) / this.zoom
    const y = (clientY - rect.top - off.y) / this.zoom
    let best: Node | null = null
    for (const n of this.nodes.values()) {
      if (n.opTo !== 1) continue
      if (Math.abs(x - n.x.v) <= (CARD_W / 2) * n.scale.v && Math.abs(y - n.y.v) <= (n.h / 2) * n.scale.v) {
        if (!best || n.handle === this.focus) best = n
      }
    }
    return best?.handle ?? null
  }

  private onClick = (e: MouseEvent) => {
    if (this.dragged || e.target !== this.canvas) return
    const h = this.hit(e.clientX, e.clientY)
    if (h) this.opts.onSelect(h)
  }

  private onLeave = () => {
    if (!this.pointers.size) this.setHover(null)
  }

  private onDown = (e: PointerEvent) => {
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    this.dragged = false
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()]
      this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.zoom }
    }
  }

  private onMove = (e: PointerEvent) => {
    const prev = this.pointers.get(e.pointerId)
    if (!prev) {
      if (e.pointerType === 'mouse') {
        const h = this.hit(e.clientX, e.clientY)
        this.root.style.cursor = h ? 'pointer' : ''
        if (h && h !== this.hover) this.opts.onHover?.(h)
        this.setHover(h)
      }
      return
    }
    const cur = { x: e.clientX, y: e.clientY }
    this.pointers.set(e.pointerId, cur)
    if (this.pinch && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()]
      this.setZoom((this.pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / this.pinch.dist, (a.x + b.x) / 2, (a.y + b.y) / 2)
      this.dragged = true
      return
    }
    const dx = cur.x - prev.x
    const dy = cur.y - prev.y
    if (!this.dragged && Math.hypot(dx, dy) < 3) return
    if (!this.dragged) this.root.setPointerCapture(e.pointerId)
    this.flight = null
    this.dragged = true
    this.camX.v += dx
    this.camY.v += dy
    this.camX.to = this.camX.v
    this.camY.to = this.camY.v
    this.kick()
  }

  private onUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId)
    if (this.pointers.size < 2) this.pinch = null
    if (this.root.hasPointerCapture(e.pointerId)) this.root.releasePointerCapture(e.pointerId)
    setTimeout(() => (this.dragged = false))
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault()
    if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX) * 2) {
      this.setZoom(this.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY)
    } else {
      this.flight = null
      this.camX.v -= e.deltaX
      this.camY.v -= e.deltaY
      this.camX.to = this.camX.v
      this.camY.to = this.camY.v
      this.kick()
    }
  }

  private setZoom(z: number, cx: number, cy: number) {
    this.flight = null
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
    const rect = this.root.getBoundingClientRect()
    const off = this.offset()
    const wx = (cx - rect.left - off.x) / this.zoom
    const wy = (cy - rect.top - off.y) / this.zoom
    this.zoom = next
    this.camX.v = cx - rect.left - this.w / 2 - wx * next
    this.camY.v = cy - rect.top - this.h * 0.46 - wy * next
    this.camX.to = this.camX.v
    this.camY.to = this.camY.v
    this.kick()
  }
}

const CORNER_STEPS = 4

function elbow(x0: number, y0: number, bus: number, x1: number, y1: number): number[] {
  const r = Math.min(10, Math.abs(x1 - x0) / 2, (bus - y0) / 2, (y1 - bus) / 2)
  if (Math.abs(x1 - x0) < 1 || r <= 0) return [x0, y0, x0, bus, x1, bus, x1, y1]
  const dir = x1 > x0 ? 1 : -1
  const pts = [x0, y0, x0, bus - r]
  for (let i = 1; i <= CORNER_STEPS; i++) {
    const t = (i / CORNER_STEPS) * (Math.PI / 2)
    pts.push(x0 + dir * r - dir * r * Math.cos(t), bus - r + r * Math.sin(t))
  }
  pts.push(x1 - dir * r, bus)
  for (let i = 1; i <= CORNER_STEPS; i++) {
    const t = (i / CORNER_STEPS) * (Math.PI / 2)
    pts.push(x1 - dir * r + dir * r * Math.sin(t), bus + r - r * Math.cos(t))
  }
  pts.push(x1, y1)
  return pts
}

function instanced(gl: WebGL2RenderingContext, loc: number, size: number, stride: number, offset: number) {
  gl.enableVertexAttribArray(loc)
  gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, offset * 4)
  gl.vertexAttribDivisor(loc, 1)
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const p = gl.createProgram()!
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error')
    gl.attachShader(p, s)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link error')
  return p
}
