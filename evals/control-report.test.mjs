import {test} from 'node:test'
import assert from 'node:assert/strict'
import {render} from './control-report.mjs'
import {summarize} from './control-metrics.mjs'

const rows=[{passed:true,metrics:{},id:'</script><script>bad()</script>'}]
const report={version:'amp.control.metrics.v1',overall:summarize(rows),rows}
test('inline traces cannot close the script element',()=>{
  const html=render([report])
  assert.equal(html.match(/<\/script>/g).length,1)
  assert.ok(!html.includes(rows[0].id))
  assert.ok(!html.includes('/*BOOT*/'))
})
test('reject empty or inconsistent summaries',()=>{
  assert.throws(()=>render([]),/EMPTY_REPORT/)
  assert.throws(()=>render([{...report,overall:{}}]),/METRICS_CHANGED/)
})
