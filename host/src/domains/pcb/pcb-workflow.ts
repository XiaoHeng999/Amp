import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { dirname, isAbsolute, join, normalize } from 'node:path'
import { isWithinRoot, readWorkspaceFile, resolveWorkspaceTarget, writeWorkspaceFile } from '../../tools/file-tools.js'
import type { DatabaseSync } from 'node:sqlite'
import { getSnapshot, saveBytes } from '../../storage/snapshots.js'

export interface PcbProject { root: string; stem: string; board: string; files: string[] }

export function readPcbProject(root: string, stem: string): PcbProject {
  if (!/^[A-Za-z0-9_-]+$/.test(stem)) throw new Error('INVALID_PCB_PROJECT')
  const boardFile = `${stem}.kicad_pcb`
  const projectFile = `${stem}.kicad_pro`
  const boardPath = resolveWorkspaceTarget(root, boardFile)
  const projectPath = resolveWorkspaceTarget(root, projectFile)
  if (!existsSync(boardPath) || !existsSync(projectPath) || !statSync(boardPath).isFile() || !statSync(projectPath).isFile()) throw new Error('PCB_PROJECT_INCOMPLETE')
  const board = readWorkspaceFile(root, boardFile).toString('utf8')
  if (!/^\s*\(kicad_pcb\s/.test(board)) throw new Error('INVALID_KICAD_BOARD')
  const files = new Set([boardFile, projectFile])
  for (const match of board.matchAll(/\(model\s+"([^"\n]+)"/g)) {
    const model = match[1]
    if (model && !model.startsWith('$') && !isAbsolute(model) && !model.split(/[\\/]/).includes('..') && existsSync(join(root, model))) {
      const resolved = realpathSync(join(root, model))
      if (isWithinRoot(realpathSync(root), resolved) && statSync(resolved).isFile()) files.add(normalize(model))
    }
  }
  return { root, stem, board, files: [...files] }
}

export interface PcbSnapshot { path: string; version: number; digest: string; files: string[] }

export function snapshotPcbProject(project: PcbProject, outputRoot: string, version: number): PcbSnapshot {
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('INVALID_PCB_VERSION')
  const path = join(outputRoot, `pcb-v${version}`)
  mkdirSync(outputRoot, { recursive: true })
  mkdirSync(path, { recursive: false })
  const hash = createHash('sha256')
  for (const file of project.files) {
    const bytes = readWorkspaceFile(project.root, file)
    const target = resolveWorkspaceTarget(path, file)
    mkdirSync(dirname(target), { recursive: true })
    writeWorkspaceFile(path, file, bytes, true)
    hash.update(file).update('\0').update(bytes)
  }
  return { path, version, digest: hash.digest('hex'), files: [...project.files] }
}

export function renderPcbSvg(boardBytes: Buffer): Buffer {
  const board = boardBytes.toString('utf8')
  if (!/^\s*\(kicad_pcb\s/.test(board)) throw new Error('INVALID_KICAD_BOARD')
  const rectangles = [...board.matchAll(/\(gr_rect\s+\(start\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\)\s+\(end\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\)[^\n]*?\(layer\s+"Edge\.Cuts"\)/g)]
  if (rectangles.length === 0) return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text x="5" y="50">No Edge.Cuts outline</text></svg>')
  const shapes = rectangles.map(match => {
    const [x1, y1, x2, y2] = match.slice(1, 5).map(Number)
    if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) throw new Error('INVALID_BOARD_OUTLINE')
    return `<rect x="${Math.min(x1, x2)}" y="${Math.min(y1, y2)}" width="${Math.abs(x2 - x1)}" height="${Math.abs(y2 - y1)}" fill="#205c35" stroke="#e3b04b" stroke-width="0.2"/>`
  })
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 102 102">${shapes.join('')}</svg>`)
}

export interface PcbRuleIssue { code: string; detail: string }

export function checkPcbRules(snapshot: PcbSnapshot): PcbRuleIssue[] {
  const board = readWorkspaceFile(snapshot.path, snapshot.files.find(file => file.endsWith('.kicad_pcb')) ?? '')
  if (!/^\s*\(kicad_pcb\s/.test(board.toString('utf8'))) throw new Error('INVALID_KICAD_BOARD')
  const text = board.toString('utf8')
  const issues: PcbRuleIssue[] = []
  if (!/\(gr_rect\s+\(start\s+[-\d.]+\s+[-\d.]+\)\s+\(end\s+[-\d.]+\s+[-\d.]+\)[^\n]*?\(layer\s+"Edge\.Cuts"\)/.test(text)) issues.push({ code: 'MISSING_BOARD_OUTLINE', detail: 'No Edge.Cuts rectangle found' })
  return issues
}

export interface PcbDelivery { id: string; taskId: string; version: number; preview: Buffer; issues: PcbRuleIssue[]; files: { name: string; bytes: Buffer }[] }

export function registerPcbDelivery(db: DatabaseSync, taskId: string, snapshot: PcbSnapshot): PcbDelivery {
  if (!db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(taskId)) throw new Error('TASK_NOT_FOUND')
  const board = snapshot.files.find(file => file.endsWith('.kicad_pcb'))
  if (!board) throw new Error('PCB_BOARD_MISSING')
  const preview = saveBytes(db, renderPcbSvg(readWorkspaceFile(snapshot.path, board)))
  const issues = checkPcbRules(snapshot)
  const id = randomUUID()
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('INSERT INTO pcb_deliveries (id, task_id, version, preview_id, report_json, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, taskId, snapshot.version, preview.id, JSON.stringify(issues), new Date().toISOString())
    for (const name of snapshot.files) {
      const content = saveBytes(db, readWorkspaceFile(snapshot.path, name))
      db.prepare('INSERT INTO pcb_delivery_files (delivery_id, name, snapshot_id) VALUES (?, ?, ?)').run(id, name, content.id)
    }
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
  const result = listPcbDeliveries(db, taskId).find(item => item.id === id)
  if (!result) throw new Error('PCB_DELIVERY_NOT_FOUND')
  return result
}

export function listPcbDeliveries(db: DatabaseSync, taskId: string): PcbDelivery[] {
  return db.prepare('SELECT * FROM pcb_deliveries WHERE task_id = ? ORDER BY version DESC').all(taskId).map(row => {
    const preview = getSnapshot(db, String(row.preview_id))?.bytes
    if (!preview) throw new Error('PCB_PREVIEW_MISSING')
    const parsed: unknown = JSON.parse(String(row.report_json))
    if (!Array.isArray(parsed)) throw new Error('INVALID_PCB_REPORT')
    const items: unknown[] = parsed
    if (items.some(value => typeof value !== 'object' || value === null || !('code' in value) || typeof value.code !== 'string' || !('detail' in value) || typeof value.detail !== 'string')) throw new Error('INVALID_PCB_REPORT')
    const files = db.prepare('SELECT * FROM pcb_delivery_files WHERE delivery_id = ? ORDER BY name').all(String(row.id)).map(file => {
      const bytes = getSnapshot(db, String(file.snapshot_id))?.bytes
      if (!bytes) throw new Error('PCB_FILE_MISSING')
      return { name: String(file.name), bytes }
    })
    return { id: String(row.id), taskId, version: Number(row.version), preview, issues: parsed as PcbRuleIssue[], files }
  })
}
