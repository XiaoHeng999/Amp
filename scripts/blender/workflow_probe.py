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
if len(matches) == 1:
    obj = scene.objects[matches[0]]
    facts["parent"] = obj.parent.name if obj.parent else None
    facts["world"] = [round(x, 6) for x in obj.matrix_world.translation]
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
    if "保护对象" in scene.objects:
        mat = scene.objects["保护对象"].material_slots[0].material
        facts["protected"] = [
            mat.name,
            list(mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value[:3]),
        ]
Path(output).write_text(json.dumps(facts, ensure_ascii=False), encoding="utf-8")
