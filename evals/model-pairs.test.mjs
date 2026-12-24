import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fingerprint} from './native-duplicates.mjs'
import {pairFailures,readBatch,writeBatch} from './model-pairs.mjs'
import {mkdtempSync,rmSync,appendFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const source={mode:'full'},id='a'
const initial={tools:[{name:'lookup'}],limit:5,instruction:'find'}
const ref={id,initial,split:'dev',passed:true,decision:'refused'}
const failure={id,split:'dev',source,key:fingerprint([source,id]),
  initial:{...initial,tools:[{name:'lookup',inputSchema:{}}]}}
const pair=rows=>pairFailures([failure],{rows,manifest:{policy:'scripted-direct',mode:'progressive'}})
test('match across disclosure modes and preserve refusal',()=>{
  assert.equal(pair([ref])[0].reference.decision,'refused')
  for (const patch of [{passed:false},{split:'test'},{provenance:{seed:1}},{initial:{...initial,limit:9}}])
    assert.throws(()=>pair([{...ref,...patch}]),/NO_PASSING/)
  assert.throws(()=>pair([ref,ref]),/AMBIGUOUS/)
})
test('reject duplicate keys and changed batches',t=>{
  const dir=mkdtempSync(join(tmpdir(),'pairs-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const root=join(dir,'data')
  writeBatch(root,'pairs','amp.pair.v1',pair([ref]).concat(pair([ref])))
  const read=()=>readBatch(root,'pairs','amp.pair.v1')
  assert.throws(read,/INVALID_ROWS/)
  appendFileSync(join(root,'pairs.jsonl'),' ')
  assert.throws(read,/INVALID_BATCH/)
})
