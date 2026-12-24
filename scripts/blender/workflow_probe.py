"""Read a locally generated fixture in a fresh Blender process."""

import json
import sys
from pathlib import Path

import bpy

query, mode, output = sys.argv[-3:]
scene = bpy.context.scene
matches = sorted(
    o.name for o in scene.objects if (o.name == query if mode == "exact" else query in o.name)
)
missing = sorted(
    image.name
    for image in bpy.data.images
    if image.source == "FILE"
    and image.filepath
    and not image.packed_file
    and not Path(bpy.path.abspath(image.filepath)).is_file()
)
facts = {"matches": matches, "missing": missing}
facts["objects"] = sorted((o.name, o.type) for o in scene.objects)
if len(matches) == 1:
    obj = scene.objects[matches[0]]
    facts["parent"] = obj.parent.name if obj.parent else None
    facts["world"] = [round(x, 6) for x in obj.matrix_world.translation]
    if obj.parent and obj.name == "杯子":
        facts["parentMatrix"] = [list(row) for row in obj.parent.matrix_world]
        facts["local"] = list(obj.location)
    if "桌面" in scene.objects and obj.name == "杯子":
        desk = scene.objects["桌面"]
        rotation = desk.matrix_world.to_quaternion().inverted()
        if "定位块" in scene.objects:
            marker = scene.objects["定位块"].matrix_world.translation
            facts["anchor"] = list(rotation @ (marker - desk.matrix_world.translation))[:2]
        points = [
            rotation @ (obj.matrix_world @ v.co - desk.matrix_world.translation)
            for v in obj.data.vertices
        ]
        facts["table"] = [
            (min(p[i] for p in points) + max(p[i] for p in points)) / 2 for i in (0, 1)
        ] + [min(p.z for p in points) - desk.dimensions.z / 2]
    facts["materials"] = [
        {
            "name": slot.material.name,
            "users": sorted(
                o.name
                for o in scene.objects
                if any(s.material == slot.material for s in o.material_slots)
            ),
            "rgb": list(
                slot.material.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value[:3]
            ),
        }
        for slot in obj.material_slots
    ]
    if "共享对象 0" in scene.objects:
        facts["faceSlots"] = [p.material_index for p in obj.data.polygons]
        facts["shared"] = {
            other.name: [
                [s.material.name, list(s.material.node_tree.nodes["Principled BSDF"]
                                       .inputs["Base Color"].default_value[:3])]
                for s in other.material_slots
            ]
            for other in scene.objects if other.name.startswith("共享对象 ")
        }
    if "保护对象" in scene.objects:
        mat = scene.objects["保护对象"].material_slots[0].material
        facts["protected"] = [
            mat.name,
            list(mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value[:3]),
        ]
Path(output).write_text(json.dumps(facts, ensure_ascii=False), encoding="utf-8")
