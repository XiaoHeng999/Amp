// Coordinates in the reference's oriented, scale-free axes. Lengths here are scene units.
export const surfaceScript = `
def evaluated(obj):
    require(obj.type == "MESH", "UNSUPPORTED_GEOMETRY")
    current = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    require(0 < len(current.data.vertices) <= 200000 and len(current.data.polygons)>0, "UNSUPPORTED_GEOMETRY")
    return current

def vertices(obj):
    current = evaluated(obj)
    matrix = current.matrix_world
    return [matrix @ v.co for v in current.data.vertices]

def bounds(points):
    return tuple(Vector([op(p[i] for p in points) for i in range(3)]) for op in (min,max))

def extents(obj,reference):
    inverse = basis(reference).transposed()
    origin = reference.matrix_world.translation
    return bounds([inverse @ (p-origin) for p in vertices(obj)])

def tabletop(reference):
    # Require a closed rectangular solid, not merely an overlapping bounding box.
    mesh = evaluated(reference).data
    require(len(mesh.vertices)==8 and len(mesh.polygons)==6, "UNSUPPORTED_SURFACE")
    lo,hi = bounds([v.co for v in mesh.vertices])
    require(min(hi-lo)>0, "UNSUPPORTED_SURFACE")
    corners = {tuple(v.co) for v in mesh.vertices}
    require(len(corners)==8 and all(all(p[i] in (lo[i],hi[i]) for i in range(3)) for p in corners),
            "UNSUPPORTED_SURFACE")
    faces = set()
    for face in mesh.polygons:
        require(len(face.vertices)==4 and face.area>0, "UNSUPPORTED_SURFACE")
        for i in range(3):
            values = {mesh.vertices[v].co[i] for v in face.vertices}
            if len(values)==1:
                faces.add((i,values.pop()))
    require(len(faces)==6, "UNSUPPORTED_SURFACE")
    return extents(reference,reference)

def surface_info(obj,reference,tolerance_m):
    lo,hi = tabletop(reference)
    a,b = extents(obj,reference)
    unit = meters_per_unit()
    eps = tolerance_m/unit
    gap = (a.z-hi.z)*unit
    inside = all(a[i]>=lo[i]-eps and b[i]<=hi[i]+eps for i in (0,1))
    if not inside or b.z <= lo.z:
        state = "undetermined"
    elif gap > tolerance_m:
        state = "floating"
    elif gap < -tolerance_m:
        state = "penetrating"
    else:
        state = "contact"
    return dict(state=state, gapMeters=gap, inside=inside)

def place(obj,reference):
    lo,hi = tabletop(reference)
    a,b = extents(obj,reference)
    delta = (lo+hi-a-b)*0.5
    delta.z = hi.z-a.z
    apply_pose(obj,Matrix.Translation(basis(reference) @ delta) @ obj.matrix_world)
    require(surface_info(obj,reference,1e-5)["state"]=="contact","UNSUPPORTED_PLACEMENT")
`

export const alignmentScript = `
def center_offset(obj,reference):
    a,b = extents(obj,reference)
    lo,hi = extents(reference,reference)
    return (a+b-lo-hi)*0.5

def relation(obj,reference):
    offset = center_offset(obj,reference)*meters_per_unit()
    return dict(offsetMeters=list(offset), distanceMeters=offset.length,
                planarMeters=math.hypot(offset.x,offset.y))

def align(obj,reference,axes):
    delta = center_offset(obj,reference)
    shift = Vector([-delta[i] if axis in axes else 0 for i,axis in enumerate("XYZ")])
    apply_pose(obj,Matrix.Translation(basis(reference) @ shift) @ obj.matrix_world)
`
