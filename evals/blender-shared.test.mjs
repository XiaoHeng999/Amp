import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {generateScenes} from './blender-layout.mjs'
import {verify} from './blender-workflow.mjs'

test('reject material leaks, face reassignment and non-target slot edits',()=>{
  const edit={object:'T',slot:1,rgb:[1,0,0]}
  const before={matches:['T'],missing:[],world:[0,0,0],faceSlots:[0,1],
    shared:{U:[['rim',[0,0,0]],['clay',[0,1,0]]]},
    materials:[{name:'rim',users:['T','U']},{name:'clay',users:['T','U'],rgb:[0,1,0]}]}
  const after=structuredClone(before)
  after.materials[1]={name:'copy',users:['T'],rgb:[1,0,0]}
  verify(edit,before,after)
  for (const change of [
    v=>v.shared.U[1][1].fill(1),v=>v.faceSlots.reverse(),v=>v.materials[0].name='wrong',
    v=>v.materials[1].users.push('U'),v=>v.materials[1].name='clay'
  ]) {
    const bad=structuredClone(after)
    change(bad)
    assert.throws(()=>verify(edit,before,bad),assert.AssertionError)
  }
})
test('native shared second slot isolated across three neighbors',{skip:!process.env.AMP_BLENDER_BIN},async t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-shared-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const out=join(root,'run')
  const [row]=await generateScenes(out,44,1,'shared')
  const {history}=JSON.parse(readFileSync(join(out,row.id,'episode.json')))
  const result=name=>history.find(e=>e.request.name===name&&e.request.op==='call').response
  assert.equal(result('inspect_object').materials[1].users.length,4)
  assert.equal(result('verify_candidate').materials[1].users.length,1)
})
