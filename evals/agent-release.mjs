import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {datasetRows} from './agent-dataset.mjs'
import {digest} from './read-dataset.mjs'
import {save} from './recovery-suite.mjs'

function metrics(rows) {
  const count=decision=>rows.filter(r=>r.decision===decision).length
  return {total:rows.length,passed:rows.filter(r=>r.passed).length,refused:count('refused'),
    delivered:count('delivered'),answered:count('answered'),turns:rows.reduce((a,r)=>a+r.history.length,0)}
}
const grouped=(rows,key)=>Object.fromEntries([...Map.groupBy(rows,r=>r[key])].map(([k,g])=>[k,metrics(g)]))
const required={code:['config.py','convert.py','policy.py','tests.json'],blender:['source.blend'],
  pcb:['demo.kicad_pcb','demo.kicad_pro']}

export function inspectRun(root) {
  const {run,rows}=datasetRows(root)
  const raw=readFileSync(join(root,'episodes.jsonl'))
  const manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'))
  assert.equal(manifest.version,'amp.agent.episode.v1','SCHEMA_VERSION')
  assert.equal(digest(raw),manifest.sha256,'DATASET_CHANGED')
  assert.equal(rows.length,manifest.rows,'COUNT_CHANGED')
  assert.equal(manifest.policy,run.policy,'POLICY_CHANGED')
  assert.equal(manifest.mode,run.mode,'MODE_CHANGED')
  assert.deepEqual(manifest.partitions,[...new Set(rows.map(r=>r.split))],'PARTITIONS_CHANGED')
  assert.deepEqual(raw.toString().trimEnd().split('\n').map(JSON.parse),rows,'EPISODE_OR_ARTIFACT_CHANGED')
  assert.deepEqual(run.overall,metrics(rows),'TOTALS_CHANGED')
  assert.deepEqual(run.bySplit,grouped(rows,'split'),'SPLITS_CHANGED')
  assert.deepEqual(run.byDomain,grouped(rows,'domain'),'DOMAINS_CHANGED')
  for (const r of rows) {
    if (r.decision==='delivered') {
      for (const name of required[r.domain]) assert.ok(r.files.some(f=>f.name===name&&f.bytes>0),'MISSING_ARTIFACT')
    }
    if (r.decision==='refused') assert.equal(r.history.at(-1).response.decision,'refused','REFUSAL_MISMATCH')
  }
  return {rows,manifest,metrics:run.overall}
}

// A local version pin, not an authenticity signature. Keep valid failed trials in the denominator.
export function release(root,version) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw Error('INVALID_VERSION')
  const {manifest,metrics}=inspectRun(root)
  return {schema:'amp.agent.release.v1',version,manifest,metrics}
}

if (import.meta.main) {
  const [action,root,file,version]=process.argv.slice(2)
  if (action==='create') save(file,release(root,version))
  else if (action==='verify') {
    const pin=JSON.parse(readFileSync(file,'utf8'))
    assert.deepEqual(release(root,pin.version),pin,'RELEASE_CHANGED')
  } else throw Error('Usage: agent-release.mjs create RUN NEW_PIN VERSION | verify RUN PIN')
}
