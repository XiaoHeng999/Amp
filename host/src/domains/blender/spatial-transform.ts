// Executed only inside Blender. The Host appends fixed modules, never user expressions.
export const transformScript = `
import bpy, math
from mathutils import Matrix, Vector

def require(condition, code):
    if not condition:
        raise ValueError(code)

def lookup(name):
    found = [o for o in bpy.context.scene.objects if o.name_full == name]
    require(len(found) == 1, "TARGET_NOT_FOUND")
    return found[0]

def meters_per_unit():
    units = bpy.context.scene.unit_settings
    require(units.system in ("METRIC","IMPERIAL") and units.scale_length > 0, "UNDEFINED_UNITS")
    return units.scale_length

def basis(obj):
    axes = obj.matrix_world.to_3x3().normalized()
    require(abs(axes.determinant()-1) < 1e-5, "UNSUPPORTED_FRAME")
    return axes

def frame(obj, step):
    if step["frame"] == "world":
        return Matrix.Identity(3)
    if step["frame"] == "local":
        return basis(obj)
    require(step["frame"] == "reference", "AMBIGUOUS_FRAME")
    return basis(lookup(step["reference"]))

def close_matrix(a,b):
    return all(math.isfinite(x) and abs(x-y) <= 1e-5 for r,s in zip(a,b) for x,y in zip(r,s))

def apply_pose(obj, wanted):
    require(all(math.isfinite(x) for row in wanted for x in row), "INVALID_POSE")
    obj.matrix_world = wanted
    bpy.context.view_layer.update()
    require(close_matrix(obj.matrix_world,wanted), "UNREPRESENTABLE_POSE")

def transform(obj, step):
    old = obj.matrix_world.copy()
    axes = frame(obj,step)
    if step["op"] == "move":
        delta = axes @ Vector(step["meters"]) / meters_per_unit()
        wanted = Matrix.Translation(delta) @ old
    else:
        if step["op"] == "rotate":
            change = Matrix.Rotation(math.radians(step["degrees"]),3,step["axis"])
        else:
            require(step["op"] == "scale" and min(step["factors"])>0, "INVALID_SCALE")
            change = Matrix.Diagonal(Vector(step["factors"]))
        # All rotations and scaling pivot on the target's own origin.
        wanted = (axes @ change @ axes.transposed()).to_4x4() @ old
        wanted.translation = old.translation
    apply_pose(obj,wanted)
`
