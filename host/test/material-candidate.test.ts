import { previewMaterialCandidate } from '../src/domains/blender/material-preview.js'
import { verifyMaterialCandidate } from '../src/domains/blender/material-verification.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createMaterialCandidate, planMaterialEdit, type MaterialEdit } from '../src/domains/blender/material-candidate.js'

function fixture(root:string): MaterialEdit {
  return {source:join(root,'scene.blend'),destination:join(root,'new.blend'),object:'杯子 A',
    slot:1,space:'srgb',rgb:[0.5,0,1]}
}

await test('17.22 approval binds snapshot, slot, color and destination', async t=>{
  const root=mkdtempSync(join(tmpdir(),'amp-bind-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const edit=fixture(root)
  writeFileSync(edit.source,'old')
  const plan=await planMaterialEdit(edit)
  assert.ok(Math.abs((plan.linear[0]??0)-0.21404114)<1e-7)
  for (const change of [{slot:0},{space:'linear' as const},{destination:join(root,'other.blend')}]) {
    await assert.rejects(createMaterialCandidate('missing',{...edit,...change},plan.fingerprint),/STALE_OR_UNAPPROVED_EDIT/)
  }
  await assert.rejects(planMaterialEdit({...edit,slot:-1}),/INVALID_MATERIAL_EDIT/)
  await assert.rejects(planMaterialEdit({...edit,rgb:[1,NaN,0]}),/INVALID_MATERIAL_EDIT/)
  await assert.rejects(planMaterialEdit({...edit,destination:edit.source}),/INVALID_SCENE_PATH/)
  writeFileSync(edit.source,'changed')
  await assert.rejects(createMaterialCandidate('missing',edit,plan.fingerprint),/STALE_OR_UNAPPROVED_EDIT/)
  assert.ok(!existsSync(edit.destination))
})

const binary=process.env.AMP_TEST_BLENDER
await test('17.22 edits a non-active slot on a shared mesh and repeats without new data',
  {skip:!binary && 'AMP_TEST_BLENDER unavailable'},async t=>{
    assert.ok(binary)
    const root=mkdtempSync(join(tmpdir(),'amp-slot-'))
    t.after(()=>rmSync(root,{recursive:true,force:true}))
    const edit=fixture(root)
    execFileSync(binary,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1','--python-expr',`
import bpy
a = bpy.context.object
a.name = "杯子 A"
a.data.materials.clear()
for name in ["Rim","Clay"]:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    a.data.materials.append(mat)
b = a.copy()
b.name = "Plate"
bpy.context.scene.collection.objects.link(b)
a.active_material_index = 0
bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(edit.source)})
`],{timeout:30000})
    const original=readFileSync(edit.source)
    const plan=await planMaterialEdit(edit)
    const result=await createMaterialCandidate(binary,edit,plan.fingerprint)
    assert.ok(!result.unchanged)
    assert.deepEqual(readFileSync(edit.source),original)
    await assert.rejects(createMaterialCandidate(binary,edit,plan.fingerprint),/DESTINATION_EXISTS/)
    const again={...edit,source:edit.destination,destination:join(root,'repeat.blend')}
    const repeat=await createMaterialCandidate(binary,again,(await planMaterialEdit(again)).fingerprint)
    assert.ok(repeat.unchanged)
    assert.equal(repeat.artifactDigest,result.artifactDigest)
    const pair={source:edit.source,...result}
    const preview=await previewMaterialCandidate(binary,pair)
    assert.equal(preview.temporaryCamera,false)
    assert.equal(preview.before.readUInt32BE(16),256)
    assert.equal(preview.after.readUInt32BE(16),256)
    assert.deepEqual(readFileSync(edit.source),original)
    const check={...plan,candidate:edit.destination}
    await assert.rejects(verifyMaterialCandidate(binary,{...check,linear:[1,1,1]}),/VERIFICATION_FAILED/)
    execFileSync(binary,['-b','--factory-startup','--disable-autoexec',edit.destination,
      '--python-exit-code','1','--python-expr',`
import bpy
bpy.data.objects["Plate"].material_slots[1].material.diffuse_color = (1,0,1,1)
bpy.ops.wm.save_as_mainfile(filepath=bpy.data.filepath)
`],{timeout:30000})
    await assert.rejects(verifyMaterialCandidate(binary,check),/VERIFICATION_FAILED/)
    await assert.rejects(previewMaterialCandidate(binary,pair),/STALE_PREVIEW/)
  })
