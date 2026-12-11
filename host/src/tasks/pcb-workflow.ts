import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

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
    if (model && !model.startsWith('$') && !model.startsWith('/') && !model.split(/[\\/]/).includes('..') && existsSync(join(root, model))) files.push(model)
  }
  return { root, stem, board, files }
}
