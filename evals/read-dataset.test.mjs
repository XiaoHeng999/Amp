import assert from 'node:assert/strict'
import {test} from 'node:test'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {digest,pack} from './read-dataset.mjs'

function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'amp-read-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const json=(file,x)=>writeFileSync(join(root,file),JSON.stringify(x))
  for (const id of ['PCB-1','B-1']) {
    const pcb=id==='PCB-1',domain=pcb?'pcb':'blender'
    const dir=domain+'/'+id
    mkdirSync(join(root,dir,'private'),{recursive:true})
    json(domain+'/projects.json',[id])
    const names=pcb?'overview outline location pads network absent dependencies coverage':
      'scene localization materials ambiguity missing hierarchy spatial dependency'
    const map=value=>Object.fromEntries(names.split(' ').map(f=>[f,value]))
    const data=pcb?{version:'pcb.read.v1',id,seed:1,questions:map('read'),
      files:{'demo.kicad_pcb':digest('board'),'demo.kicad_pro':digest('config')}}:
      {version:'blender.read.v1',environment:{project_id:id,domain,seed:1,source_digest:digest('blend')},
        texture_digest:null,questions:names.split(' ').map(family=>({family,instruction:'read'}))}
    if (pcb) {
      mkdirSync(join(root,dir,'project'))
      writeFileSync(join(root,dir,'project/demo.kicad_pcb'),'board')
      writeFileSync(join(root,dir,'project/demo.kicad_pro'),'config')
    } else writeFileSync(join(root,dir,'source.blend'),'blend')
    json(dir+(pcb?'/task.json':'/project.json'),data)
    json(dir+'/private/answers.json',{[pcb?'taskDigest':'project_digest']:digest(JSON.stringify(data)),
      expected:{...map('secret'),...(!pcb?{spatial:[1,2,3]}:{})}})
  }
  const out=join(root,'dataset')
  return {root,out,json,build:()=>pack(join(root,'pcb'),join(root,'blender'),out)}
}

test('deterministic package with scoped tools, no private answers and exclusive output',t=>{
  const {out,build}=setup(t)
  const first=build()
  assert.equal(first.tasks,16)
  assert.throws(build,/EEXIST/)
  const data=readFileSync(join(out,'public/tasks.jsonl'),'utf8')
  assert.ok(!data.includes('secret'))
  assert.deepEqual(JSON.parse(data.split('\n')[2]).allowed_tools,['inspect_board','inspect_footprint'])
  rmSync(out,{recursive:true})
  assert.deepEqual(build(),first)
})

test('reject changed dependency, wrong binding and invalid index without partial output',t=>{
  const {root,out,json,build}=setup(t)
  const config=join(root,'pcb/PCB-1/project/demo.kicad_pro')
  writeFileSync(config,'changed')
  assert.throws(build,/SOURCE_MISMATCH/)
  writeFileSync(config,'config')
  json('blender/B-1/private/answers.json',{})
  assert.throws(build,/INVALID_BINDING/)
  json('pcb/projects.json',['PCB-1','PCB-1'])
  assert.throws(build,/INVALID_INDEX/)
  assert.ok(!existsSync(out))
})
