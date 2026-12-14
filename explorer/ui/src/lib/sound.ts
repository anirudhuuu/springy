import { createLocalStorage, createPreference } from '@ui-sdk/core'
import { usePreference } from '@ui-sdk/react/preferences'

/*
 * UI sounds: small clicks for buttons, links, tabs and switches, like a mechanical keyboard,
 * a pop when a popup opens, a chime for notifications and a drip for the theme switch. All
 * but the soft click are made on the spot with the Web Audio API, and each play varies a
 * little in pitch and level, as no two presses of a real key sound alike.
 *
 * - Main actions (a solid primary Button, a form's submit, anything with `data-sound="primary"`)
 *   sound in two parts, like a key: a thock as they go down and a lighter click as they come up.
 * - Every other button and link gives the soft click, a short recorded click
 *   (public/sounds/ui/soft-click.wav), much quieter: they're pressed all the time.
 * - Switches, checkboxes, radios and toggle buttons (`aria-pressed`) latch: a low catch turning
 *   on, a light snap turning off.
 * - Tabs, menu items and list options tick: short and bright.
 * - Sliders tick each time a thumb passes another twentieth of the range.
 * - A popup flipping open (a select, a menu, a popover) gives a soft pop. Whatever opens it stays
 *   quiet, so the pop is heard alone. Dialogs, drawers and tooltips don't pop.
 *
 * Anything inside `[data-silent]` stays quiet, and so does anything with `[data-own-sound]`,
 * which plays its own. Everything follows one Sound on/off switch, remembered on this device.
 */

// The switch is a ui-sdk preference: "on" unless the person turned it off, kept in
// localStorage `sound`. A choice that can't be saved (private mode) lasts until the page closes.
export const soundPreference = createPreference({
  values: ['on', 'off'],
  // Springy is left open all day beside an IDE: quiet until someone turns sound on.
  defaultValue: 'off',
  attribute: 'data-sound-setting',
  global: true,
  storage: createLocalStorage('sound'),
})

let soundOn = soundPreference.get().value === 'on'

if (typeof window !== 'undefined') {
  soundPreference.subscribe(({ value }) => {
    soundOn = value === 'on'
  })
}

export function isSoundOn() {
  return soundOn
}

export function setSoundOn(on: boolean) {
  soundPreference.set(on ? 'on' : 'off')
}

/** Whether sound and haptics are on, kept in step across every toggle on the page. */
export function useSoundOn() {
  return usePreference(soundPreference).value === 'on'
}

type Voice = 'down' | 'up' | 'soft-click' | 'latch-down' | 'latch-up' | 'tick' | 'detent' | 'open'

// Quiet: these sit under every tap.
const MASTER_LEVEL = 0.4
// The recorded soft click, loaded once the first sound plays. 30% of the file's own level
// (-10.5 dB): it sits under every tap, so it stays in the background.
const SOFT_CLICK_URL = '/sounds/ui/soft-click.wav'
const SOFT_CLICK_LEVEL = 0.3
let softClickBuffer: AudioBuffer | null = null
let softClickLoading = false

/**
 * Loads and decodes the soft click as soon as the sounds are installed (an offline context
 * decodes it without waiting for a tap), so even the first tap plays it.
 */
function loadSoftClick() {
  if (softClickBuffer || softClickLoading || typeof window === 'undefined') return
  const Offline = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext
  if (!Offline) return
  softClickLoading = true
  fetch(SOFT_CLICK_URL)
    .then((response) => response.arrayBuffer())
    .then((data) => new Offline(1, 1, 44100).decodeAudioData(data))
    .then((buffer) => {
      softClickBuffer = buffer
    })
    .catch(() => {
      // Offline or blocked: the quiet synthesized click stands in.
    })
    .finally(() => {
      softClickLoading = false
    })
}

let ctx: AudioContext | null = null
let master: GainNode | null = null
let noise: AudioBuffer | null = null

