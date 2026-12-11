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
