import { type ColorSchemeValue, createColorScheme, createLocalStorage } from '@ui-sdk/core'
import { usePreference } from '@ui-sdk/react/preferences'
import { useEffect, useState } from 'react'

/**
 * Light, dark, or the same as the device ("system"). A ui-sdk color scheme, kept on this
 * device in localStorage `theme`.
 *
 * The styles key on a `.dark` class (Tailwind's `dark:`), so the scheme actually showing is
 * put on <html> as that class, with `color-scheme` for form controls and scrollbars: here as
 * it changes (a pick, or the device switching while on System), and in `COLOR_MODE_SCRIPT`
 * before the first paint.
 */
export type ThemeMode = ColorSchemeValue

export const colorScheme = createColorScheme({
  storage: createLocalStorage('theme'),
  global: true,
})

export function getThemeMode(): ThemeMode {
  return colorScheme.get().value
}

export function setThemeMode(mode: ThemeMode) {
  colorScheme.set(mode)
}

/** The mode picked on this device ("system" on the server), kept up to date. */
export function useThemeMode(): ThemeMode {
  return usePreference(colorScheme).value
}

/**
 * Put this in a <script> in <head>, so the right mode shows before the first paint:
 * `<script dangerouslySetInnerHTML={{ __html: COLOR_MODE_SCRIPT }} />`.
 */
export const COLOR_MODE_SCRIPT = `(function(){try{var r=document.documentElement,v=localStorage.getItem('theme'),d=v==='dark'||(v!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches),m=d?'dark':'light';r.classList.remove('light','dark');r.classList.add(m);r.style.colorScheme=m}catch(e){}})();`

function showResolved(resolved: 'light' | 'dark' | 'unknown') {
  const mode = resolved === 'dark' ? 'dark' : 'light'
  const root = document.documentElement
  root.classList.remove('light', 'dark')
  root.classList.add(mode)
  root.style.colorScheme = mode
}

if (typeof window !== 'undefined') {
  colorScheme.subscribe(({ resolved }) => showResolved(resolved))
}

/**
 * Light or dark, as the page is showing it, kept up to date. For parts that draw their own
 * scenes and need to know which to draw. It reads the `.dark` class on <html>, so it is right
 * whatever sets that class.
 */
export function useShownTheme(): 'light' | 'dark' {
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  useEffect(() => {
    const root = document.documentElement
    const read = () => setTheme(root.classList.contains('dark') ? 'dark' : 'light')
    read()
    const observer = new MutationObserver(read)
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])
  return theme
}
