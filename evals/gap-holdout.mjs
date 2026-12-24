import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {loadControls,gapVersion} from './gap-session.mjs'
import {fingerprint} from './native-duplicates.mjs'
import {writeBatch} from './model-pairs.mjs'
import {buildGaps} from './gap-build.mjs'

function signature(row) {
  const find=name=>row.trials[0].history.find(h=>h.request.name===name)
  switch (row.domain) {
    case 'search': return find('find_latest').request.args.subject
    case 'code': return find('run_tests').response.rows.map(r=>[r.input,r.expected])
    case 'pcb': {
      const {xMm,yMm}=find('inspect_footprint').response.matches[0]
      return [xMm,yMm]
    }
    case 'blender': {
      const {anchor,table}=find('inspect_object').response
      return [...anchor,...table].map(x=>Math.round(x*1e6))
    }
    default: throw Error('INVALID_DOMAIN')
  }
}

export function separate(rows,prior) {
  if (!prior.length||!rows.length) throw Error('EMPTY_COMPARISON')
  const seen=new Set()
  function add(row,check) {
    const source=row.source??row.provenance.sourceDigest
    assert.ok(source,'MISSING_SOURCE')
    const keys=[fingerprint([row.domain,source]),fingerprint([row.domain,signature(row)])]
    if (check&&keys.some(k=>seen.has(k))) throw Error('SOURCE_OVERLAP '+row.id)
    for (const k of keys) seen.add(k)
  }
  for (const row of prior) add(row,false)
  return rows.map(row=>{
    add(row,true)
    const {version,key,initial,failedTurn,trials,...info}=row
    const meta={...info,split:'holdout'}
    return {version,key:fingerprint(meta),...meta,initial,failedTurn,trials}
  })
}

export function qualify(root,out,baselines) {
  const {tasks,dataset}=loadControls(join(root,'dataset'))
  const audit=JSON.parse(readFileSync(join(root,'audit.json')))
  assert.equal(audit.version,'amp.gap.audit.v1')
  assert.equal(audit.dataset,dataset,'AUDIT_CHANGED')
  const prior=baselines.map(loadControls)
  const rows=separate(tasks,prior.flatMap(b=>b.tasks))
  return writeBatch(out,'controls',gapVersion,rows,{trials:rows.length*3,parent:dataset,
    compared:prior.map(b=>b.dataset),domains:audit.domains})
}

export async function buildFresh(file,base,root,out,baselines) {
  const {version,first}=JSON.parse(readFileSync(join(base,'sources.json')))
  assert.equal(version,'amp.gap.sources.v1')
  await buildGaps(JSON.parse(readFileSync(file)),base,join(base,'scenes'),root,
    {searchStart:first,pcbSeed:7,pcbCount:1})
  return qualify(root,out,baselines)
}

if (import.meta.main) {
  const [action,...args]=process.argv.slice(2)
  if (action==='build') {
    const [file,base,root,out,...prior]=args
    console.log(await buildFresh(file,base,root,out,prior))
  } else if (action==='check') {
    const [root,out,...prior]=args
    console.log(qualify(root,out,prior))
  } else throw Error('EXPECTED_BUILD_OR_CHECK')
}
