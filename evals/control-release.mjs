import assert from 'node:assert/strict'
import {copyFileSync,lstatSync,mkdirSync,readFileSync,readdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './read-dataset.mjs'
import {save} from './recovery-suite.mjs'
import {readBatch} from './model-pairs.mjs'
import {version} from './control-dataset.mjs'
import {audit} from './control-quality.mjs'

const schema='amp.control.release.v1'
const files=['quality.json','summary.json','tasks.jsonl']
const read=file=>JSON.parse(readFileSync(file,'utf8'))

function inspect(root) {
  const rows=readBatch(root,'tasks',version)
  const report=audit(rows)
  assert.equal(read(join(root,'summary.json')).trials,report.overall.trials,'TRIAL_COUNT_CHANGED')
  return report
}

function manifest(root,tag) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)) throw Error('INVALID_VERSION')
  const hashes=Object.fromEntries(files.map(name=>[name,digest(readFileSync(join(root,name)))]))
  return {schema,tag,format:version,hashes}
}

export function verifyRelease(root,pin) {
  assert.deepEqual(readdirSync(root).sort(),['manifest.json',...files],'UNEXPECTED_FILES')
  for (const name of ['manifest.json',...files])
    assert.ok(lstatSync(join(root,name)).isFile(),'EXPECTED_REGULAR_FILE')
  const path=join(root,'manifest.json')
  assert.equal(digest(readFileSync(path)),pin,'PIN_MISMATCH')
  const meta=read(path)
  assert.deepEqual(meta,manifest(root,meta.tag),'RELEASE_CHANGED')
  assert.deepEqual(read(join(root,'quality.json')),inspect(root),'QUALITY_CHANGED')
  return meta
}

export function publish(input,out,tag) {
  mkdirSync(out)
  try {
    for (const file of ['tasks.jsonl','summary.json']) copyFileSync(join(input,file),join(out,file))
    save(join(out,'quality.json'),inspect(out))
    const path=join(out,'manifest.json')
    save(path,manifest(out,tag))
    const pin=digest(readFileSync(path))
    verifyRelease(out,pin)
    return pin
  } catch(error) {
    rmSync(out,{recursive:true,force:true})
    throw error
  }
}

if (import.meta.main) {
  const [action,...args]=process.argv.slice(2)
  if (action==='create') console.log(publish(...args))
  else if (action==='verify') console.log(verifyRelease(...args))
  else throw Error('Usage: control-release.mjs create DATASET NEW_DIR VERSION | verify DIR PIN')
}
