import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {scene,generateScenes} from './blender-layout.mjs'
import {structure} from './native-duplicates.mjs'

test('scene design is reproducible',()=>{
  assert.deepEqual(scene(42),scene(42))
  assert.throws(()=>scene(-1),/INVALID_SEED/)
})
test('three different meshes and hierarchies survive native material edits',
  {skip:!process.env.AMP_BLENDER_BIN},async t=>{
    const root=mkdtempSync(join(tmpdir(),'amp-shapes-'))
    t.after(()=>rmSync(root,{recursive:true,force:true}))
    const out=join(root,'suite')
    const rows=await generateScenes(out,42,3)
    const structures=new Set()
    for (const {id,layout} of rows) {
      const {history}=JSON.parse(readFileSync(join(out,id,'episode.json')))
      structures.add(structure({domain:'blender',direct:history}))
      const facts=history.find(e=>e.request.name==='inspect_object'&&e.request.op==='call').response
      assert.deepEqual(facts.world,layout.center)
      assert.equal(facts.parent,layout.parent?'支架':null)
    }
    assert.equal(structures.size,3)
    const check=`
import bpy, sys, os
for i in range(3):
    for folder in ["", "candidate"]:
        path=os.path.join(sys.argv[-1],"B02-"+str(42+i),folder,"source.blend")
        bpy.ops.wm.open_mainfile(filepath=path)
        scene=bpy.context.scene
        mesh=scene.objects["样件 "+str(42+i)].data
        assert len(mesh.vertices)==[8,64,482][i]
        assert len([o for o in scene.objects if o.name.startswith("邻件 ")])==i
`
    execFileSync(process.env.AMP_BLENDER_BIN,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1',
      '--python-expr',check,'--',out],{timeout:30000})
  })
