import { Icon } from './Icon'
import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { preference, storage } from './preferences'

type Theme = 'system' | 'light' | 'dark'
const key = 'amp.theme.v1'
const media = window.matchMedia('(prefers-color-scheme: dark)')
function subscribe(listener: () => void) {
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}
function readTheme(): Theme {
  const saved = storage.getItem(key) ?? preference('theme')
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

export function ThemePicker() {
  const [choice, choose] = useState<Theme>(readTheme)
  const dark = useSyncExternalStore(subscribe, () => media.matches)
  const resolved = choice === 'system' ? (dark ? 'dark' : 'light') : choice
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolved
  }, [resolved])
  return <label className="theme-picker"><span><Icon name={dark && choice === 'system' || choice === 'dark' ? 'moon' : 'sun'} />界面主题</span>
    <select value={choice} onChange={event => {
      const value = event.target.value
      if (value === 'light' || value === 'dark' || value === 'system') {
        choose(value)
        storage.setItem(key, value)
      }
    }}>
      <option value="system">跟随系统</option>
      <option value="light">白色</option>
      <option value="dark">黑色</option>
    </select>
  </label>
}
