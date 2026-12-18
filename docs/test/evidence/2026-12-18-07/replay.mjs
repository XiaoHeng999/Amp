// Run with directories prepared by evals/public/select.py and select-extra.py.
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {grade} from '../../../../evals/engineering/sandbox.mjs'
const load=name=>JSON.parse(readFileSync(new URL(name+'.json',import.meta.url)))
const ids=new Set()
let n=0
for(const [name,dir] of [['repeat',process.argv[2]],['additional',process.argv[3]]]){
 const cases=JSON.parse(readFileSync(join(dir,'cases.json')))
 const rows=load(name).rows, sources=load(name+'-sources')
 assert.deepEqual(rows.map(r=>r.id),cases.map(c=>c.key))
 for(const [i,c] of cases.entries()){
  assert(!ids.has(c.key))
  ids.add(c.key)
  for(const [j,a] of rows[i].attempts.entries()){
   const src=sources[c.key][j]
   assert.equal(createHash('sha256').update(src).digest('hex'),a.hash)
   const wrapper='def solve(_):\n    ns={"__name__":"candidate"}\n    exec('+JSON.stringify(src)+',ns)\n    exec('+JSON.stringify(c.test)+',ns)\n    return True\n'
   assert.equal((await grade(wrapper,[[0,true]])).passed,a.passed,c.key)
   n++
  }
 }
}
console.log(ids.size,'distinct tasks,',n,'submissions verified')
