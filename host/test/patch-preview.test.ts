import {test} from 'node:test'
import assert from 'node:assert/strict'
import {changedLines} from '../src/tools/patch-preview.js'

const diff=(a:string,b:string)=>changedLines('src/a',Buffer.from(a),Buffer.from(b))
const header='--- a/src/a\n+++ b/src/a\n'

await test('17.13a isolated hunks omit common lines and preserve CRLF and missing newline',()=>{
  assert.deepEqual(diff('a\n甲\r\nb\nz','a\n乙\r\nb\nz\n'),{
    diff:header+'@@ -2,1 +2,1 @@\n-甲\r\n+乙\r\n@@ -4,1 +4,1 @@\n-z\n\\ No newline at end of file\n+z\n',
    added:2,removed:2,truncated:false,
  })
})
await test('17.13a insertion and deletion use zero-length anchors',()=>{
  assert.equal(diff('','a\n').diff,header+'@@ -0,0 +1,1 @@\n+a\n')
  assert.equal(diff('a\nb\n','a\n').diff,header+'@@ -2,1 +1,0 @@\n-b\n')
})
await test('17.13a work and output limits never emit a misleading partial diff',()=>{
  assert.deepEqual(diff('a\n'.repeat(1200),'b\n'.repeat(1200)),{diff:'',added:null,removed:null,truncated:true})
  assert.deepEqual(diff('文'.repeat(3000),'b'),{diff:'',added:1,removed:1,truncated:true})
  assert.equal(diff('\n'.repeat(30000)+'a','\n'.repeat(30000)+'b').truncated,false)
})
