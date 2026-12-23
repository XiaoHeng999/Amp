export const cameraScript = `
from bpy_extras.object_utils import world_to_camera_view

def visibility(obj,camera):
    scene = bpy.context.scene
    require(camera.type=="CAMERA" and camera.data.type in ("PERSP","ORTHO") and
            not scene.render.use_border, "UNSUPPORTED_CAMERA")
    require(obj.visible_get() and not obj.hide_render, "HIDDEN_OBJECT")
    points = vertices(obj)
    def in_frame(point):
        x,y,depth = world_to_camera_view(scene,camera,point)
        return 0<=x<=1 and 0<=y<=1 and camera.data.clip_start<=depth<=camera.data.clip_end
    if not all(in_frame(p) for p in points):
        return dict(state="outside_frame", sampled=0, blocked=0)
    graph = bpy.context.evaluated_depsgraph_get()
    current = evaluated(obj)
    polygons = current.data.polygons
    count = min(128,len(polygons))
    # Cast to actual faces rather than an empty bounding-box center.
    forward = -basis(camera).col[2]
    origin = camera.matrix_world.translation
    blocked = sampled = 0
    normal = current.matrix_world.to_3x3().inverted().transposed()
    for i in range(count):
        face = polygons[i*len(polygons)//count]
        p = current.matrix_world @ face.center
        depth = (p-origin).dot(forward)
        direction = forward if camera.data.type=="ORTHO" else (p-origin).normalized()
        if (normal @ face.normal).normalized().dot(direction) >= -1e-6:
            continue
        sampled += 1
        distance = (depth-camera.data.clip_start)/direction.dot(forward)
        start = p-direction*distance
        hit,_,_,_,other,_ = scene.ray_cast(graph,start,direction,distance=distance+1e-5)
        if not hit or other.original!=obj:
            blocked += 1
    require(sampled>0, "UNDETERMINED_VISIBILITY")
    return dict(state="occluded" if blocked else "visible", sampled=sampled, blocked=blocked)
`
