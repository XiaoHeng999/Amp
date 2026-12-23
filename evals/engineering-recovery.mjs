import {execFileSync} from 'node:child_process'
import {copyFileSync,cpSync,existsSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'
import {digest} from './read-dataset.mjs'
import * as pcb from './pcb-workflow-tasks.mjs'
import * as blender from './blender-workflow-tasks.mjs'
import {execute as move} from './pcb-workflow.mjs'
import {execute as color} from './blender-workflow.mjs'
import {runSuite,save} from './recovery-suite.mjs'

const hash=file=>digest(readFileSync(file))
const script=name=>resolve(import.meta.dirname,'../scripts',name)
const read=file=>JSON.parse(readFileSync(file,'utf8'))

export function adapters({cli,python,binary}) {
  return [{
    domain:'pcb',profile:{read:'net',write:'edit'},
    prepare(dir,seed) {
      const fixtures=join(dir,'fixtures')
      execFileSync(process.env.PYTHON??'python3',[script('pcb/rule_cases.py'),fixtures,'--seed',String(seed)],{timeout:10000})
      const spec=pcb.scenarios(seed)[0]
      const src=join(fixtures,spec.variant)
      const original=readPcbProject(src,'demo').digest
      return folder=>{
        const input=join(folder,'input')
        cpSync(src,input,{recursive:true})
        const task=pcb.makeTask(spec,original)
        return {task,expected:pcb.oracle(spec,original),
          execute:call=>move(task,call,folder,true,{cli,python}),
          inspect() {
            const path=join(folder,'artifacts/pcb-v1')
            const published=existsSync(path)
            const preserved=readPcbProject(input,'demo').digest===original
            if (!published) return {published,preserved}
            const artifactDigest=readPcbProject(path,'demo').digest
            const after=read(join(folder,'after.json'))
            return {published,preserved,artifactDigest,valid:after.projectDigest===artifactDigest&&
              after.errors===0&&read(join(folder,'delta.json')).added.length===0}
          }}
      }
    }
  },{
    domain:'blender',profile:{read:'assets',write:'edit'},
    prepare(dir,seed) {
      const spec=blender.scenarios(seed).find(s=>s.code==='B02')
      save(join(dir,'cases.json'),[spec])
      execFileSync(binary,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1',
        '--python',script('blender/material_cases.py'),'--',dir],{timeout:30000})
      const src=join(dir,spec.id,'source.blend'),original=hash(src)
      return folder=>{
        const source=join(folder,'source.blend')
        copyFileSync(src,source)
        const task=blender.makeTask(spec,original)
        return {task,expected:blender.oracle(spec,task),
          execute:call=>color(binary,folder,task,call,{approved:true,reverse:false,external:false}),
          inspect() {
            const path=join(folder,'candidate.blend')
            const published=existsSync(path),preserved=hash(source)===original
            if (!published) return {published,preserved}
            const artifactDigest=hash(path)
            return {published,preserved,artifactDigest,valid:artifactDigest===read(join(folder,'receipt.json')).artifactDigest&&
              existsSync(join(folder,'after.json'))}
          }}
      }
    }
  }]
}
if (import.meta.main) {
  const [out,seed='42',count='1']=process.argv.slice(2)
  if (!out) throw Error('Usage: engineering-recovery.mjs NEW_DIR [SEED] [COUNT]')
  const result=await runSuite(adapters({cli:process.env.AMP_KICAD_CLI,python:process.env.AMP_PCB_PYTHON,
    binary:process.env.AMP_BLENDER_BIN}),out,Number(seed),Number(count))
  console.log(result)
  if (result.overall.total!==result.overall.passed) process.exitCode=1
}
