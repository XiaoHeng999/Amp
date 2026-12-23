// Structural workload tags are for evaluation, not estimates of model success.
import assert from 'node:assert/strict'
import {lstatSync,readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './read-dataset.mjs'
import {profiles} from './recovery-audit.mjs'
import {gradeRecovery,schedules} from './workflow-recovery.mjs'
import {save} from './recovery-suite.mjs'

export function loadPackage(root) {
  const manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'))
  assert.equal(manifest.version,'amp.recovery.dataset.v1')
  function rows(path,hash,count) {
    const raw=readFileSync(join(root,path),'utf8')
    assert.equal(digest(raw),hash,'DATASET_CHANGED')
    const items=raw.trimEnd().split('\n').map(JSON.parse)
    assert.equal(items.length,count)
    return items
  }
  const tasks=rows('public/tasks.jsonl',manifest.tasksDigest,manifest.tasks)
  const trials=rows('private/trials.jsonl',manifest.trialsDigest,manifest.trials)
  const grouped=Map.groupBy(trials,t=>t.id)
  assert.equal(grouped.size,tasks.length)
  assert.equal(new Set(tasks.map(t=>t.id)).size,tasks.length)
  const seen=new Set()
  const groups=tasks.map(entry=>{
    const {id,domain,task,files}=entry
    const runs=grouped.get(id)
    assert.ok(profiles.has(domain)&&runs?.length===schedules.length)
    const seed=runs[0].seed
    assert.ok(Number.isSafeInteger(seed)&&seed>=0&&id===domain+'-'+seed)
    const dir=join(root,'public',id)
    assert.ok(lstatSync(dir).isDirectory())
    assert.deepEqual(readdirSync(dir).sort(),Object.keys(files).sort())
    assert.ok(Object.keys(files).length)
    for (const [file,hash] of Object.entries(files)) {
      const path=join(dir,file)
      assert.ok(lstatSync(path).isFile())
      assert.equal(digest(readFileSync(path)),hash,'SOURCE_CHANGED')
    }
    const primary=files['demo.kicad_pcb']??files['source.blend']??task.sourceDigest
    assert.ok(!seen.has(primary),'DUPLICATE_PRIMARY')
    seen.add(primary)
    for (const [i,schedule] of schedules.entries()) {
      const r=runs[i]
      assert.equal(r.seed,seed)
      assert.equal(r.scenario,schedule.id)
      assert.equal(r.entryDigest,digest(JSON.stringify(entry)))
      assert.deepEqual(r.oracle.schedule,schedule)
      assert.deepEqual(r.oracle.expected,runs[0].oracle.expected)
      assert.equal(gradeRecovery(task,r.trace,r.oracle.expected,profiles.get(domain),schedule),'passed')
      assert.equal(r.evidence.preserved,true)
      assert.equal(r.evidence.published,!schedule.stop)
      if (!schedule.stop) assert.equal(r.evidence.valid,true)
    }
    return {entry,runs,seed,primary}
  })
  return {manifest,groups}
}

export function describe({entry,runs}) {
  const {domain,task}=entry
  const expected=runs[0].oracle.expected
  const branch=domain==='code'?expected.find(c=>c.id==='edit').args.file??'limits.py':
    domain==='search'?expected.at(-1).observation.state??'direct':task.steps.find(s=>s.id==='edit').tool
  const depths=new Map()
  for (const s of task.steps) depths.set(s.id,1+Math.max(0,...s.needs.map(n=>depths.get(n))))
  const depth=Math.max(...depths.values())
  return {branch:domain+'.'+branch,depth,level:depth>=6?'long':depth>=4?'medium':'short'}
}
export function quality(groups) {
  const count=key=>Object.fromEntries([...Map.groupBy(groups,key)].map(([k,v])=>[k,v.length]))
  return {tasks:groups.length,trials:groups.reduce((sum,g)=>sum+g.runs.length,0),
    domains:count(g=>g.entry.domain),branches:count(g=>describe(g).branch),levels:count(g=>describe(g).level)}
}
if (import.meta.main) {
  const [root,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: recovery-quality.mjs PACKAGE NEW_REPORT')
  const report=quality(loadPackage(root).groups)
  save(out,report)
  console.log(report)
}
