import { runProcess } from '../process.js'

// A fresh Blender process reopens both files. No state from the editing process is trusted.
const verify = `
import bpy, json, sys, hashlib
q = json.loads(sys.argv[-1])
def require(condition):
    if not condition:
        raise ValueError("MATERIAL_CHECK_FAILED")
def label(value):
    return value.name_full if value else None
def scalar(v):
    if isinstance(v, (float, str, int, bool)) or v is None:
        return v
    if hasattr(v, "name_full"):
        return label(v)
    return list(v)
def graph(mat, target):
    if not mat:
        return None
    tree = mat.node_tree if mat.use_nodes else None
    principal = None
    if target:
        outputs = [n for n in tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output]
        require(len(outputs)==1 and len(outputs[0].inputs["Surface"].links)==1)
        principal = outputs[0].inputs["Surface"].links[0].from_node
        require(principal.type=="BSDF_PRINCIPLED" and not principal.inputs["Base Color"].is_linked)
    nodes, links = [], []
    if tree:
        for node in tree.nodes:
            values = []
            for sock in node.inputs:
                if hasattr(sock,"default_value"):
                    val = scalar(sock.default_value)
                    if node == principal and sock.name=="Base Color":
                        val = val[3:]
                    values.append((sock.identifier,val))
            nodes.append((node.name,node.type,node.mute,label(getattr(node,"image",None)),values))
        links = sorted((l.from_node.name,l.from_socket.identifier,l.to_node.name,l.to_socket.identifier) for l in tree.links)
    return (None if target else mat.name_full, list(mat.diffuse_color)[3 if target else 0:], nodes, links)
def mesh(obj):
    if obj.type!="MESH":
        return None
    h = hashlib.sha256()
    for v in obj.data.vertices:
        h.update(repr(tuple(v.co)).encode())
    for p in obj.data.polygons:
        h.update(repr((tuple(p.vertices),p.material_index)).encode())
    return h.hexdigest()
def state(path, after):
    bpy.ops.wm.open_mainfile(filepath=path, load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    targets = [o for o in scene.objects if o.name_full == q["object"]]
    require(len(targets)==1)
    obj = targets[0]
    mat = obj.material_slots[q["slot"]].material
    if after:
        output = next(n for n in mat.node_tree.nodes if n.type=="OUTPUT_MATERIAL" and n.is_active_output)
        shader = output.inputs["Surface"].links[0].from_node
        for color in [mat.diffuse_color, shader.inputs["Base Color"].default_value]:
            require(all(abs(a-b)<1e-6 for a,b in zip(color,q["linear"])))
    objects = {}
    for o in scene.objects:
        slots = []
        for i,slot in enumerate(o.material_slots):
            target = o==obj and i==q["slot"]
            slots.append((None if target else slot.link,graph(slot.material,target)))
        objects[o.name_full] = (o.type,label(o.parent),label(o.data),o.active_material_index,
                               [list(r) for r in o.matrix_world],mesh(o),slots)
    return (scene.name,label(scene.camera),scene.frame_current,objects)
before = state(q["source"],False)
after = state(q["candidate"],True)
if before != after:
    raise ValueError("NON_TARGET_CHANGE")
`

export interface VerificationRequest {
  source: string
  candidate: string
  object: string
  slot: number
  linear: readonly number[]
}

export async function verifyMaterialCandidate(binary: string, request: VerificationRequest, signal?: AbortSignal) {
  if (request.linear.length !== 3 || [...request.linear].some(c => !Number.isFinite(c) || c<0 || c>1) ||
      !Number.isSafeInteger(request.slot) || request.slot<0) throw new Error('INVALID_MATERIAL_CHECK')
  const run = await runProcess(binary, ['-b','--factory-startup','--disable-autoexec',
    '--python-exit-code','1','--python-expr',verify,'--',JSON.stringify(request)],{signal,timeout:30000})
  if (run.error) throw run.error
  if (run.status !== 0) throw new Error('MATERIAL_VERIFICATION_FAILED')
}
