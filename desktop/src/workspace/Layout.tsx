import { useEffect, useState } from 'react'
import { preference } from './preferences'

export function useLayout(id: string) {
  const [revision, update] = useState(0)
  const read = (key: string, fallback: number) => {
    const value = Number(preference(id + key))
    return Number.isInteger(value) && value >= 200 && value <= 360 ? value : fallback
  }
  const compact = preference(id+'compact') === 'yes'
  const left = read('left',232)
  const right = read('right',304)
  const theme = preference('theme') ?? 'system'
  const save = (name: string, value: string) => { preference(name,value); update(revision+1) }
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const apply = () => { document.documentElement.dataset.theme = theme === 'dark' || (theme !== 'light' && mq.matches) ? 'dark' : 'light' }
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])
  const settings = <details className="settings">
    <summary>布局</summary>
    <div className="stack card">
      <label>界面主题　<select value={theme} onChange={e => save('theme',e.target.value)}>
        <option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option>
      </select></label>
      <label>导航宽度 · {left}px<input type="range" min="200" max="360" value={left} onChange={e => save(id+'left',e.target.value)} /></label>
      <label>详情宽度 · {right}px<input type="range" min="200" max="360" value={right} onChange={e => save(id+'right',e.target.value)} /></label>
      <label><input type="checkbox" checked={compact} onChange={e => save(id+'compact', e.target.checked ? 'yes':'no')} />收起侧栏</label>
      <button onClick={() => { preference(id+'compact',''); preference(id+'left',''); save(id+'right','') }}>重置当前布局</button>
    </div>
  </details>
  return { left, right, settings, save, compact }
}
