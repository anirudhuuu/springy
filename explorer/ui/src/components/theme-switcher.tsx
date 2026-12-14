import { LaptopIcon, MoonIcon, SunIcon } from '@phosphor-icons/react'

import { type ThemeMode, useThemeMode } from '@/lib/theme-provider'
import { setThemeModeWithDroplet } from '@/lib/theme-droplet'
import { Button } from '@/components/ui/button'

/** The icon for a mode: a sun, a moon, or a laptop for "same as the device". */
export function ThemeModeIcon({ mode }: { mode: ThemeMode }) {
  return mode === 'system' ? <LaptopIcon className="size-5" /> : mode === 'dark' ? <MoonIcon className="size-4" /> : <SunIcon className="size-4" />
}

/**
 * Light, dark, then the same as the device, one step per press. The next mode floods in from
 * the button as a droplet, with a drip (lib/theme-droplet.ts).
 */
export function ThemeToggle({ className }: { className?: string }) {
  const mode = useThemeMode()
  const label = mode === 'system' ? 'Theme mode: auto (system). Click to switch to light mode.' : `Theme mode: ${mode}. Click to switch mode.`
  return (
    <Button
      onClick={(e) => setThemeModeWithDroplet(mode === 'light' ? 'dark' : mode === 'dark' ? 'system' : 'light', e.currentTarget)}
      aria-label={label}
      title={label}
      variant="ghost"
      size="icon"
      // The drip is its sound.
      data-own-sound=""
      className={className}
    >
      <ThemeModeIcon mode={mode} />
    </Button>
  )
}
