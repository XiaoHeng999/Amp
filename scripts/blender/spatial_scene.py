"""Self-contained tabletop fixtures for the spatial benchmark. Run inside Blender."""

import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

folder = Path(sys.argv[-1])
spec = json.loads((folder / "layout.json").read_text(encoding="utf-8"))
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"
scene.unit_settings.scale_length = 1
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete()


def finish(name: str, rgb: tuple[float, float, float]) -> None:
    obj = bpy.context.object
    obj.name = name
    mat = bpy.data.materials.new(name + " Material")
    mat.use_nodes = True
    mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*rgb, 1)
    obj.data.materials.append(mat)


# Hollow ceramic cup. The ring handle is joined to the rigid mesh without modifiers.
rings = [(0.043, -0.06), (0.046, 0.06), (0.041, 0.06), (0.038, -0.052)]
verts = [
    (radius * math.cos(i * math.tau / 48), radius * math.sin(i * math.tau / 48), height)
    for radius, height in rings
    for i in range(48)
]
faces = [
    (j + i, j + (i + 1) % 48, j + 48 + (i + 1) % 48, j + 48 + i)
    for j in (0, 48, 96)
    for i in range(48)
]
mesh = bpy.data.meshes.new("Ceramic")
mesh.from_pydata(verts, [], faces + [tuple(reversed(range(48))), tuple(range(144, 192))])
cup = bpy.data.objects.new("杯子", mesh)
scene.collection.objects.link(cup)
bpy.ops.mesh.primitive_torus_add(
    major_segments=48,
    minor_segments=12,
    major_radius=0.027,
    minor_radius=0.005,
    location=(0.049, 0, 0),
    rotation=(math.pi / 2, 0, 0),
)
cup.select_set(True)
bpy.context.view_layer.objects.active = cup
bpy.ops.object.join()
finish("杯子", (0.025, 0.25, 0.65))
cup.location = (-0.22, -0.1, 0.1)
bpy.ops.object.select_all(action="DESELECT")
parent = bpy.data.objects.new("父级", None)
scene.collection.objects.link(parent)
parent.rotation_euler.z = spec.get("parentAngle", math.pi / 2)
parent.location = spec.get("parentCenter", (0.06, -0.04, 0))
cup.parent = parent
bpy.ops.mesh.primitive_cube_add(location=spec["center"], scale=(0.46, 0.34, 0.04))
desk = bpy.context.object
desk.rotation_euler.z = spec["angle"]
finish("桌面", (0.55, 0.32, 0.16))
if "anchor" in spec:
    offset = Vector((*spec["anchor"], 0.07))
    position = desk.location + desk.rotation_euler.to_matrix() @ offset
    bpy.ops.mesh.primitive_cube_add(size=0.06, location=position)
    finish("定位块", (0.8, 0.3, 0.1))
if spec.get("protectMaterial"):
    bpy.ops.mesh.primitive_cube_add(size=0.05, location=(-0.6, 0, 0.1))
    protected = bpy.context.object
    protected.name = "保护对象"
    protected.data.materials.append(cup.data.materials[0])
bpy.ops.object.camera_add(location=(0.6, -1, 1.25))
camera = bpy.context.object
camera.name = "主相机"
camera.rotation_euler = (Vector((0, 0, 0.06)) - camera.location).to_track_quat("-Z", "Y").to_euler()
camera.data.type = "ORTHO"
camera.data.ortho_scale = 1.32
scene.camera = camera
bpy.ops.object.light_add(type="AREA", location=(0.2, -0.4, 1.8))
bpy.context.object.data.energy = 70
bpy.context.object.data.size = 1.2
bpy.ops.wm.save_as_mainfile(filepath=str(folder / "source.blend"))
