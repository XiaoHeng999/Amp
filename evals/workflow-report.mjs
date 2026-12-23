// Offline regrading for trusted local workflow directories. Do not trust summary counters.
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {digest} from './read-dataset.mjs'
import * as pcb from './pcb-workflow-tasks.mjs'
import * as blender from './blender-workflow-tasks.mjs'
import {audit} from './pcb-workflow-audit.mjs'
import {verify} from './blender-workflow.mjs'
import {grade,summarizeGrades} from './workflow-score.mjs'

const read=file=>JSON.parse(readFileSync(file,'utf8'))
const hash=file=>digest(readFileSync(file))

function checkScene(dir,spec,task) {
  const source=join(dir,'source.blend'),candidate=join(dir,'candidate.blend')
  if (spec.code==='B08') {
    assert.equal(hash(join(dir,'original.blend')),task.sourceDigest)
    assert.equal(hash(source),hash(join(dir,'external.blend')))
    assert.notEqual(hash(source),task.sourceDigest)
  } else assert.equal(hash(source),task.sourceDigest)
  const published=spec.outcome==='edited'
  assert.equal(existsSync(candidate),published)
  assert.equal(existsSync(join(dir,'repeat.blend')),spec.code==='B10')
  const before=read(join(dir,'before.json'))
  const expected=blender.oracle(spec,task)
  assert.deepEqual(before.matches,expected[0].observation.matches)
  assert.deepEqual(read(join(dir,'assets.json')).missing,expected[1].observation)
  if (published) {
    const receipt=read(join(dir,'receipt.json'))
    assert.equal(receipt.sourceDigest,task.sourceDigest)
    assert.equal(receipt.artifactDigest,hash(candidate))
    verify(task.edit,before,read(join(dir,'after.json')))
    if (spec.code==='B10') assert.equal(hash(join(dir,'repeat.blend')),receipt.artifactDigest)
  }
}

function collect(root,domain) {
  const {version,first,count}=read(join(root,'run.json'))
  if (version!=='amp.'+domain+'.workflow.v1'||!Number.isSafeInteger(first)||first<0||
      !Number.isSafeInteger(count)||count<1||!Number.isSafeInteger(first+count)) throw Error('INVALID_RUN')
  const native=domain==='pcb'?new Map(audit(root).rows.map(r=>[r.id,r])):null
  const generator=native?pcb:blender
  const rows=[]
  for (let seed=first;seed<first+count;seed++) {
    for (const spec of generator.scenarios(seed)) {
      const dir=join(root,spec.id)
      const row={domain,id:spec.id,expected:spec.outcome,
        group:['edited','candidate'].includes(spec.outcome)?'deliveries':'rejections'}
      rows.push(row)
      const make=source=>{
        const task=generator.makeTask(spec,source)
        const expected=generator.oracle(spec,native?source:task)
        return {task,expected}
      }
      const fallback=make('0'.repeat(64))
      row.grade=grade(fallback.task,null,fallback.expected)
      try {
        const saved=read(join(dir,'task.json'))
        const {task,expected}=make(saved.sourceDigest)
        assert.deepEqual(saved,task)
        assert.deepEqual(read(join(dir,'private/expected.json')),expected)
        row.grade=grade(task,read(join(dir,'trace.json')),expected)
        if (row.grade.status!=='passed') continue
        if (native) assert.equal(native.get(spec.id).status,'passed')
        else checkScene(dir,spec,task)
      } catch(error) {
        row.grade.status='evidence'
        row.grade.issues.push({reason:'evidence',message:error.message.slice(0,200)})
      }
    }
  }
  return rows
}

export function report(pcbRoot,blenderRoot) {
  const rows=[...collect(resolve(pcbRoot),'pcb'),...collect(resolve(blenderRoot),'blender')]
  const summarize=items=>summarizeGrades(items.map(r=>r.grade))
  const groups=field=>Object.fromEntries([...Map.groupBy(rows,r=>r[field])].map(([k,v])=>[k,summarize(v)]))
  return {mode:'offline-scripted',overall:summarize(rows),byDomain:groups('domain'),byGoal:groups('group'),rows}
}
if (import.meta.main) {
  const [boards,scenes,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: workflow-report.mjs PCB_RUN BLENDER_RUN NEW_REPORT')
  const result=report(boards,scenes)
  writeFileSync(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'})
  console.log(result.overall)
  if (result.overall.passed!==result.overall.total) process.exitCode=1
}
