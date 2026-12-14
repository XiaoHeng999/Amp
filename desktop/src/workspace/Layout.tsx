import { Icon } from './Icon'
import { ThemePicker } from './Theme'
import { useState } from 'react'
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
  const save = (name: string, value: string) => { preference(name,value); update(revision+1) }
  const settings = <details className="settings">
    <summary><Icon name="layout" />布局</summary>
    <div className="stack card">
      <ThemePicker />
      <label>导航宽度 · {left}px<input type="range" min="200" max="360" value={left} onChange={e => save(id+'left',e.target.value)} /></label>
      <label>详情宽度 · {right}px<input type="range" min="200" max="360" value={right} onChange={e => save(id+'right',e.target.value)} /></label>
      <label><input type="checkbox" checked={compact} onChange={e => save(id+'compact', e.target.checked ? 'yes':'no')} />收起侧栏</label>
      <button onClick={() => { preference(id+'compact',''); preference(id+'left',''); save(id+'right','') }}>重置当前布局</button>
    </div>
  </details>
  return { left, right, settings, save, compact }
}
