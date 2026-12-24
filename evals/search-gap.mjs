import {readFileSync} from 'node:fs'
import {designChain} from './search-chain.mjs'
import {searchEnvironment} from './search-session.mjs'
import {play} from './search-baselines.mjs'
import {gapControl} from './gap-controls.mjs'
import {requireGap} from './control-gaps.mjs'
import {writeBatch} from './model-pairs.mjs'
import {fingerprint} from './native-duplicates.mjs'

const faults={
  tool:['find_similar','TOOL_UNAVAILABLE'],
  citation:['submit_answer','INVALID_ARGUMENT','citations']
}

export async function searchCase(report,seed,profile) {
  const kinds=profile==='both'?['tool','citation']:[profile]
  if (!kinds.every(k=>Object.hasOwn(faults,k))) throw Error('UNKNOWN_PROFILE')
  const patterns=kinds.map(k=>requireGap(report,'search',...faults[k]))
  const task=designChain(seed,2,false)
  const {instruction,docs,required,answer}=task
  const meta={domain:'search',id:'search-gap-'+seed,split:'dev',profile,seed,
    source:fingerprint(docs),patterns,gaps:fingerprint(report)}
  const create=()=>searchEnvironment(instruction,docs,required,answer,{mode:'full'})
  return gapControl(meta,create,({initial,step},retry)=>{
    let product
    play({initial,step(request) {
      if (request.args.field==='module') {
        product=request.args.subject
        if (retry&&kinds.includes('tool'))
          step({op:'call',name:'find_similar',args:{subject:product}})
      }
      if (retry&&kinds.includes('citation')&&request.name==='submit_answer') {
        const citations=[product,...request.args.citations.slice(1)]
        step({...request,args:{...request.args,citations}})
      }
      return step(request)
    }})
  },kinds.map(k=>faults[k][1]))
}

export async function generateSearch(report,out,start=93000) {
  const rows=[]
  for (const profile of ['tool','citation','both']) for (let i=0;i<3;i++)
    rows.push(await searchCase(report,start+rows.length,profile))
  if (new Set(rows.map(r=>r.source)).size!==rows.length) throw Error('DUPLICATE_SOURCE')
  return writeBatch(out,'controls','amp.gap.control.v1',rows,{trials:rows.length*3})
}
if (import.meta.main) {
  const [file,out,start='93000']=process.argv.slice(2)
  console.log(await generateSearch(JSON.parse(readFileSync(file)),out,Number(start)))
}
