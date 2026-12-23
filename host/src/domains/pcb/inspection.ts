import { createHash } from 'node:crypto'
import type { PcbProject } from './pcb-workflow.js'

// A small read-only S-expression reader. Keep nested fields scoped to their owner.
export interface Form { tag: string; args: string[]; children: Form[] }
export function parseBoard(source: string): Form {
  const tokens = /\s+|[()]|"(?:[^"\\]|\\.)*"|[^\s()"]+/gy
  const root: Form = { tag: '', args: [], children: [] }
  const stack = [root]
  for (let count = 0; tokens.lastIndex < source.length; count++) {
    const token = tokens.exec(source)?.[0]
    const parent = stack.at(-1)
    if (!parent || !token || count > 2000000) throw new Error('INVALID_PCB_EXPRESSION')
    if (!token.trim()) continue
    if (token === '(') {
      if (stack.length > 128) throw new Error('PCB_DEPTH_LIMIT')
      const node: Form = { tag: '', args: [], children: [] }
      parent.children.push(node)
      stack.push(node)
    } else if (token === ')') {
      if (!parent.tag || parent === root) throw new Error('INVALID_PCB_EXPRESSION')
      stack.pop()
    } else if (parent === root) throw new Error('INVALID_PCB_EXPRESSION')
    else if (!parent.tag) parent.tag = token
    else parent.args.push(token.startsWith('"') ? token.slice(1,-1).replace(/\\(["\\])/g, '$1') : token)
  }
  const board = root.children[0]
  if (stack.length !== 1 || root.children.length !== 1 || board?.tag !== 'kicad_pcb') throw new Error('INVALID_KICAD_BOARD')
  return board
}

export function field(node: Form, tag: string) {
  return node.children.find(child => child.tag === tag)?.args
}

export function coordinate(value?: string) {
  if (!value || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) || !Number.isFinite(Number(value))) throw new Error('INVALID_PCB_POSITION')
  return Number(value)
}

export function inspectPcb(project: Pick<PcbProject,'board'>) {
  const bytes = Buffer.from(project.board)
  if (bytes.length > 32 * 1024 * 1024) throw new Error('PCB_FILE_TOO_LARGE')
  const board = parseBoard(project.board)
  const version = field(board,'version')?.[0] ?? null
  const layers = board.children.find(c=>c.tag==='layers')?.children.map(layer=>({
    number:layer.tag,name:layer.args[0],type:layer.args[1],
  })) ?? []
  const nets = new Map<string, string>()
  for (const item of board.children.filter(c => c.tag === 'net')) {
    const [id, name] = item.args
    if (!id || name === undefined || nets.has(id)) throw new Error('INVALID_NET_TABLE')
    nets.set(id, name)
  }
  const footprints = board.children.filter(c => c.tag === 'footprint').map(fp => {
    const reference = fp.children.find(c => c.tag === 'property' && c.args[0] === 'Reference')?.args[1]
      ?? fp.children.find(c => c.tag === 'fp_text' && c.args[0] === 'reference')?.args[1]
    const [x,y,angle] = field(fp, 'at') ?? []
    const lock = field(fp, 'locked')
    if (lock?.length && !['yes','no'].includes(lock[0] ?? '')) throw new Error('INVALID_PCB_LOCK')
    const pads = fp.children.filter(c => c.tag === 'pad').map(pad => {
      const [id, label] = field(pad, 'net') ?? []
      const net = id === undefined ? null : nets.get(id)
      if (net === undefined || (label !== undefined && label !== net)) throw new Error('INVALID_PAD_NET')
      const at=field(pad,'at')
      return { number: pad.args[0], net: net || null,
        ...(at ? { localMm:[coordinate(at[0]),coordinate(at[1])] } : {}) }

    })
    return {
      reference: reference ?? null, footprint: fp.args[0], layer: field(fp,'layer')?.[0],
      id: field(fp,'uuid')?.[0] ?? field(fp,'tstamp')?.[0] ?? null,
      locked: fp.args.includes('locked') || (lock !== undefined && lock[0] !== 'no'),
      xMm: coordinate(x), yMm: coordinate(y), angleDeg: coordinate(angle ?? '0'), pads
    }
  })
  return { version,layers,networks:[...nets.values()].filter(Boolean),boardDigest: createHash('sha256').update(bytes).digest('hex'), footprints }
}

export function locateFootprint(report: ReturnType<typeof inspectPcb>, reference: string) {
  const matches = report.footprints.filter(fp => fp.reference === reference)
  return { status: matches.length === 1 ? 'found' : matches.length ? 'ambiguous' : 'not_found', matches }
}

export function inspectNetwork(report: ReturnType<typeof inspectPcb>, name: string) {
  const pads=report.footprints.flatMap(fp=>fp.pads.filter(p=>p.net===name).map(p=>({
    reference:fp.reference,id:fp.id,number:p.number,
  })))
  return {status:report.networks.includes(name)?'found':'not_found',name,pads}
}

export function modelReferences(board:string) {
  const root=parseBoard(board)
  return root.children.flatMap(node=>node.tag==='footprint'?node.children:[node])
    .filter(n=>n.tag==='model').flatMap(n=>n.args[0]?[n.args[0]]:[])
}
