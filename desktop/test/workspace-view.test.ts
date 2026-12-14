import { test } from 'node:test'
import assert from 'node:assert/strict'
import { modes, reduceView, type View } from '../shared/workspace-view'

void test('mode changes preserve the reviewed object until explicitly replaced', () => {
  for (const mode of modes) {
    const view: View = { mode, selection: { kind: 'preview', id: 'old-job' } }
    for (const next of modes) {
      const changed = reduceView(view, { mode: next })
      assert.equal(changed.selection, view.selection)
      assert.equal(changed.mode, next)
      assert.equal(reduceView(changed, { mode: next }), changed)
      assert.equal(reduceView(changed, { clear: true }).mode, next)
    }
    assert.equal(reduceView(view, { open: { kind: 'report', id: 'test' } }).mode, 'workbench')
    assert.equal(reduceView(view, { open: view.selection }).mode, 'studio')
  }
})