function audio() {
  if (ctx?.state === 'closed') ctx = null
  if (!ctx) {
    // Older Safari only has the prefixed one; some browsers have neither.
    const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }
    const Context = w.AudioContext ?? w.webkitAudioContext
    if (!Context) return null
    ctx = new Context({ latencyHint: 'interactive' })
    master = ctx.createGain()
    master.gain.value = MASTER_LEVEL
    master.connect(ctx.destination)
    // Half a second of white noise, the raw material of every click.
    noise = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate)
    const data = noise.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  }
  // Safari parks a context as "interrupted" (background tab, locked screen) and never
  // resumes it by itself.
  if (ctx.state !== 'running') ctx.resume().catch(() => {})
  return ctx
}

const vary = (amount: number) => 1 + (Math.random() * 2 - 1) * amount

// A burst of filtered noise: plastic on plastic.
function burst(
  c: AudioContext,
  out: GainNode,
  at: number,
  { type = 'bandpass', freq, q = 1, level, decay }: { type?: BiquadFilterType; freq: number; q?: number; level: number; decay: number },
) {
  const source = c.createBufferSource()
  source.buffer = noise
  source.playbackRate.value = vary(0.1)
  const filter = c.createBiquadFilter()
  filter.type = type
  filter.frequency.value = freq * vary(0.06)
  filter.Q.value = q
  const gain = c.createGain()
  gain.gain.setValueAtTime(0, at)
  gain.gain.linearRampToValueAtTime(level * vary(0.15), at + 0.0008)
  gain.gain.exponentialRampToValueAtTime(0.0001, at + decay)
  source.connect(filter).connect(gain).connect(out)
  source.start(at, Math.random() * 0.4)
  source.stop(at + decay + 0.02)
}

// A tone with a pitch drop and a fast decay: a key's body.
function tone(
  c: AudioContext,
  out: GainNode,
  at: number,
  { type = 'sine', freq, to = freq, level, decay, attack = 0.001 }: { type?: OscillatorType; freq: number; to?: number; level: number; decay: number; attack?: number },
) {
  const osc = c.createOscillator()
  osc.type = type
  const f = freq * vary(0.04)
  osc.frequency.setValueAtTime(f, at)
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, (to / freq) * f), at + decay)
  const gain = c.createGain()
  gain.gain.setValueAtTime(0, at)
  gain.gain.linearRampToValueAtTime(level * vary(0.12), at + attack)
  gain.gain.exponentialRampToValueAtTime(0.0001, at + decay)
  osc.connect(gain).connect(out)
  osc.start(at)
  osc.stop(at + decay + 0.02)
}

