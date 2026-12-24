// Policy input is restricted to public messages. The evaluator owns the session and output paths.
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {playGroup} from './pcb-group-baseline.mjs'
import {benchmark} from './agent-session.mjs'
import {playCode} from './code-baselines.mjs'
import {play as playSearch} from './search-baselines.mjs'
import {exportNative} from './native-session.mjs'
import {exportCode} from './code-session.mjs'
import {splits} from './agent-prompts.mjs'
import {save} from './recovery-suite.mjs'

export async function playNative({initial,step},recover=false,disclosed) {
  const {instruction,tools}=initial
  const shown=disclosed??new Set(tools.filter(t=>t.inputSchema).map(t=>t.name))
  async function call(name,args={},allowedError) {
    if (!shown.has(name)) {
      const schema=await step({op:'describe',name})
      if (!schema.ok||schema.done) throw Error(schema.code??'BUDGET')
      shown.add(name)
    }
    const result=await step({op:'call',name,args})
    if (!result.ok&&result.code!==allowedError) throw Error(result.code??'FAILED')
    return result
  }
  const pcb=tools.some(t=>t.name==='inspect_board')
  let action,args,bad
  if (pcb) {
    const board=await call('inspect_board',{stem:'demo'})
    const reference=board.references.find(r=>instruction.includes(r))
    const network=board.networks.find(n=>instruction.includes(n))
    await call('inspect_network',{network})
    const target=await call('inspect_footprint',{reference})
    const match=instruction.match(/\((-?[\d.]+),\s*(-?[\d.]+)\) mm/)
    args={reference,dxMm:Number(match[1]),dyMm:Number(match[2])}
    action='plan_footprint_move'
    if (recover) {
      const other=await call('inspect_footprint',{reference:board.references.find(r=>r!==reference)})
      bad={reference,dxMm:Number((other.matches[0].xMm-target.matches[0].xMm-1.05).toFixed(6)),dyMm:0}
    }
  } else {
    const object=instruction.match(/「([^」]+)」/)[1]
    const rgb=JSON.parse(instruction.match(/sRGB (\[[^\]]+\])/)[1])
    const slot=Number(instruction.match(/(?:第 |材质槽 )(\d+)/)[1])
    await call('inspect_scene')
    await call('inspect_dependencies')
    const info=await call('inspect_object',{name:object,mode:'exact'})
    const relative=instruction.match(/相对定位块偏移 (\[[^\]]+\])/)
    if (relative) {
      const offset=JSON.parse(relative[1])
      const meters=[...info.anchor.map((v,i)=>v+offset[i]),0]
      const {revision}=await call('plan_spatial_edit',{object,frame:'reference',meters})
      await call('simulate_approval',{revision})
      await call('execute_plan',{revision})
      const stage=await call('verify_candidate',{revision})
      if (stage.nextStage!=='material') throw Error('EXPECTED_MATERIAL_STAGE')
      await call('inspect_dependencies')
      await call('inspect_object',{name:object,mode:'exact'})
    }
    action='plan_material_edit'
    args={object,slot,rgb,space:'srgb'}
    bad={...args,rgb:[0,0,0]}
  }
  for (const attempt of recover?[bad,args]:[args]) {
    const {revision}=await call(action,attempt)
    await call('simulate_approval',{revision})
    const candidate=await call('execute_plan',{revision},attempt===bad?'PCB_NEW_VIOLATIONS':undefined)
    if (attempt===bad&&pcb) {
      if (!candidate.added?.some(f=>f.rule==='clearance')) throw Error('MISSING_CLEARANCE')
      continue
    }
    const verified=await call('verify_candidate',{revision},attempt===bad?'MATERIAL_MISMATCH':undefined)
    if (attempt===bad) {
      if (verified.ok) throw Error('UNDETECTED_WRONG_COLOR')
      continue
    }
    await call('publish_candidate',{revision})
  }
}

export async function runInteractive(base,out,{mode='progressive',recover=false,policy,policyName='custom',factory=benchmark,partitions=splits}={}) {
  mkdirSync(out)
  const rows=[]
  for (const split of partitions) {
    const suite=factory(base,split)
    for (const {id,domain,provenance} of suite.tasks()) {
      if (!/^[\w-]+$/.test(id)) throw Error('INVALID_ID')
      const dir=join(out,id)
      mkdirSync(dir)
      const row={split,id,domain,provenance,passed:false}
      rows.push(row)
      let env
      try {
        env=suite.create(id,{mode})
        const publicAPI={initial:structuredClone(env.initial),step:env.step}
        if (policy) await policy(publicAPI)
        else if (split==='groups') await playGroup(publicAPI)
        else if (domain==='search') playSearch(publicAPI)
        else if (domain==='code') playCode(publicAPI,recover)
        else await playNative(publicAPI,recover)
        if (env.evaluate().status==='passed') {
          if (domain==='code') exportCode(env,join(dir,'candidate'))
          if ((domain==='pcb'||domain==='blender')&&env.evaluate().decision!=='refused') exportNative(env,join(dir,'candidate'))
          row.passed=true
        }
      } catch(error) {row.error=String(error?.message??error).slice(0,180)}
      finally {
        if (env) {
          env.close()
          row.score=env.evaluate()
          save(join(dir,'episode.json'),{initial:env.initial,history:env.trace(),score:row.score})
        }
      }
    }
  }
  if (!rows.length) throw Error('NO_TASKS')
  const summarize=items=>({total:items.length,passed:items.filter(r=>r.passed).length,
    refused:items.filter(r=>r.passed&&r.score.decision==='refused').length,
    answered:items.filter(r=>r.passed&&r.domain==='search').length,
    delivered:items.filter(r=>r.passed&&r.domain!=='search'&&r.score.decision!=='refused').length,
    turns:items.reduce((n,r)=>n+(r.score?.turns??0),0)})
  const byDomain=Object.fromEntries([...Map.groupBy(rows,r=>r.domain)].map(([k,v])=>[k,summarize(v)]))
  const bySplit=Object.fromEntries([...Map.groupBy(rows,r=>r.split)].map(([k,v])=>[k,summarize(v)]))
  const report={mode,bySplit,policy:policy?policyName:recover?'scripted-recovery':'scripted-direct',
    overall:summarize(rows),byDomain,rows}
  save(join(out,'summary.json'),report)
  return report
}

if (import.meta.main) {
  const [root,out,mode='progressive',variant='direct']=process.argv.slice(2)
  if (!out||!['direct','recover'].includes(variant)||!['full','progressive'].includes(mode)) {
    throw Error('Usage: interactive-benchmark.mjs SPLIT_ROOT NEW_DIR [full|progressive] [direct|recover]')
  }
  const result=await runInteractive(root,out,{mode,recover:variant==='recover'})
  console.table(result.byDomain)
  if (result.overall.passed!==result.overall.total) process.exitCode=1
}
