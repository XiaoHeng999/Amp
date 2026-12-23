// Trusted local blender.read.v1 fixtures only. Never open user scenes here.
import {execFileSync} from 'node:child_process'
import {copyFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {isAbsolute,join,resolve} from 'node:path'
import {digest} from './read-dataset.mjs'

const edit=`
import bpy,sys
name,path=sys.argv[-2:]
if any(bpy.data.objects.get(n) for n in ("Marker_A","Marker_B")):
    raise ValueError("Reserved marker name")
obj=bpy.data.objects.new(name,None)
bpy.context.scene.collection.objects.link(obj)
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=path,relative_remap=False)
bpy.ops.wm.open_mainfile(filepath=path)
if name not in bpy.context.scene.objects:
    raise ValueError("Missing marker after reopen")
`
const read=file=>JSON.parse(readFileSync(file,'utf8'))
const hash=file=>digest(readFileSync(file))
const save=(file,x)=>writeFileSync(file,JSON.stringify(x,null,2)+'\n',{flag:'wx'})
const prompts=['场景中是否存在 Marker_A？','查找名为 Marker_A 的对象并报告是否命中。',
  '请核实对象列表里有没有 Marker_A。']

export function generate(binary,input,out) {
  if (!binary||!isAbsolute(binary)) throw Error('Set AMP_BLENDER_BIN to an absolute path')
  const ids=read(join(input,'projects.json'))
  if (!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||
      ids.some(id=>typeof id!=='string'||!/^B-\d+$/.test(id))) throw Error('INVALID_INDEX')
  mkdirSync(out)
  const generated=[]
  for (const id of ids) {
    const folder=resolve(input,id),file=join(folder,'project.json'),source=join(folder,'source.blend')
    const base=read(file),answers=read(join(folder,'private/answers.json'))
    const {seed,source_digest,project_id}=base.environment
    if (base.version!=='blender.read.v1'||id!==project_id||hash(file)!==answers.project_digest||
        hash(source)!==source_digest||!Number.isSafeInteger(seed)||seed<0||
        (base.texture_digest!==null&&hash(join(folder,'texture.png'))!==base.texture_digest)) {
      throw Error('INVALID_BINDING')
    }
    for (const name of ['Marker_A','Marker_B']) {
      const key='B-'+BigInt('0x'+digest(id+'/'+name).slice(0,32))
      const dir=resolve(out,key),target=join(dir,'source.blend')
      mkdirSync(join(dir,'private'),{recursive:true})
      if (base.texture_digest!==null) copyFileSync(join(folder,'texture.png'),join(dir,'texture.png'))
      execFileSync(binary,['--background','--factory-startup','--disable-autoexec',source,
        '--python-exit-code','1','--python-expr',edit,'--',name,target],{timeout:60000})
      const spec=structuredClone(base)
      const q=spec.questions.find(q=>q.family==='missing')
      q.query='Marker_A'
      q.instruction=prompts[seed%prompts.length]
      spec.environment.project_id=key
      spec.environment.source_digest=hash(target)
      const expected=structuredClone(answers.expected)
      expected.scene.total+=1
      expected.missing=name==='Marker_A'?{status:'found',count:1}:{status:'not_found',count:0}
      const task=join(dir,'project.json')
      save(task,spec)
      save(join(dir,'private/answers.json'),{project_digest:hash(task),expected})
      generated.push(key)
    }
    if (hash(source)!==source_digest) throw Error('SOURCE_CHANGED')
  }
  save(join(out,'projects.json'),generated.sort())
}
if (import.meta.main) {
  if (process.argv.length!==4) throw Error('Usage: blender-pairs.mjs BASE_SUITE NEW_DIR')
  generate(process.env.AMP_BLENDER_BIN,...process.argv.slice(2))
}
