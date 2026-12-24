import {execFileSync} from 'node:child_process'
import {mkdirSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {digest} from './read-dataset.mjs'
import {scene} from './blender-layout.mjs'
import {makeTask} from './blender-workflow-tasks.mjs'
import {openBlender} from './blender-session.mjs'
import {render,splits} from './agent-prompts.mjs'
import {save} from './recovery-suite.mjs'

export function design(items,removed,first=72000) {
  if (!Number.isSafeInteger(first)||first<0||new Set(removed).size!==removed.length||
      removed.length>18) throw Error('INVALID_REPLACEMENT_RANGE')
  return [...removed].sort().map((replaces,i)=>{
    const old=items.get(replaces)
    if (old?.domain!=='blender'||!splits.includes(old.split)) throw Error('UNSUPPORTED_REPLACEMENT')
    const spec=scene(first+i)
    // Vary neighbor count, parenting and target height independently of the fitted color.
    spec.layout.neighbors=1+i%3
    spec.layout.parent=Math.floor(i/3)%2===1
    spec.layout.center=[0,Math.floor(i/6),1+i%3]
    return {...spec,split:old.split,replaces}
  })
}

export function prepareScenes(root,items,removed,first) {
  const cases=design(items,removed,first)
  mkdirSync(root)
  save(join(root,'cases.json'),cases)
  if (cases.length) execFileSync(process.env.AMP_BLENDER_BIN,['-b','--factory-startup','--disable-autoexec',
    '--python-exit-code','1','--python',resolve(import.meta.dirname,'../scripts/blender/material_cases.py'),
    '--',resolve(root)],{timeout:60000,stdio:['ignore','ignore','pipe']})
  const entries=cases.map(spec=>{
    const dir=join(root,spec.id)
    const hash=digest(readFileSync(join(dir,'source.blend')))
    const task=makeTask(spec,hash)
    const id='replacement-'+spec.seed
    const entry={id,domain:'blender',task,files:{'source.blend':hash}}
    const {slot,rgb,space}=task.edit
    if (items.has(id)) throw Error('DUPLICATE_TASK_ID')
    const source={domain:'blender',split:spec.split,primary:hash,goal:[slot,rgb,space],instruction:render(entry,spec.split)}
    const provenance={replaces:spec.replaces,seed:spec.seed,layout:spec.layout,sourceDigest:hash}
    return {entry,source,provenance}
  })
  save(join(root,'index.json'),entries)
  return entries
}

export function balancedFactory(factory,root,entries) {
  const removed=new Set(entries.map(e=>e.provenance.replaces))
  return (base,split)=>{
    const suite=factory(base,split)
    const extra=entries.filter(e=>e.source.split===split)
    const original=suite.tasks()
    const kept=original.filter(t=>!removed.has(t.id))
    if (kept.length+extra.length!==original.length||
        extra.some(e=>!original.some(t=>t.id===e.provenance.replaces&&t.domain==='blender')))
      throw Error('UNBALANCED_SPLIT')
    return {
      tasks:()=>[...kept,...extra.map(({entry:{id,domain},provenance})=>({id,domain,provenance}))],
      create(id,options) {
        if (removed.has(id)) throw Error('QUARANTINED_TASK')
        const item=extra.find(e=>e.entry.id===id)
        if (!item) return suite.create(id,options)
        return openBlender(root,item,split,options,join(root,item.entry.task.id))
      }
    }
  }
}
