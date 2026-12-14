import { setThemeMode, type ThemeMode } from '@/lib/theme-provider'
import { playDrip } from '@/lib/sound'

type Point = { x: number; y: number }

const FLOOD_MS = 800
const FLOOD_DELAY_MS = 50
const RIPPLE_MS = 900
const RIPPLE_STAGGER_MS = 120
// Pin UI's drawer curve for the flood, its ease-out for the rings.
const EASE_DRAWER = 'cubic-bezier(0.32, 0.72, 0, 1)'
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'

// Where the last press was, for a switch started from a menu or the keyboard.
let lastPress: Point | null = null
if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    (e) => {
      lastPress = { x: e.clientX, y: e.clientY }
    },
    { capture: true, passive: true },
  )
}

function centreOf(from: Element | Point | undefined): Point {
  if (from instanceof Element) {
    const r = from.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }
  return from ?? lastPress ?? { x: window.innerWidth / 2, y: 0 }
}

function ripples(at: Point, next: 'light' | 'dark') {
  const ink = next === 'dark' ? 'rgb(20 20 19 / 0.35)' : 'rgb(255 255 255 / 0.45)'
  for (let i = 0; i < 2; i++) {
    const ring = document.createElement('div')
    ring.setAttribute('aria-hidden', 'true')
    // A manual popover sits in the top layer, over any drawer or dialog.
    ring.popover = 'manual'
    Object.assign(ring.style, {
      position: 'fixed',
      inset: 'auto',
      left: `${at.x - 27}px`,
      top: `${at.y - 27}px`,
      width: '54px',
      height: '54px',
      margin: '0',
      padding: '0',
      border: `1.5px solid ${ink}`,
      borderRadius: '50%',
      background: 'transparent',
      pointerEvents: 'none',
      opacity: '0',
    } satisfies Partial<CSSStyleDeclaration>)
    document.body.appendChild(ring)
    ring.showPopover?.()
    ring
      .animate(
        [
          { transform: 'scale(1.1)', opacity: 1 },
          { transform: `scale(${5 + i * 2.5})`, opacity: 0 },
        ],
        { duration: RIPPLE_MS, delay: i * RIPPLE_STAGGER_MS, easing: EASE_OUT, fill: 'both' },
      )
      .finished.finally(() => ring.remove())
  }
}

/**
 * Runs `apply` (whatever switches the page to `next`) inside the droplet: rings, the drip,
 * and the flood from `from` (the pressed control, or a point; by default the last press).
 * Use it directly when something other than `color-scheme` owns the theme.
 */
export function withDroplet(next: 'light' | 'dark', apply: () => void, from?: Element | Point) {
  const root = document.documentElement
  const shown = root.classList.contains('dark') ? 'dark' : 'light'
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (next === shown || still || typeof document.startViewTransition !== 'function') {
    apply()
    return
  }
  const at = centreOf(from)
  const radius = Math.hypot(Math.max(at.x, window.innerWidth - at.x), Math.max(at.y, window.innerHeight - at.y))
  playDrip()
  ripples(at, next)
  // The theme's CSS turns the browser's own cross-fade off while this is set.
  root.dataset.themeDroplet = ''
  const transition = document.startViewTransition(apply)
  transition.ready
    .then(() =>
      root.animate(
        { clipPath: [`circle(0px at ${at.x}px ${at.y}px)`, `circle(${radius}px at ${at.x}px ${at.y}px)`] },
        { duration: FLOOD_MS, delay: FLOOD_DELAY_MS, easing: EASE_DRAWER, fill: 'both', pseudoElement: '::view-transition-new(root)' },
      ),
    )
    .catch(() => {})
  transition.finished.finally(() => {
    delete root.dataset.themeDroplet
  })
}

/** Switches light, dark or system mode with the droplet. */
export function setThemeModeWithDroplet(mode: ThemeMode, from?: Element | Point) {
  const next = mode !== 'system' ? mode : window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  withDroplet(next, () => setThemeMode(mode), from)
}
