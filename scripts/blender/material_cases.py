"""Generate trusted, self-contained Blender edit fixtures in a fresh suite directory."""

import json
import sys
from pathlib import Path

import bpy

root = Path(sys.argv[-1])
cases = json.loads((root / "cases.json").read_text(encoding="utf-8"))
for case in cases:
    bpy.ops.wm.read_factory_settings(use_empty=False)
    scene = bpy.context.scene
    cube = bpy.context.object
    layout = case.get("layout")
    if layout:
        bpy.data.objects.remove(cube, do_unlink=True)
        primitives = {
            "box": bpy.ops.mesh.primitive_cube_add,
            "column": bpy.ops.mesh.primitive_cylinder_add,
            "sphere": bpy.ops.mesh.primitive_uv_sphere_add,
        }
        primitives[layout["shape"]]()
        cube = bpy.context.object
        cube.location = layout["center"]
        if layout["parent"]:
            parent = bpy.data.objects.new("支架", None)
            scene.collection.objects.link(parent)
            cube.parent = parent
        for i in range(layout["neighbors"]):
            bpy.ops.mesh.primitive_cube_add(size=0.7, location=(-3, i * 2, 0))
            bpy.context.object.name = f"邻件 {i}"
        bpy.context.view_layer.objects.active = cube
    cube.name = case["object"]
    cube.data.materials.clear()
    clay = bpy.data.materials.new("Ceramic")
    clay.use_nodes = True
    shader = clay.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (0.9, 0.15, 0.05, 1)
    clay.diffuse_color = (0.9, 0.15, 0.05, 1)
    family = case["family"]
    if family == "E03":
        rim = bpy.data.materials.new("Rim")
        rim.use_nodes = True
        cube.data.materials.append(rim)
    cube.data.materials.append(clay)
    for polygon in cube.data.polygons:
        polygon.material_index = case["slot"]
    cube.active_material_index = 0
    if family in ("E02", "E04"):
        other = cube.copy()
        other.name = "保护对象"
        if family == "E02":
            other.data = cube.data.copy()
        scene.collection.objects.link(other)
        other.location.x = 2.5
    if case.get("sharedUsers"):
        for polygon in cube.data.polygons:
            polygon.material_index = polygon.index % 2
        for i in range(case["sharedUsers"]):
            other = cube.copy()
            other.data = cube.data.copy()
            other.name = f"共享对象 {i}"
            scene.collection.objects.link(other)
            other.location.x += 3 * (i + 1)
    if family == "B04":
        other = cube.copy()
        other.name = cube.name + " 备份"
        scene.collection.objects.link(other)
    if family == "B07":
        node = clay.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = bpy.data.images.new("RequiredTexture", width=1, height=1)
        node.image.source = "FILE"
        node.image.filepath = "//missing.png"
    if family == "E05":
        noise = clay.node_tree.nodes.new("ShaderNodeTexNoise")
        clay.node_tree.links.new(noise.outputs["Color"], shader.inputs["Base Color"])
    if family == "E03":
        bpy.data.objects.remove(scene.camera, do_unlink=True)
    cube.rotation_euler.z = (case["seed"] % 10) / 20
    folder = root / case["id"]
    folder.mkdir()
    bpy.ops.wm.save_as_mainfile(filepath=str(folder / "source.blend"))
    if family == "E08":
        cube.location.y += 1
        bpy.ops.wm.save_as_mainfile(filepath=str(folder / "external.blend"))
