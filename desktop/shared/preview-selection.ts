export interface CompletedPreview { jobId: string; projectVersion: number; resultId: string }
export interface PreviewSelection { selectedVersion: number; byVersion: Record<number, CompletedPreview> }

export function selectPreviewVersion(state: PreviewSelection, version: number): PreviewSelection {
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('INVALID_PROJECT_VERSION')
  return { ...state, selectedVersion: version }
}

export function archivePreview(state: PreviewSelection, preview: CompletedPreview): PreviewSelection {
  if (!Number.isSafeInteger(preview.projectVersion) || preview.projectVersion < 1 || !preview.jobId || !preview.resultId) throw new Error('INVALID_PREVIEW')
  return { selectedVersion: state.selectedVersion, byVersion: { ...state.byVersion, [preview.projectVersion]: preview } }
}
