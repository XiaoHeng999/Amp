import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {release} from './agent-release.mjs'
import {compare} from './agent-pairs.mjs'
import {attribution} from './agent-attribution.mjs'
import {digest} from './read-dataset.mjs'

// Recheck a completed local build without invoking the native executables.
export function checkBuild(root) {
  const bytes=name=>readFileSync(join(root,name))
  const json=name=>JSON.parse(bytes(name).toString())
  const manifest=json('manifest.json')
  assert.equal(manifest.schema,'amp.agent.build.v1')
  const all=bytes('episodes.jsonl')
  assert.equal(digest(all),manifest.sha256,'MERGED_DATA_CHANGED')
  const rows=[]
  for (const name of ['direct','recover']) {
    const pin=release(join(root,name),manifest.version)
    assert.deepEqual(pin,manifest.pins[name],'PIN_CHANGED')
    const part=bytes(name+'/episodes.jsonl').toString().trimEnd().split('\n').map(JSON.parse)
    assert.deepEqual(attribution(part),json(name+'/feedback.json'),'FEEDBACK_CHANGED')
    rows.push(...part)
  }
  assert.deepEqual(rows,all.toString().trimEnd().split('\n').map(JSON.parse),'RUN_MISMATCH')
  assert.equal(rows.length,manifest.rows)
  const pairs=compare(rows)
  assert.deepEqual(pairs,json('pairs.json'),'PAIR_REPORT_CHANGED')
  assert.deepEqual(pairs.overall,manifest.metrics)
  assert.equal(pairs.overall.other,0)
  const screen=json('screening.json'),audit=json('overlap.json')
  assert.ok(screen.passed&&audit.strict&&audit.passed)
  assert.equal(audit.tasks,pairs.overall.tasks)
  assert.equal(audit.retained,rows.length)
  for (const key of ['issues','near','leaked','unobserved','removed']) assert.equal(audit[key].length,0)
  const index=json('scenes/index.json')
  assert.equal(index.length,manifest.replacements)
  assert.deepEqual(index.map(e=>e.provenance.replaces).sort(),[...screen.quarantined].sort())
  for (const {entry,source,provenance} of index) {
    assert.match(entry.task.id,/^B02-\d+$/)
    const sha=digest(bytes('scenes/'+entry.task.id+'/source.blend'))
    assert.equal(sha,provenance.sourceDigest,'REPLACEMENT_CHANGED')
    assert.equal(sha,source.primary)
    assert.equal(sha,entry.task.sourceDigest)
    const matched=rows.filter(r=>r.id===entry.id)
    assert.equal(matched.length,2)
    for (const r of matched) {
      assert.deepEqual(r.provenance,provenance)
      assert.equal(r.split,source.split)
      assert.equal(r.initial.instruction,source.instruction)
    }
    assert.ok(!rows.some(r=>r.id===provenance.replaces))
  }
  return manifest.metrics
}
if (import.meta.main) console.log(checkBuild(process.argv[2]))
