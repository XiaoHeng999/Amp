import { test } from 'node:test'
import assert from 'node:assert/strict'
import { archivePreview, selectPreviewVersion, type PreviewSelection } from '../shared/preview-selection'

void test('08.03 late completion of an old job keeps the selected version', () => {
  let state: PreviewSelection = { selectedVersion: 1, byVersion: {} }
  state = selectPreviewVersion(state, 2)
  state = archivePreview(state, { jobId: 'new', projectVersion: 2, resultId: 'new-image' })
  state = archivePreview(state, { jobId: 'old', projectVersion: 1, resultId: 'old-image' })
  assert.equal(state.selectedVersion, 2)
  assert.equal(state.byVersion[2]?.resultId, 'new-image')
  assert.equal(state.byVersion[1]?.resultId, 'old-image')
})
