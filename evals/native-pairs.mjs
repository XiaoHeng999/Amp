import {checkProtocol,checkOutcome} from './native-protocol.mjs'
// Compare reopened semantic observations, since native files may include volatile metadata.
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {isDeepStrictEqual as equal} from 'node:util'
import {profiles} from './native-faults.mjs'

const read=(root,file)=>JSON.parse(readFileSync(join(root,file),'utf8'))
const requireMatch=(condition,code)=>{if (!condition) throw Error(code)}

export function checkEpisode(ep,row,expected) {
  const {history,score}=ep
  requireMatch(row.passed&&equal(score,row.score)&&score.published&&score.verified&&
    score.status==='passed'&&score.turns===history.length,'INVALID_SCORE')
  const errors=[]
  for (const [index,{turn,request,response}] of history.entries()) {
    requireMatch(turn===index+1&&response.done===(turn===history.length),'INVALID_ORDER')
    if (!response.ok) errors.push({turn,tool:request.name,code:response.code})
  }
  requireMatch(equal(errors.map(e=>e.code),expected),'UNEXPECTED_ERRORS')
  const verify=history.filter(e=>e.request.op==='call').at(-2),publish=history.at(-1)
  requireMatch(verify?.request.name==='verify_candidate'&&verify.response.ok&&
    publish.request.name==='publish_candidate'&&publish.response.ok&&
    [verify,publish].every(e=>e.request.op==='call'&&e.request.args.revision===score.revision),'INVALID_FINAL_CHECK')
  checkProtocol(history,row.domain)
  checkOutcome(history,row,verify.response)
  return {errors,result:verify.response}
}

export function pairRuns(direct,recovery) {
  const a=read(direct,'summary.json'),b=read(recovery,'summary.json')
  const profile=b.policy.slice('native-fault-'.length)
  requireMatch(a.policy==='scripted-direct'&&b.policy==='native-fault-'+profile&&
    Object.hasOwn(profiles,profile)&&a.mode===b.mode,'INVALID_POLICIES')
  const index=new Map(b.rows.map(row=>[row.id,row]))
  requireMatch(index.size>0&&index.size===a.rows.length&&index.size===b.rows.length,'UNPAIRED')
  return a.rows.map(row=>{
    const {id,domain,split,provenance}=row
    const other=index.get(id)
    requireMatch(/^[\w-]+$/.test(id)&&other&&index.delete(id)&&other.domain===domain&&
      other.split===split&&provenance&&equal(provenance,other.provenance),'UNPAIRED')
    const baseline=read(direct,id+'/episode.json'),retry=read(recovery,id+'/episode.json')
    const before=checkEpisode(baseline,row,[])
    const after=checkEpisode(retry,other,profiles[profile])
    requireMatch(equal(baseline.initial,retry.initial)&&equal(before.result,after.result),'RESULT_DRIFT')
    return {id,domain,split,provenance,profile,errors:after.errors,extraTurns:retry.score.turns-baseline.score.turns,
      initial:baseline.initial,direct:baseline.history,recovery:retry.history}
  })
}

if (import.meta.main) {
  const [direct,recovery,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: native-pairs.mjs DIRECT RECOVERY NEW_JSONL')
  const pairs=pairRuns(direct,recovery)
  writeFileSync(out,pairs.map(pair=>JSON.stringify(pair)+'\n').join(''),{flag:'wx'})
  console.log({pairs:pairs.length,errors:pairs.reduce((n,p)=>n+p.errors.length,0)})
}
