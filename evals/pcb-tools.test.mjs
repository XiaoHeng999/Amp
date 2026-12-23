import {test} from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {linkSync,writeFileSync} from 'node:fs'
import {workspaceTrial} from './workspace-trial.mjs'
import {dispatcherForRun} from '../host/dist/src/tools/dispatcher.js'
import {registerPcb} from '../host/dist/src/tools/pcb.js'
import {runPi} from '../host/dist/src/pi-runner.js'
import {getCurrentTools} from '../host/node_modules/@earendil-works/pi-ai/dist/index.js'
import {scripted} from './trial-fixtures.mjs'

const path='src/demo.kicad_pcb'
const scope={goal:'Inspect J1',target:'report.txt',after:0,readRoots:['src']}
function setup(dir,launch) {
  writeFileSync(join(dir,path),'(kicad_pcb (version 20240108) (net 1 "GND") (footprint "J" (layer "F.Cu") (at 0 1) (property "Reference" "J1") (pad "1" smd rect (net 1 "GND"))))')
  writeFileSync(join(dir,'src/demo.kicad_pro'),'{}')
  return launch([scope],[])[0]
}

test('PCB scope, strict schema, stale optional dependencies and linked files',()=>workspaceTrial(async({dir,launch,db})=>{
  const {runId}=setup(dir,launch)
  const dispatcher=dispatcherForRun(db,dir,runId)
  const board=registerPcb(dispatcher,'inspect_board')
  const fp=registerPcb(dispatcher,'inspect_footprint')
  const query=async (tool,args)=>JSON.parse((await tool.dispatch('test',args)).content)
  await assert.rejects(query(board,{path:'outside/demo.kicad_pcb'}),/OUTSIDE_PLAN/)
  await assert.rejects(query(board,{path,write:true}),/INVALID_TOOL_ARGUMENT/)
  await assert.rejects(query(fp,{path,reference:'J1'}),/INVALID_TOOL_ARGUMENT/)
  const {digest,drc}=await query(board,{path})
  assert.equal(drc,'not_run')
  const args={path,digest,reference:'J1'}
  assert.equal((await query(fp,args)).status,'found')
  writeFileSync(join(dir,'src/demo.kicad_dru'),'changed')
  await assert.rejects(query(fp,args),/STALE_PCB_SNAPSHOT/)
  linkSync(join(dir,path),join(dir,'src/other.kicad_pcb'))
  await assert.rejects(query(board,{path}),/INVALID_TARGET/)
}))

test('offline Pi routes PCB calls with digest through the authorized plan',()=>workspaceTrial(async({dir,db,launch})=>{
  process.env.AMP_PCB_READ='1'
  process.env.DEEPSEEK_API_KEY='offline'
  const {runId,taskId}=setup(dir,launch)
  const config={provider:'deepseek',model:'deepseek-flash',credentialRef:'DEEPSEEK_API_KEY',maxTurns:5}
  let i=0,digest
  const result=await runPi(db,dir,taskId,runId,'owner',config,(selected,context)=>{
    const previous=context.messages.findLast(m=>m.role==='toolResult')
    if(i) {
      assert.ok(!previous.isError)
      const data=JSON.parse(previous.content[0].text)
      if(i===1) digest=data.digest
      if(i===2) assert.equal(data.matches[0].pads[0].net,'GND')
      if(i===3) assert.equal(data.pads[0].reference,'J1')
    }
    const [name,args]=[['inspect_board',{path}],['inspect_footprint',{path,digest,reference:'J1'}],
      ['inspect_network',{path,digest,network:'GND'}],['propose_file',{path:'report.txt',content:'J1 GND'}]][i]
    assert.ok(getCurrentTools(context.messages).some(tool=>tool.name===name))
    return scripted(selected,i++,name,args)
  })
  assert.equal(result.status,'waiting')
  assert.equal(i,4)
}))
