import { useEffect } from 'react'

import { cn } from '@/lib/utils'
import { haptic, installUiSounds, playUiSound, setSoundOn, useSoundOn } from '@/lib/sound'

/**
 * "Sound on / Sound off": three small bars (moving while on, flat while off) and the state in
 * mono capitals. It switches every UI sound and the haptics. Turning it on gives one click, so
 * the person hears that it's on.
 */
export function SoundToggle({
  className,
  labelClassName,
}: {
  className?: string
  /** For hiding the words where only the bars fit (a collapsed sidebar). */
  labelClassName?: string
}) {
  const on = useSoundOn()

  return (
    <button
      type="button"
      // The click sounds leave this button alone: it clicks only once sound is on.
      data-silent=""
      onClick={() => {
        setSoundOn(!on)
        if (!on) {
          // The preference updates on the next tick; play straight after it.
          setTimeout(() => playUiSound('soft-click'))
          haptic()
        }
      }}
      aria-pressed={on}
      aria-label={on ? 'Sound on. Turn sound and haptics off' : 'Sound off. Turn sound and haptics on'}
      className={cn(
        'group inline-flex h-8 items-center gap-2.5 font-mono text-[0.6875rem] font-medium tracking-[0.14em] text-foreground uppercase outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
      )}
    >
      <span aria-hidden="true" data-on={on} className="sound-bars flex h-3 w-4 shrink-0 items-end gap-[0.125rem]">
        <span />
        <span />
        <span />
      </span>
      <span className={cn('whitespace-nowrap', labelClassName)}>{on ? 'Sound on' : 'Sound off'}</span>
    </button>
  )
}

// What counts as something tapped: buttons, links and the controls built on them.
const TAPPABLE =
  'button, a[href], [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="option"], input[type="checkbox"], input[type="radio"], summary, label'

/**
 * Put once near the root of the app. Whenever a button, link, tab or switch is clicked or
 * tapped while sound is on, it plays its click (see lib/sound.ts), and on phones a light
 * haptic tap too. Listeners on the page, so no component has to know about it.
 */
export function UiSounds() {
  useEffect(() => {
    const stop = installUiSounds()
    const onClick = (event: MouseEvent) => {
      if ((event as PointerEvent).pointerType !== 'touch') return
      const tapped = (event.target as Element | null)?.closest(TAPPABLE)
      if (!tapped || tapped.closest('[aria-disabled="true"], :disabled, [data-silent]')) return
      haptic()
    }
    document.addEventListener('click', onClick, { capture: true })
    return () => {
      stop()
      document.removeEventListener('click', onClick, { capture: true })
    }
  }, [])
  return null
}
