import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { searchText } from '../src/tools/text-search.js'

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(),'amp-text-'))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  mkdirSync(join(root,'src/sub'),{recursive:true})
  const put = (name: string, content: string | Buffer) => writeFileSync(join(root,'src',name),content)
  const find = (query: string, offset = 0, limit = 20) => searchText(root,'src',query,offset,limit,()=>{})
  return { put, find }
}

await test('17.08a literal hits keep path, 1-based line and stable pagination across files', async t => {
  const {put,find} = fixture(t)
  put('sub/config','first\r\nx.* x.*\r\nX.*\rx.*')
  put('config','x.*')
  put('binary','x.*\0')
  put('invalid',Buffer.from([255]))
  put('large','x.*'.repeat(12000))
  put('oversize','x.*'+'a'.repeat(512*1024-2))
  const first = await find('x.*',0,2)
  assert.deepEqual(first.items,[
    {path:'src/sub/config',line:2,text:'x.* x.*',clipped:false},
    {path:'src/sub/config',line:4,text:'x.*',clipped:false},
  ])
  assert.equal(first.nextOffset,2)
  assert.equal(first.reason,'result_limit')
  const last = await find('x.*',2)
  assert.deepEqual(last,{items:[
    {path:'src/config',line:1,text:'x.*',clipped:false},
    {path:'src/large',line:1,text:'x.*'.repeat(17),clipped:true},
  ],scanned:3,skipped:3,truncated:false,reason:null,nextOffset:null})
  assert.deepEqual((await find('missing')).items,[])
})

await test('17.08a byte budget preserves Unicode literals and resumes at the first omitted line', async t => {
  const {put,find} = fixture(t)
  const row = '🌳'.repeat(55)+'命中'+'界'.repeat(150)
  put('long', (row+'\n').repeat(45))
  const page = await find('命中',0,50)
  assert.equal(page.reason,'byte_limit')
  assert.ok(Buffer.byteLength(JSON.stringify(page))<=16384)
  assert.ok(page.items.every(m=>m.clipped && m.text==='🌳'.repeat(48)+'命中'+'界'.repeat(48)))
  assert.ok(page.nextOffset)
  assert.equal((await find('命中',page.nextOffset)).items[0]?.line,page.items.length+1)
})

await test('17.08a file budget includes skipped files and distinguishes incomplete results', async t => {
  const {put,find} = fixture(t)
  for (let i=0;i<128;i++) put('a'+i,'\0')
  put('z','needle')
  assert.deepEqual(await find('needle'),{items:[],scanned:0,skipped:128,truncated:true,reason:'file_limit',nextOffset:null})
})
