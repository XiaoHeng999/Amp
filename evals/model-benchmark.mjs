import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {modelClient} from './model-client.mjs'
import {playModel} from './model-policy.mjs'
import {runInteractive} from './interactive-benchmark.mjs'
import {benchmark} from './agent-session.mjs'
import {balancedFactory} from './blender-replacements.mjs'
import {exportDataset} from './agent-dataset.mjs'
import {render} from './episode-report.mjs'
import {save} from './recovery-suite.mjs'
import {splits} from './agent-prompts.mjs'

const read=file=>JSON.parse(readFileSync(file,'utf8'))
export function configure({name,model,baseURL,keyEnv,timeoutMs,maxTokens,toolChoice='auto',disclosure='catalog',stopRejectedLoops=false}) {
  if (typeof stopRejectedLoops!=='boolean') throw Error('INVALID_LOOP_CONFIG')
  if (!['preview','catalog'].includes(disclosure)) throw Error('INVALID_DISCLOSURE')
  if (typeof name!=='string'||!/^\w[\w-]*$/.test(name)) throw Error('INVALID_MODEL_NAME')
  const apiKey=keyEnv?process.env[keyEnv]:undefined
  if (keyEnv&&!apiKey) throw Error('MISSING_MODEL_KEY')
  return {name,model,toolChoice,disclosure,stopRejectedLoops,complete:modelClient({model,baseURL,apiKey,timeoutMs,maxTokens,toolChoice})}
}

export async function compareModels(config,out) {
  const {base,groups,composite,scenes,ids,models,modes=['progressive']}=config
  if (!models?.length||new Set(models.map(m=>m.name)).size!==models.length||
      !modes.length||modes.some(m=>!['progressive','full'].includes(m))||new Set(modes).size!==modes.length)
    throw Error('INVALID_EXPERIMENT')
  const clients=models.map(configure)
  const factory=scenes?balancedFactory(benchmark,scenes,read(join(scenes,'index.json'))):benchmark
  const suites=new Map()
  const selected=new Set()
  if (ids!=='all'&&(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length)) throw Error('INVALID_SELECTION')
  for (const split of [...splits,'groups','composite']) {
    const root=split==='groups'?groups:split==='composite'?composite:base
    if (!root) continue
    const suite=factory(root,split)
    const tasks=suite.tasks().filter(t=>ids==='all'||ids.includes(t.id))
    for (const {id} of tasks) {
      if (selected.has(id)) throw Error('DUPLICATE_TASK_ID')
      selected.add(id)
    }
    if (tasks.length) suites.set(split,{tasks:()=>tasks,create:suite.create})
  }
  if (!selected.size||ids!=='all'&&selected.size!==ids.length) throw Error('UNKNOWN_SELECTION')
  mkdirSync(out)
  save(join(out,'selection.json'),[...selected])
  const results=[]
  for (const {name,model,complete,toolChoice,disclosure,stopRejectedLoops} of clients) for (const mode of modes) {
    const dir=join(out,name+'-'+mode),partitions=[...suites.keys()]
    const owners=new WeakMap(),stats=new Map()
    const report=await runInteractive(base,dir,{mode,partitions,policyName:name,
      factory:(_,split)=>{
        const suite=suites.get(split)
        return {tasks:suite.tasks,create(id,opts){
          const env=suite.create(id,opts)
          owners.set(env.step,id)
          return env
        }}
      },
      policy:async api=>{
        const usage=[]
        stats.set(owners.get(api.step),usage)
        await playModel(api,complete,usage,{disclosure,stopRejectedLoops})
      }})
    const manifest=exportDataset(dir,join(dir,'episodes.jsonl'))
    save(join(dir,'manifest.json'),{...manifest,version:'amp.agent.episode.v1',partitions,mode,policy:name})
    writeFileSync(join(dir,'index.html'),render(dir),{flag:'wx'})
    const cases=report.rows.map(r=>({id:r.id,domain:r.domain,passed:r.passed,
      status:r.score?.status??'setup_error',error:r.error??null,usage:stats.get(r.id)??[]}))
    save(join(dir,'inference.json'),{name,model,mode,toolChoice,disclosure,stopRejectedLoops,cases})
    const usage=cases.flatMap(r=>r.usage)
    const sum=k=>usage.length&&usage.every(x=>x[k]!==null)?usage.reduce((n,x)=>n+x[k],0):null
    results.push({name,model,mode,toolChoice,disclosure,stopRejectedLoops,...report.overall,errors:cases.filter(r=>r.error).length,
      responses:usage.length,promptTokens:sum('prompt'),completionTokens:sum('completion'),latencyMs:sum('latencyMs'),
      byDomain:report.byDomain})
  }
  save(join(out,'comparison.json'),results)
  return results
}

if (import.meta.main) {
  const [file,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: model-benchmark.mjs CONFIG_JSON NEW_DIR')
  const results=await compareModels(read(file),out)
  console.table(results.map(({byDomain,...r})=>r))
  if (results.some(r=>r.errors)) process.exitCode=1
}