const voices: Record<Voice, (c: AudioContext, out: GainNode, at: number) => void> = {
  // A key bottoming out: a click on top of a short, falling body.
  down: (c, out, at) => {
    burst(c, out, at, { freq: 2600, q: 0.9, level: 0.32, decay: 0.022 })
    tone(c, out, at, { freq: 210, to: 130, level: 0.4, decay: 0.05 })
  },
  // The key returning: lighter and higher.
  up: (c, out, at) => {
    burst(c, out, at, { freq: 3900, q: 1.2, level: 0.16, decay: 0.012 })
    tone(c, out, at, { freq: 300, to: 240, level: 0.1, decay: 0.018 })
  },
  // A secondary button or link: the recorded soft click at its own level (the gain undoes
  // the master's), with a hair of pitch and level change so a run of taps never sounds like
  // one sample repeated. If the file can't load, one short triangle note, as quiet.
  'soft-click': (c, out, at) => {
    if (softClickBuffer) {
      const source = c.createBufferSource()
      source.buffer = softClickBuffer
      source.playbackRate.value = vary(0.03)
      const gain = c.createGain()
      gain.gain.value = (SOFT_CLICK_LEVEL / MASTER_LEVEL) * vary(0.08)
      source.connect(gain).connect(out)
      source.start(at)
      return
    }
    tone(c, out, at, { type: 'triangle', freq: 1400, level: 0.125 * SOFT_CLICK_LEVEL, decay: 0.045, attack: 0.008 })
  },
  // A latch catching: a soft, low clack with a faint spring behind it.
  'latch-down': (c, out, at) => {
    burst(c, out, at, { freq: 2000, q: 0.8, level: 0.18, decay: 0.018 })
    tone(c, out, at, { freq: 160, to: 110, level: 0.2, decay: 0.045 })
    burst(c, out, at + 0.004, { freq: 1150, q: 14, level: 0.035, decay: 0.05 })
  },
  // A latch releasing: a light snap and a fainter, brighter ring.
  'latch-up': (c, out, at) => {
    burst(c, out, at, { freq: 3200, q: 1, level: 0.11, decay: 0.012 })
    burst(c, out, at + 0.003, { freq: 1600, q: 12, level: 0.03, decay: 0.04 })
  },
  // A detent: a tiny, bright click.
  tick: (c, out, at) => {
    burst(c, out, at, { type: 'highpass', freq: 3200, q: 0.7, level: 0.2, decay: 0.006 })
    tone(c, out, at, { freq: 4300, level: 0.035, decay: 0.01 })
  },
  // A slider's detent: the tick, louder, so a dragged slider is heard over the hand.
  detent: (c, out, at) => {
    burst(c, out, at, { type: 'highpass', freq: 3200, q: 0.7, level: 0.2 * (0.55 / MASTER_LEVEL), decay: 0.006 })
    tone(c, out, at, { freq: 4300, level: 0.035 * (0.55 / MASTER_LEVEL), decay: 0.01 })
  },
  // A popup flipping open: a light tap and a short rising note.
  open: (c, out, at) => {
    burst(c, out, at, { freq: 2600, q: 1, level: 0.1, decay: 0.012 })
    tone(c, out, at, { freq: 520, to: 820, level: 0.045, decay: 0.06, attack: 0.003 })
  },
}

function play(voice: Voice) {
  if (!soundOn || typeof window === 'undefined') return
  const c = audio()
  if (!c || !master) return
  voices[voice](c, master, c.currentTime + 0.002)
}

export type UiSound = Voice
export const UI_SOUNDS: UiSound[] = ['down', 'up', 'soft-click', 'latch-down', 'latch-up', 'tick', 'detent', 'open']

/** Plays one sound by name, if sound is on. Everywhere else they play on their own. */
export function playUiSound(sound: UiSound) {
  loadSoftClick()
  play(sound)
}

/** One detent's tick, for controls that step through values as they're dragged. */
export function playDetent() {
  play('detent')
}

/**
 * A water drop for the theme switch, if sound is on: a sine whose pitch leaps up as it rings
 * out (the "plip" of a drop hitting water), then a faint, higher echo.
 */
export function playDrip() {
  if (!soundOn || typeof window === 'undefined') return
  const c = audio()
  if (!c) return
  for (const [at, from, to, volume] of [
    [0, 420, 1250, 0.11],
    [0.07, 900, 1900, 0.035],
  ] as const) {
    const start = c.currentTime + at
    const oscillator = c.createOscillator()
    const gain = c.createGain()
    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(from, start)
    oscillator.frequency.exponentialRampToValueAtTime(to, start + 0.06)
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.005)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14)
    oscillator.connect(gain).connect(c.destination)
    oscillator.start(start)
    oscillator.stop(start + 0.16)
  }
}

/**
 * A small two-note chime for a notification, if sound is on: rising for success, falling for
 * an error, level for a plain message.
 */
export function playNotification(kind: 'message' | 'success' | 'error') {
  if (!soundOn || typeof window === 'undefined') return
  const c = audio()
  if (!c) return
  const [first, second] = kind === 'success' ? [784, 1175] : kind === 'error' ? [523, 392] : [880, 880]
  for (const [frequency, at, length] of [
    [first, 0, 0.22],
    [second, 0.11, 0.32],
  ] as const) {
    const start = c.currentTime + at
    const oscillator = c.createOscillator()
    const gain = c.createGain()
    oscillator.frequency.setValueAtTime(frequency, start)
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(0.08, start + 0.008)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length)
    oscillator.connect(gain).connect(c.destination)
    oscillator.start(start)
    oscillator.stop(start + length + 0.02)
  }
}

