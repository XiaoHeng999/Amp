// Synthetic trusted projects only. Approval is simulated locally, with no model credentials.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync,appendFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {resolve,join,isAbsolute} from 'node:path'
import {createMaterialCandidate,planMaterialEdit,sha256} from '../host/dist/src/domains/blender/material-candidate.js'
import {previewMaterialCandidate} from '../host/dist/src/domains/blender/material-preview.js'

const [output, start='42', count='1'] = process.argv.slice(2)
const binary=process.env.AMP_BLENDER_BIN
const seed=Number(start), rounds=Number(count)
if (!output || !binary || !isAbsolute(binary) || !Number.isSafeInteger(seed) || seed<0 ||
    !Number.isSafeInteger(rounds) || rounds<1 || !Number.isSafeInteger(seed+rounds)) {
  throw Error('AMP_BLENDER_BIN=/absolute/path node evals/blender-material.mjs NEW_DIR [SEED] [ROUNDS]')
}
const root=resolve(output)
mkdirSync(root,{recursive:false})
const save=(name,value)=>writeFileSync(name,JSON.stringify(value,null,2)+'\n',{flag:'wx'})
const hash=path=>sha256(readFileSync(path))
const families=['E01','E02','E03','E04','E05','E06','E07','E08']
const rejections={E05:'DRIVEN_BASE_COLOR',E06:'TARGET_NOT_FOUND',E08:'STALE_OR_UNAPPROVED_EDIT'}
const cases=[]
for(let i=seed;i<seed+rounds;i++) {
  for (const family of families) {
    cases.push({id:family+'-'+i,family,seed:i,object:'样件 '+i,slot:family==='E03'?1:0,
      rgb:[(i%5)/10,0.25,1],space:'srgb'})
  }
}
save(join(root,'cases.json'),cases)
execFileSync(binary,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1',
  '--python',fileURLToPath(new URL('../scripts/blender/material_cases.py',import.meta.url)),'--',root],
  {timeout:60000*rounds,stdio:['ignore','ignore','inherit']})
const rows=[]
for (const c of cases) {
  const folder=join(root,c.id)
  const source=join(folder,'source.blend')
  const destination=join(folder,'candidate.blend')
  const edit={source,destination,object:c.family==='E06'?'不存在':c.object,slot:c.slot,rgb:c.rgb,space:c.space}
  const expected=rejections[c.family]??'edited'
  const row={id:c.id,expected,status:'failed',preview:'not_requested'}
  const started=performance.now()
  try {
    const plan=await planMaterialEdit(edit)
    save(join(folder,'task.json'),{id:c.id,sourceDigest:plan.sourceDigest,object:edit.object,
      slot:edit.slot,rgb:edit.rgb,space:edit.space,approval:'simulated',fingerprint:plan.fingerprint})
    if (c.family==='E08') {
      copyFileSync(source,join(folder,'approved.blend'))
      copyFileSync(join(folder,'external.blend'),source)
    }
    row.sourceDigest=hash(source)
    let candidate
    try {
      candidate=await createMaterialCandidate(binary,edit,plan.fingerprint)
      row.actual='edited'
    } catch (error) {
      row.actual=error.message
    }
    assert.equal(hash(source),row.sourceDigest,'source changed')
    assert.equal(existsSync(destination),expected==='edited','unexpected publication state')
    assert.equal(row.actual,expected)
    if (candidate) {
      assert.equal(candidate.unchanged,false)
      assert.equal(hash(destination),candidate.artifactDigest)
      row.artifactDigest=candidate.artifactDigest
      if (c.family==='E07') {
        const repeat={...edit,source:destination,destination:join(folder,'repeat.blend')}
        const again=await createMaterialCandidate(binary,repeat,(await planMaterialEdit(repeat)).fingerprint)
        assert.equal(again.unchanged,true)
        assert.equal(hash(destination),hash(repeat.destination))
        row.repeatIdentical=true
      }
      row.preview='failed'
      const preview=await previewMaterialCandidate(binary,{...candidate,source})
      assert.equal(preview.temporaryCamera,c.family==='E03')
      for (const name of ['before','after']) writeFileSync(join(folder,name+'.png'),preview[name],{flag:'wx'})
      execFileSync(binary,['-b','--factory-startup','--disable-autoexec',destination,
        '--python-exit-code','1','--python',fileURLToPath(new URL('../scripts/blender/check_material_case.py',import.meta.url)),
        '--',folder],{timeout:30000,stdio:['ignore','ignore','inherit']})
      row.evidence=JSON.parse(readFileSync(join(folder,'evidence.json'),'utf8'))
      assert.equal(hash(source),row.sourceDigest)
      assert.equal(hash(destination),candidate.artifactDigest)
      row.preview='passed'
      row.temporaryCamera=preview.temporaryCamera
    }
    row.status='passed'
  } catch(error) { row.error=error.message }
  row.elapsedMs=Math.round(performance.now()-started)
  appendFileSync(join(root,'results.jsonl'),JSON.stringify(row)+'\n')
  rows.push(row)
  console.log(c.id,row.status,row.error??'')
}
function group(items) {
  return {total:items.length,passed:items.filter(row=>row.status==='passed').length}
}
const report={mode:'host-material-offline',seed,rounds,all:group(rows),
  edits:group(rows.filter(row=>row.expected==='edited')),
  rejections:group(rows.filter(row=>row.expected!=='edited')),
  previews:rows.filter(row=>row.preview==='passed').length,
  byFamily:Object.fromEntries(families.map(f=>[f,group(rows.filter(row=>row.id.startsWith(f+'-')))]))}
save(join(root,'summary.json'),report)
console.log(report)
if (report.all.passed!==rows.length) process.exitCode=1
