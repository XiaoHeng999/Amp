"""Independent acceptance checks specific to the procedural E01–E08 fixtures."""

import json
import sys
from pathlib import Path

import bpy

folder = Path(sys.argv[-1])
task = json.loads((folder / "task.json").read_text(encoding="utf-8"))
scene = bpy.context.scene
obj = scene.objects[task["object"]]
material = obj.material_slots[task["slot"]].material
bsdf = material.node_tree.nodes["Principled BSDF"]
rgb = bsdf.inputs["Base Color"].default_value[:3]
expected = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in task["rgb"]]
if any(abs(x - y) > 1e-6 for x, y in zip(rgb, expected, strict=True)):
    raise ValueError("WRONG_TARGET_RGB")
if task["id"].startswith("E03-"):
    if obj.active_material_index != 0 or obj.material_slots[0].material.name != "Rim":
        raise ValueError("OTHER_SLOT_CHANGED")
if task["id"].startswith(("E02-", "E04-")):
    other = scene.objects["保护对象"]
    other_mat = other.material_slots[0].material
    if other_mat.name != "Ceramic" or other_mat == material:
        raise ValueError("SHARED_MATERIAL_CHANGED")
    if (obj.data == other.data) != task["id"].startswith("E04-"):
        raise ValueError("MESH_RELATION_CHANGED")


def pixels(name: str) -> list[float]:
    image = bpy.data.images.load(str(folder / name), check_existing=False)
    if tuple(image.size) != (256, 256):
        raise ValueError("INVALID_PREVIEW")
    return list(image.pixels)


before = pixels("before.png")
after = pixels("after.png")
changed = sum(
    any(abs(before[i + c] - after[i + c]) > 0.01 for c in range(3))
    for i in range(0, len(before), 4)
)
if changed == 0:
    raise ValueError("NO_VISIBLE_COLOR_CHANGE")
(folder / "evidence.json").write_text(
    json.dumps({"linear_rgb": rgb, "changed_pixels": changed}), encoding="utf-8"
)
