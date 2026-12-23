import {designEvidence} from './evidence-recovery.mjs'
// Offline consistency check. No Python, Blender or KiCad process is started.
import assert from 'node:assert/strict'
import {existsSync,readdirSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'
import {digest} from './read-dataset.mjs'
import {adapters} from './engineering-recovery.mjs'
import {repoEvidence,projectFiles} from './repo-recovery.mjs'
import {code,design as codeDesign} from './code-recovery.mjs'
import {search,design as searchDesign} from './search-recovery.mjs'
import {gradeRecovery,schedules} from './workflow-recovery.mjs'
import {save} from './recovery-suite.mjs'

export const profiles=new Map([...adapters({}),code,search].map(a=>[a.domain,a.profile]))
const read=file=>JSON.parse(readFileSync(file,'utf8'))
const codeProject=dir=>Object.fromEntries(projectFiles.map(f=>[f,readFileSync(join(dir,f),'utf8')]))
const hash=file=>digest(readFileSync(file))

function checkFiles(domain,seed,folder,task,stop) {
  const evidence=read(join(folder,'evidence.json'))
  const input=join(folder,'input')
  let source,artifact
  if (domain==='pcb') {
    source=readPcbProject(input,'demo').digest
    const path=join(folder,'artifacts/pcb-v1')
    if (existsSync(path)) {
      artifact=readPcbProject(path,'demo').digest
      assert.equal(read(join(folder,'after.json')).projectDigest,artifact)
      assert.deepEqual(read(join(folder,'delta.json')).added,[])
    }
  } else if (domain==='blender') {
    source=hash(join(folder,'source.blend'))
    const path=join(folder,'candidate.blend')
    if (existsSync(path)) {
      artifact=hash(path)
      assert.equal(read(join(folder,'receipt.json')).artifactDigest,artifact)
    }
  } else if (domain==='code'&&task.id==='repo-'+seed) {
    const actual=repoEvidence(folder,seed)
    assert.deepEqual(evidence,actual)
    source=digest(JSON.stringify(codeProject(input)))
    artifact=actual.artifactDigest
  } else if (domain==='code') {
    source=hash(join(input,'limits.py'))
    const {fixed,broken,values,expected}=codeDesign(seed)
    assert.equal(source,digest(broken))
    assert.deepEqual(read(join(input,'tests.json')),{values,expected})
    const path=join(folder,'candidate')
    if (existsSync(path)) {
      artifact=hash(join(path,'limits.py'))
      assert.equal(artifact,digest(fixed))
    }
  } else {
    const docs=readdirSync(input).sort().map(file=>read(join(input,file)))
    source=digest(JSON.stringify(docs))
    const spec=task.id==='evidence-'+seed?designEvidence(seed):searchDesign(seed)
    assert.deepEqual(docs,spec.docs)
    const path=join(folder,'answer.json')
    if (existsSync(path)) {
      artifact=hash(path)
      assert.deepEqual(read(path),spec.answer)
    }
  }
  assert.equal(source,task.sourceDigest)
  assert.equal(evidence.preserved,true)
  assert.equal(evidence.published,!stop)
  assert.equal(Boolean(artifact),!stop)
  if (!stop) {
    assert.equal(evidence.valid,true)
    assert.equal(evidence.artifactDigest,artifact)
  }
}

export function audit(input) {
  const root=resolve(input)
  const {version,first,count,domains}=read(join(root,'run.json'))
  if (version!=='amp.recovery.v1'||!Number.isSafeInteger(first)||first<0||!Number.isSafeInteger(count)||
      count<1||!Number.isSafeInteger(first+count)||!Array.isArray(domains)||!domains.length||
      new Set(domains).size!==domains.length||domains.some(d=>!profiles.has(d))) throw Error('INVALID_RUN')
  const rows=[]
  for (let seed=first;seed<first+count;seed++) for (const domain of domains) {
    const rootCase=join(root,domain+'-'+seed)
    let control
    for (const schedule of schedules) {
      const row={domain,seed,scenario:schedule.id,status:'binding'}
      rows.push(row)
      try {
        const folder=join(rootCase,schedule.id)
        const task=read(join(folder,'task.json'))
        const {expected,schedule:stored}=read(join(folder,'private/oracle.json'))
        assert.deepEqual(stored,schedule)
        if (schedule.id!=='control') {
          assert.ok(control,'Missing valid control')
          assert.deepEqual(task,control.task)
          assert.deepEqual(expected,control.expected)
        }
        const trace=read(join(folder,'trace.json'))
        const status=gradeRecovery(task,trace,expected,profiles.get(domain),schedule)
        if (status!=='passed') {row.status=status;continue}
        row.status='evidence'
        checkFiles(domain,seed,folder,task,schedule.stop)
        const path=trace.calls.filter(c=>c.error===undefined).map(({elapsedMs,...c})=>c)
        if (schedule.id==='control') control={task,expected,path}
        else assert.deepEqual(path,control.path.slice(0,schedule.stop?path.length:control.path.length))
        row.status='passed'
      } catch(error) {row.message=error.message.slice(0,180)}
    }
  }
  return {total:rows.length,passed:rows.filter(r=>r.status==='passed').length,rows}
}

if (import.meta.main) {
  const [root,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: recovery-audit.mjs RUN NEW_REPORT')
  const report=audit(root)
  save(out,report)
  console.log({total:report.total,passed:report.passed})
  if (report.total!==report.passed) process.exitCode=1
}
