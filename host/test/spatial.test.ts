import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {transformScript} from '../src/domains/blender/spatial-transform.js'

const binary = process.env.AMP_TEST_BLENDER
const options = {skip: !binary && 'AMP_TEST_BLENDER unavailable'}
function run(script:string) {
  assert.ok(binary)
  execFileSync(binary,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1',
    '--python-expr',transformScript + script],{timeout:30000})
}

await test('17.23 world/local/reference axes, parent transform, units and pivot', options,()=>{
  run(`
o = bpy.context.object
s = bpy.context.scene
s.unit_settings.system = "METRIC"
s.unit_settings.scale_length = 0.01
parent = bpy.data.objects.new("Frame",None)
s.collection.objects.link(parent)
parent.location = (3,4,1)
parent.rotation_euler.z = math.pi/2
parent.scale = (2,2,2)
o.parent = parent
bpy.context.view_layer.update()
transform(o,dict(op="move",frame="reference",reference="Frame",meters=[0.1,0,0]))
assert (o.matrix_world.translation-Vector((3,14,1))).length<1e-5
transform(o,dict(op="rotate",frame="world",degrees=90,axis="Z"))
transform(o,dict(op="scale",frame="local",factors=[2,1,1]))
assert (o.matrix_world.translation-Vector((3,14,1))).length<1e-5
assert (o.matrix_world.to_scale()-Vector((4,2,2))).length<1e-5
transform(o,dict(op="move",frame="local",meters=[0.05,0,0]))
assert (o.matrix_world.translation-Vector((-2,14,1))).length<1e-5
`)
})

import {surfaceScript} from '../src/domains/blender/spatial-surface.js'

const table = `
o = bpy.context.object
o.scale = (0.2,0.2,0.2)
bpy.context.scene.unit_settings.system = "METRIC"
bpy.ops.mesh.primitive_cube_add(location=(2,3,0))
desk = bpy.context.object
desk.scale = (2,1,0.1)
desk.rotation_euler.z = math.pi/2
bpy.context.view_layer.update()
place(o,desk)
`
await test('17.23 surface contact, gap, penetration and uncertain support',options,()=>{
  run(surfaceScript+table+`
def status():
    return surface_info(o,desk,1e-5)["state"]
assert status()=="contact"
for z, expected in [(0.4,"floating"),(0.25,"penetrating"),(-1,"undetermined")]:
    o.location.z=z
    bpy.context.view_layer.update()
    assert status()==expected
o.location=(5,3,0.3)
bpy.context.view_layer.update()
assert status()=="undetermined"
desk.modifiers.new("Bevel","BEVEL")
bpy.context.view_layer.update()
try:
    tabletop(desk)
except ValueError as error:
    assert str(error)=="UNSUPPORTED_SURFACE"
else:
    raise RuntimeError("curved surface accepted")
`)
})

import {alignmentScript} from '../src/domains/blender/spatial-surface.js'

await test('17.23 reference-axis center alignment and metric separation',options,()=>{
  run(surfaceScript+alignmentScript+table+`
transform(o,dict(op="move",frame="reference",reference=desk.name,meters=[0.1,0.2,0]))
align(o,desk,"Y")
info = relation(o,desk)
assert abs(info["offsetMeters"][0]-0.1)<1e-5
assert abs(info["planarMeters"]-0.1)<1e-5
assert abs(info["distanceMeters"]-math.sqrt(0.1))<1e-5
assert surface_info(o,desk,1e-5)["state"]=="contact"
align(o,desk,"XY")
assert relation(o,desk)["planarMeters"]<1e-5
`)
})

import {cameraScript} from '../src/domains/blender/spatial-camera.js'

await test('17.23 camera projection rejects clipping, off-screen and foreground occlusion',options,()=>{
  run(surfaceScript+cameraScript+table+`
camera = bpy.context.scene.camera
camera.location=(2,3,6)
camera.rotation_euler=(0,0,0)
bpy.context.view_layer.update()
for mode in ("ORTHO","PERSP"):
    camera.data.type=mode
    assert visibility(o,camera)["state"]=="visible", visibility(o,camera)
    camera.data.clip_end=2
    assert visibility(o,camera)["state"]=="outside_frame", visibility(o,camera)
    camera.data.clip_end=100
bpy.ops.mesh.primitive_cube_add(location=(2,3,3))
assert visibility(o,camera)["state"]=="occluded", visibility(o,camera)
o.location.x+=20
bpy.context.view_layer.update()
assert visibility(o,camera)["state"]=="outside_frame", visibility(o,camera)
`)
})
