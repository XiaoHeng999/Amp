import type { DatabaseSync } from 'node:sqlite'
import { listCodingTestReports } from './coding-change-sets.js'

export function latestReportSummary(db: DatabaseSync, workspace: string, taskId: string) {
  const [report] = listCodingTestReports(db, workspace, taskId, 'latest-summary')
  if (!report) return { report: null }
  const failures: string[] = []
  let truncated = report.failures.length > 10
  // Reserve space for metadata and account for JSON escaping as well as UTF-8.
  let remaining = 4096 - 160
  for (const failure of report.failures.slice(0, 10)) {
    const points = Array.from(failure.slice(0, 601))
    const line = points.slice(0, 300).join('')
    if (line.length < failure.length) truncated = true
    remaining -= Buffer.byteLength(JSON.stringify(line)) + 1
    if (remaining < 0) { truncated = true; break }
    failures.push(line)
  }
  return { report: { exitCode: report.exitCode, failureCount: report.failures.length, failures, truncated } }
}
