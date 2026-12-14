export const modes = ['assistant', 'workbench', 'studio'] as const
export type Mode = typeof modes[number]
export const labels = { assistant: '助手', workbench: '工作台', studio: '创作室' }
export type Selection = { kind: 'task' } | { kind: 'report' | 'artifact' | 'preview' | 'browser' | 'board' | 'window', id: string }
export interface View { mode: Mode; selection: Selection }
type Intent = { mode: Mode } | { open: Selection } | { clear: true }
export function reduceView(view: View, intent: Intent): View {
  if ('mode' in intent) return view.mode === intent.mode ? view : { ...view, mode: intent.mode }
  if ('clear' in intent) return { ...view, selection: { kind: 'task' } }
  const selection = intent.open
  const mode = selection.kind === 'task' ? 'assistant'
    : selection.kind === 'report' || selection.kind === 'artifact' ? 'workbench' : 'studio'
  return { mode, selection }
}