let iosSwitch: HTMLLabelElement | null = null

/**
 * A light tap on phones, if sound is on. Android uses the vibration API; iPhones (Safari
 * 17.4+) have none, so a hidden switch input is toggled, which the system answers with its
 * own tick. Desktops do nothing.
 */
export function haptic() {
  if (!soundOn || typeof window === 'undefined') return
  if (typeof navigator.vibrate === 'function') {
    navigator.vibrate(8)
    return
  }
  if (!iosSwitch) {
    iosSwitch = document.createElement('label')
    iosSwitch.setAttribute('aria-hidden', 'true')
    iosSwitch.style.cssText = 'position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none;left:-9999px'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.setAttribute('switch', '')
    input.tabIndex = -1
    iosSwitch.appendChild(input)
    document.body.appendChild(iosSwitch)
  }
  iosSwitch.click()
}

const LATCH =
  '[role="switch"], [role="checkbox"], [role="radio"], [role="menuitemcheckbox"], [role="menuitemradio"], input[type="checkbox"], input[type="radio"], [aria-pressed]'
const TICK = '[role="tab"], [role="menuitem"], [role="option"]'
const KEY = 'button, a[href], [role="button"], summary'
const PRIMARY = '[data-slot="button"][data-variant="default"], [data-variant="default"][data-slot="button"], button[type="submit"], [data-sound="primary"]'
const DISABLED = ':disabled, [aria-disabled="true"], [data-disabled]'
// Whatever opens a popup: the popup's pop is its only sound.
const OPENER = '[aria-haspopup]:not([aria-haspopup="false"]), [role="combobox"], [data-pop-trigger]'
// Popups that pop as they open, by their slot; tooltips, dialogs and drawers stay quiet.
const POPUP = /^(popover|menu|select|combobox|autocomplete|dropdown-menu)-(content|popup)$/

function isOn(el: Element) {
  if (el instanceof HTMLInputElement) return el.checked
  return el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true' || el.hasAttribute('data-checked')
}

/** What a press on this element sounds like, and the element that makes it. */
function soundOf(target: Element | null) {
  if (target?.closest('[data-silent], [data-own-sound]')) return null
  const opener = target?.closest(OPENER)
  if (opener) return { el: opener, kind: 'opener' as const }
  const latch = target?.closest(LATCH)
  if (latch) return { el: latch, kind: 'latch' as const }
  const tick = target?.closest(TICK)
  if (tick) return { el: tick, kind: 'tick' as const }
  const key = target?.closest(KEY)
  if (key) return { el: key, kind: key.matches(PRIMARY) ? ('key' as const) : ('soft-click' as const) }
  return null
}

let installed = false
let lastPopAt = 0

/**
 * Listens once at the document, so no component has to know about it: every button, link,
 * tab and switch on the page clicks while sound is on. Returns a function that stops it.
 */
