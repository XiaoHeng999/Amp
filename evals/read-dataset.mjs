// Package trusted local read suites. Only public/ belongs in the agent workspace.
import {createHash} from 'node:crypto'
import {mkdirSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'

export const digest = data => createHash('sha256').update(data).digest('hex')
const tools = {
  pcb: {overview:'inspect_board',outline:'inspect_board',location:'inspect_footprint',
    pads:'inspect_footprint',network:'inspect_network',absent:'inspect_footprint',
    dependencies:'inspect_board',coverage:'inspect_board'},
  blender: {scene:'inspect_scene',localization:'list_objects',materials:'inspect_object',
    ambiguity:'inspect_object',missing:'inspect_object',hierarchy:'inspect_object',
    spatial:'inspect_object',dependency:'inspect_scene'}
}
const read = path => JSON.parse(readFileSync(path,'utf8'))
const lines = rows => rows.map(row=>JSON.stringify(row)+'\n').join('')

function project(root,domain,id,out) {
  const pcb=domain==='pcb'
  if (typeof id!=='string'||!(pcb?/^PCB-\d+$/:/^B-\d+$/).test(id)) throw Error('INVALID_ID')
  const dir=join(root,id)
  const bytes=readFileSync(join(dir,pcb?'task.json':'project.json'))
  const spec=JSON.parse(bytes.toString())
  const oracle=read(join(dir,'private','answers.json'))
  const env=spec.environment
  const seed=pcb?spec.seed:env.seed
  if (spec.version!==domain+'.read.v1'||(pcb?spec.id:env.project_id)!==id||
      !Number.isSafeInteger(seed)||seed<0||(!pcb&&env.domain!==domain)||
      digest(bytes)!==(pcb?oracle.taskDigest:oracle.project_digest)) throw Error('INVALID_BINDING')
  const questions=pcb?Object.entries(spec.questions).map(([family,instruction])=>({family,instruction})):spec.questions
  const families=Object.keys(tools[domain])
  if (questions.length!==families.length||families.some(f=>!questions.some(q=>q.family===f)||
      oracle.expected[f]==null)) throw Error('INVALID_FAMILIES')
  const files=pcb?spec.files:{'source.blend':env.source_digest,
    ...(spec.texture_digest===null?{}:{'texture.png':spec.texture_digest})}
  if (pcb&&(!files['demo.kicad_pcb']||!files['demo.kicad_pro']||
      Object.keys(files).some(f=>!['demo.kicad_pcb','demo.kicad_pro','demo.kicad_dru'].includes(f)))) {
    throw Error('INVALID_FILES')
  }
  const folder=join(out,'public',id,'src')
  mkdirSync(folder,{recursive:true})
  const inputs={}
  for (const name of Object.keys(files).sort()) {
    const data=readFileSync(join(dir,pcb?'project':'',name))
    if (digest(data)!==files[name]) throw Error('SOURCE_MISMATCH')
    const path='src/'+(name==='source.blend'?'sample.blend':name)
    inputs[path]=files[name]
    writeFileSync(join(out,'public',id,path),data,{flag:'wx'})
  }
  const source=digest(JSON.stringify(inputs))
  const tasks=[],answers=[]
  for (const family of families) {
    const {instruction}=questions.find(q=>q.family===family)
    if (typeof instruction!=='string'||!instruction.trim()) throw Error('EMPTY_INSTRUCTION')
    const tool=tools[domain][family]
    const task={version:'amp.read.v2',task_id:id+'.'+family,domain,project_id:id,
      family,instruction,allowed_tools:pcb&&tool!=='inspect_board'?['inspect_board',tool]:[tool],
      files:inputs,source_digest:source}
    tasks.push(task)
    answers.push({task_id:task.task_id,task_digest:digest(JSON.stringify(task)),
      generator:spec.version,seed,spec_digest:digest(bytes),expected:oracle.expected[family]})
  }
  return {source,tasks,answers}
}

export function pack(pcb,blender,out) {
  mkdirSync(out)
  try {
    const tasks=[],answers=[],seen=new Set()
    for (const [domain,root] of Object.entries({pcb,blender})) {
      const ids=read(join(root,'projects.json'))
      if (!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length) throw Error('INVALID_INDEX')
      for (const id of ids.sort()) {
        const batch=project(root,domain,id,out)
        if (seen.has(batch.source)) throw Error('DUPLICATE_SOURCE')
        seen.add(batch.source)
        tasks.push(...batch.tasks)
        answers.push(...batch.answers)
      }
    }
    mkdirSync(join(out,'private'))
    const manifest={version:'amp.read.v2',projects:seen.size,tasks:tasks.length,
      tasks_digest:digest(lines(tasks)),answers_digest:digest(lines(answers))}
    writeFileSync(join(out,'public/tasks.jsonl'),lines(tasks))
    writeFileSync(join(out,'private/answers.jsonl'),lines(answers))
    writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n')
    return manifest
  } catch(error) {
    rmSync(out,{recursive:true,force:true})
    throw error
  }
}

if (import.meta.main) {
  if (process.argv.length!==5) throw Error('Usage: read-dataset.mjs PCB BLENDER NEW_DIR')
  console.log(pack(...process.argv.slice(2)))
}
