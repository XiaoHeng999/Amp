// One public task per independent source, one private row per intervention.
import {lstatSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {audit} from './recovery-audit.mjs'
import {digest} from './read-dataset.mjs'
import {save} from './recovery-suite.mjs'

const read=file=>JSON.parse(readFileSync(file,'utf8'))
const patterns={
  pcb:/^demo\.kicad_(pcb|pro|dru|sch)$/,
  blender:/^source\.blend$/,
  code:/^(limits\.py|tests\.json)$/,
  search:/^[a-f0-9]{8}\.json$/
}

function inputs(folder,domain,target,task) {
  const root=domain==='blender'?folder:join(folder,'input')
  const names=domain==='blender'?['source.blend']:readdirSync(root).sort()
  if (!lstatSync(root).isDirectory()||!names.length) throw Error('INVALID_SOURCE')
  const allowed=domain==='code'&&task.id.startsWith('repo-')?
    /^(config\.py|policy\.py|convert\.py|tests\.json)$/:patterns[domain]
  mkdirSync(target)
  const files={}
  for (const name of names) {
    const path=join(root,name)
    if (!allowed.test(name)||!lstatSync(path).isFile()) throw Error('UNEXPECTED_FILE')
    const bytes=readFileSync(path)
    files[name]=digest(bytes)
    writeFileSync(join(target,name),bytes,{flag:'wx'})
  }
  return files
}

export function pack(input,output) {
  const root=resolve(input)
  const checked=audit(root)
  if (checked.passed!==checked.total) throw Error('FAILED_AUDIT')
  mkdirSync(output)
  try {
    const tasks=[],trials=[],sources=new Set()
    const pub=join(output,'public'),priv=join(output,'private')
    mkdirSync(pub)
    mkdirSync(priv)
    for (const [id,rows] of Map.groupBy(checked.rows,r=>r.domain+'-'+r.seed)) {
      const {domain,seed}=rows[0]
      const folder=join(root,id,'control')
      const task=read(join(folder,'task.json'))
      const files=inputs(folder,domain,join(pub,id),task)
      const fingerprint=digest(JSON.stringify(files))
      if (sources.has(fingerprint)) throw Error('DUPLICATE_INPUT')
      sources.add(fingerprint)
      const entry={id,domain,task,files}
      tasks.push(entry)
      for (const {scenario} of rows) {
        const dir=join(root,id,scenario)
        trials.push({id,seed,scenario,entryDigest:digest(JSON.stringify(entry)),
          oracle:read(join(dir,'private/oracle.json')),trace:read(join(dir,'trace.json')),
          evidence:read(join(dir,'evidence.json'))})
      }
    }
    const lines=rows=>rows.map(r=>JSON.stringify(r)+'\n').join('')
    const manifest={version:'amp.recovery.dataset.v1',tasks:tasks.length,trials:trials.length,
      tasksDigest:digest(lines(tasks)),trialsDigest:digest(lines(trials))}
    writeFileSync(join(pub,'tasks.jsonl'),lines(tasks))
    writeFileSync(join(priv,'trials.jsonl'),lines(trials))
    save(join(output,'manifest.json'),manifest)
    return manifest
  } catch(error) {
    rmSync(output,{recursive:true,force:true})
    throw error
  }
}
if (import.meta.main) {
  const [input,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: recovery-dataset.mjs RUN NEW_PACKAGE')
  console.log(pack(input,out))
}