export function installUiSounds() {
  if (installed || typeof document === 'undefined') return () => {}
  installed = true
  loadSoftClick()
  const teardown: (() => void)[] = []
  const listen = <K extends keyof DocumentEventMap>(type: K, handler: (event: DocumentEventMap[K]) => void, options?: boolean | AddEventListenerOptions) => {
    document.addEventListener(type, handler, options)
    teardown.push(() => document.removeEventListener(type, handler, options))
  }

  // The key whose down-stroke already sounded: its click plays the up-stroke.
  let downKey: Element | null = null
  let openerPressedAt = 0
  let openerWasOpen = false

  // A button that opens a dialog or drawer (which don't pop) sounds after all, if nothing
  // popped just after the press. Closing a popup from its button stays quiet.
  const soundIfNothingPops = (el: Element, pressedAt: number, wasOpen: boolean) => {
    if (wasOpen) return
    setTimeout(() => {
      if (lastPopAt < pressedAt) play(el.matches(PRIMARY) ? 'down' : 'soft-click')
    }, 60)
  }

  listen(
    'pointerdown',
    (event) => {
      if (event.button !== 0) return
      const hit = soundOf(event.target as Element | null)
      if (!hit || hit.el.closest(DISABLED)) return
      downKey = hit.el
      if (hit.kind === 'opener') {
        openerPressedAt = performance.now()
        openerWasOpen = hit.el.getAttribute('aria-expanded') === 'true'
      } else if (hit.kind === 'latch') play(isOn(hit.el) ? 'latch-up' : 'latch-down')
      else if (hit.kind === 'tick') play('tick')
      else if (hit.kind === 'soft-click') play('soft-click')
      else play('down')
    },
    { capture: true, passive: true },
  )

  listen(
    'click',
    (event) => {
      const hit = soundOf(event.target as Element | null)
      if (!hit || hit.el.closest(DISABLED)) return
      if (hit.el === downKey) {
        downKey = null
        if (hit.kind === 'key') play('up')
        if (hit.kind === 'opener') soundIfNothingPops(hit.el, openerPressedAt, openerWasOpen)
        return
      }
      // From the keyboard (Enter or Space): one sound for the whole press.
      if (hit.kind === 'opener') soundIfNothingPops(hit.el, performance.now(), hit.el.getAttribute('aria-expanded') === 'true')
      else if (hit.kind === 'latch') play(isOn(hit.el) ? 'latch-up' : 'latch-down')
      else if (hit.kind === 'tick') play('tick')
      else if (hit.kind === 'soft-click') play('soft-click')
      else play('down')
    },
    { capture: true, passive: true },
  )

  // Pops once each time a popup opens: added already open, or marked open in place.
  const heard = new WeakSet<Element>()
  const opened = (el: Element) => {
    if (!el.hasAttribute('data-open') || heard.has(el)) return false
    const slot = el.getAttribute('data-slot') ?? ''
    if (!POPUP.test(slot) && !el.hasAttribute('data-pop')) return false
    if (el.closest('[data-silent], [data-own-sound]')) return false
    heard.add(el)
    return true
  }
  const popups = new MutationObserver((records) => {
    let open = false
    for (const record of records) {
      if (record.type === 'attributes') {
        const el = record.target as Element
        if (!el.hasAttribute('data-open')) heard.delete(el)
        else if (opened(el)) open = true
      } else {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue
          if (opened(node)) open = true
          for (const el of node.querySelectorAll('[data-open][data-slot]')) if (opened(el)) open = true
        }
      }
    }
    if (open) {
      lastPopAt = performance.now()
      play('open')
    }
  })
  popups.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-open'] })
  teardown.push(() => popups.disconnect())

  // Sliders tick like a fader's detents: each time a thumb passes another twentieth.
  const last = new WeakMap<HTMLInputElement, number>()
  listen(
    'focusin',
    (event) => {
      const el = event.target
      if (el instanceof HTMLInputElement && el.type === 'range') last.set(el, Number(el.value))
    },
    true,
  )
  listen(
    'input',
    (event) => {
      const target = event.target as Element | null
      const root = target?.closest('[data-slot="slider"]') ?? (target instanceof HTMLInputElement && target.type === 'range' ? target : null)
      if (!root || root.closest('[data-silent], [data-own-sound]')) return
      const thumbs = root.matches('input') ? [root as HTMLInputElement] : [...root.querySelectorAll<HTMLInputElement>('input[type="range"]')]
      const moved = thumbs.map((el) => {
        const value = Number(el.value)
        const before = last.get(el)
        last.set(el, value)
        const min = Number(el.min || 0)
        const span = Number(el.max || 100) - min
        if (before === undefined || before === value || span <= 0) return false
        return Math.floor((before - min) / (span / 20)) !== Math.floor((value - min) / (span / 20))
      })
      if (moved.some(Boolean)) play('detent')
    },
    true,
  )

  // Back from another tab or app: wake the sound up again.
  listen('visibilitychange', () => {
    if (document.visibilityState === 'visible' && ctx && ctx.state !== 'running') ctx.resume().catch(() => {})
  })

  return () => {
    for (const undo of teardown.splice(0)) undo()
    installed = false
  }
}
