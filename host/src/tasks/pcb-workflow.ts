import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, constants } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'

export interface PcbProject { root: string; stem: string; board: string; files: string[] }

export function readPcbProject(root: string, stem: string): PcbProject {
  if (!/^[A-Za-z0-9_-]+$/.test(stem)) throw new Error('INVALID_PCB_PROJECT')
  const boardFile = `${stem}.kicad_pcb`
  const projectFile = `${stem}.kicad_pro`
  const boardPath = join(root, boardFile)
  const projectPath = join(root, projectFile)
  if (!existsSync(boardPath) || !existsSync(projectPath) || !statSync(boardPath).isFile() || !statSync(projectPath).isFile()) throw new Error('PCB_PROJECT_INCOMPLETE')
  const board = readFileSync(boardPath, 'utf8')
  if (!/^\s*\(kicad_pcb\s/.test(board)) throw new Error('INVALID_KICAD_BOARD')
  const files = [boardFile, projectFile]
  for (const match of board.matchAll(/\(model\s+"([^"\n]+)"/g)) {
    const model = match[1]
    if (model && !model.startsWith('$') && !isAbsolute(model) && !model.split(/[\\/]/).includes('..') && existsSync(join(root, model))) {
      const resolved = realpathSync(join(root, model))
      const part = relative(realpathSync(root), resolved)
      if (part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part) && statSync(resolved).isFile()) files.push(model)
    }
  }
  return { root, stem, board, files }
}

export interface PcbSnapshot { path: string; version: number; digest: string; files: string[] }

export function snapshotPcbProject(project: PcbProject, outputRoot: string, version: number): PcbSnapshot {
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('INVALID_PCB_VERSION')
  const path = join(outputRoot, `pcb-v${version}`)
  mkdirSync(outputRoot, { recursive: true })
  mkdirSync(path, { recursive: false })
  const hash = createHash('sha256')
  for (const file of project.files) {
    const source = join(project.root, file)
    const target = join(path, file)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(source, target, constants.COPYFILE_EXCL)
    hash.update(file).update('\0').update(readFileSync(source))
  }
  return { path, version, digest: hash.digest('hex'), files: [...project.files] }
}

export function renderPcbSvg(boardBytes: Buffer): Buffer {
  const board = boardBytes.toString('utf8')
  if (!/^\s*\(kicad_pcb\s/.test(board)) throw new Error('INVALID_KICAD_BOARD')
  const rectangles = [...board.matchAll(/\(gr_rect\s+\(start\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\)\s+\(end\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\)[^\n]*?\(layer\s+"Edge\.Cuts"\)/g)]
  if (rectangles.length === 0) throw new Error('BOARD_OUTLINE_NOT_FOUND')
  const shapes = rectangles.map(match => {
    const [x1, y1, x2, y2] = match.slice(1, 5).map(Number)
    if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) throw new Error('INVALID_BOARD_OUTLINE')
    return `<rect x="${Math.min(x1, x2)}" y="${Math.min(y1, y2)}" width="${Math.abs(x2 - x1)}" height="${Math.abs(y2 - y1)}" fill="#205c35" stroke="#e3b04b" stroke-width="0.2"/>`
  })
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 102 102">${shapes.join('')}</svg>`)
}

export interface PcbRuleIssue { code: string; detail: string }

export function checkPcbRules(snapshot: PcbSnapshot): PcbRuleIssue[] {
  const board = readFileSync(join(snapshot.path, snapshot.files.find(file => file.endsWith('.kicad_pcb')) ?? ''))
  if (!/^\s*\(kicad_pcb\s/.test(board.toString('utf8'))) throw new Error('INVALID_KICAD_BOARD')
  const text = board.toString('utf8')
  const issues: PcbRuleIssue[] = []
  if (!/\(gr_rect\s+\(start\s+[-\d.]+\s+[-\d.]+\)\s+\(end\s+[-\d.]+\s+[-\d.]+\)[^\n]*?\(layer\s+"Edge\.Cuts"\)/.test(text)) issues.push({ code: 'MISSING_BOARD_OUTLINE', detail: 'No Edge.Cuts rectangle found' })
  return issues
}
