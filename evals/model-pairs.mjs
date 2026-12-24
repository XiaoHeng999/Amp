import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {inspectRun} from './agent-release.mjs'
import {fingerprint} from './native-duplicates.mjs'
import {digest} from './read-dataset.mjs'
import {save} from './recovery-suite.mjs'

export function readBatch(root,name,version) {
  const meta=JSON.parse(readFileSync(join(root,'summary.json')))
  const text=readFileSync(join(root,name+'.jsonl'),'utf8')
  if (meta.version!==version||digest(text)!==meta.sha256||!text) throw Error('INVALID_BATCH')
  const rows=text.trimEnd().split('\n').map(JSON.parse)
  if (rows.length!==meta.retained||new Set(rows.map(r=>r.key)).size!==rows.length||
      rows.some(r=>r.version!==version||!r.key)) throw Error('INVALID_ROWS')
  return rows
}

export function writeBatch(out,name,version,rows,stats) {
  const text=rows.map(r=>JSON.stringify(r)+'\n').join('')
  const summary={version,retained:rows.length,sha256:digest(text),...stats}
  mkdirSync(out)
  writeFileSync(join(out,name+'.jsonl'),text,{flag:'wx'})
  save(join(out,'summary.json'),summary)
  return summary
}

function identity({id,split,domain,provenance,initial}) {
  const tools=initial.tools.map(({inputSchema,...publicTool})=>publicTool)
  return fingerprint({id,split,domain,provenance,initial:{...initial,tools}})
}

export function pairFailures(failures,{rows,manifest}) {
  if (manifest.policy!=='scripted-direct') throw Error('EXPECTED_DIRECT')
  const index=new Map(rows.map(r=>[identity(r),r]))
  if (index.size!==rows.length) throw Error('AMBIGUOUS_REFERENCE')
  return failures.map(failure=>{
    const {key,source,id}=failure
    if (key!==fingerprint([source,id])) throw Error('INVALID_KEY')
    const ref=index.get(identity(failure))
    if (!ref?.passed) throw Error('NO_PASSING_REFERENCE '+id)
    const {policy,mode,sha256}=manifest
    const {decision,history,initial,score}=ref
    return {version:'amp.pair.v1',key,failure,reference:{policy,mode,sha256,decision,history,initial,score}}
  })
}

if (import.meta.main) {
  const [input,root,out]=process.argv.slice(2)
  const pairs=pairFailures(readBatch(input,'failures','amp.failure.v1'),inspectRun(root))
  console.log(writeBatch(out,'pairs','amp.pair.v1',pairs,{
    tasks:new Set(pairs.map(p=>identity(p.failure))).size,
    crossMode:pairs.filter(p=>p.failure.source.mode!==p.reference.mode).length}))
}
