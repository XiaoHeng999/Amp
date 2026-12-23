import { createHash } from 'node:crypto'
import type {CheckKind,CheckRun} from './kicad.js'
import type {PcbProject} from './project.js'

function object(value:unknown):Record<string,unknown> {
  if (!value || typeof value!=='object' || Array.isArray(value)) throw new Error('INVALID_REPORT_OBJECT')
  return Object.fromEntries(Object.entries(value))
}
function text(value:unknown) {
  if (typeof value!=='string' || !value.trim()) throw new Error('INVALID_REPORT_TEXT')
  return value
}
function list(value:unknown):unknown[] {
  if (!Array.isArray(value)) throw new Error('INVALID_REPORT_LIST')
  return value
}

function finding(value:unknown,section:string,sheet:string|null,index:number) {
  const entry=object(value)
  const severity=text(entry.severity)
  if (!['error','warning','exclusion'].includes(severity)) throw new Error('INVALID_SEVERITY')
  const items=list(entry.items).map(item=>{
    const row=object(item)
    const pos=object(row.pos)
    if (typeof pos.x!=='number'||typeof pos.y!=='number'||!Number.isFinite(pos.x)||!Number.isFinite(pos.y)) {
      throw new Error('INVALID_REPORT_POSITION')
    }
    return {id:text(row.uuid),description:text(row.description),xMm:pos.x,yMm:pos.y,
      layer:typeof row.layer==='string'?row.layer:null}
  })
  return {section,sheet,index,rule:text(entry.type),description:text(entry.description),severity,items}
}
export type Finding=ReturnType<typeof finding>

export function parseRuleReport(kind:CheckKind,raw:string) {
  const data=object(JSON.parse(raw))
  const included=list(data.included_severities).map(text).sort()
  if (data.$schema!=='https://schemas.kicad.org/'+kind+'.v1.json'|| data.coordinate_units!=='mm' ||
      !included.includes('error') || !included.includes('warning')) throw new Error('INCOMPLETE_REPORT')
  const findings:Finding[]=[]
  if (kind==='drc') {
    for(const section of ['violations','unconnected_items','schematic_parity']) {
      list(data[section]).forEach((value,index)=>findings.push(finding(value,section,null,index)))
    }
  } else {
    const sheets=list(data.sheets)
    if (!sheets.length) throw new Error('EMPTY_ERC_REPORT')
    for (const item of sheets) {
      const sheet=object(item)
      const path=text(sheet.uuid_path)
      list(sheet.violations).forEach((value,index)=>findings.push(finding(value,'violations',path,index)))
    }
  }
  return {kind,version:text(data.kicad_version),source:text(data.source),included,findings,
    errors:findings.filter(f=>f.severity==='error').length,
    warnings:findings.filter(f=>f.severity==='warning').length,
    status:findings.length?'violations':'clean',reportDigest:createHash('sha256').update(raw).digest('hex')}
}

export function summarizeCheck(run:CheckRun,project:PcbProject) {
  if (run.status!=='completed'||run.exitCode!==0||!run.raw) throw new Error('CHECK_NOT_COMPLETED')
  const report=parseRuleReport(run.kind,run.raw)
  if (report.source!==project.stem+(run.kind==='drc'?'.kicad_pcb':'.kicad_sch') ||
      run.projectDigest!==project.digest) throw new Error('WRONG_PROJECT_REPORT')
  const rules=project.manifest.filter(e=>!e.path.endsWith('.kicad_pcb')&&!e.path.endsWith('.kicad_sch'))
  return {...report,projectDigest:project.digest,rulesDigest:createHash('sha256').update(JSON.stringify(rules)).digest('hex')}
}

type Summary=ReturnType<typeof summarizeCheck>
function identity(f:Finding) {
  const ids=f.items.map(i=>i.id).sort()
  return JSON.stringify([f.rule,f.section,f.sheet,f.severity,ids,ids.length?null:f.description])
}

// Multiset matching preserves the count of repeated findings on one pair of pads.
export function compareChecks(before:Summary,after:Summary) {
  if (before.kind!==after.kind || before.version!==after.version || before.source!==after.source ||
      before.rulesDigest!==after.rulesDigest || JSON.stringify(before.included)!==JSON.stringify(after.included)) {
    throw new Error('INCOMPATIBLE_CHECKS')
  }
  const pending=new Map<string,Finding[]>()
  for (const f of before.findings) {
    const key=identity(f)
    const bucket=pending.get(key)??[]
    bucket.push(f)
    pending.set(key,bucket)
  }
  const added:Finding[]=[],persistent:Finding[]=[]
  for (const f of after.findings) {
    if (pending.get(identity(f))?.pop()) persistent.push(f)
    else added.push(f)
  }
  return {added,persistent,resolved:[...pending.values()].flat()}
}
