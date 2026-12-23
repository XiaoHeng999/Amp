import {test} from 'node:test'
import assert from 'node:assert/strict'
import {analyzeOutline} from '../src/domains/pcb/outline.js'

const edge='(layer "Edge.Cuts")'
const line=(a:string,b:string)=>`(gr_line (start ${a}) (end ${b}) ${edge})`
const rect=`(gr_rect (start -10 -3)\n (end 20 12) ${edge})`
const report=(body:string)=>analyzeOutline('(kicad_pcb '+body+')').report

await test('17.24b closed, tolerance, gaps, duplicates, crossings and unknown primitives',()=>{
  const three=line('0 0','0 5')+line('0 5','5 5')+line('5 5','5 0')
  assert.equal(report(three).gaps.length,2)
  assert.equal(report(three+line('5 0','0.0005 0')).status,'closed')
  assert.equal(report(three+line('5 0','0.002 0')).status,'open')
  assert.equal(report(three+line('0 5','0 0')).status,'duplicate')
  assert.equal(report(line('0 0','5 5')+line('0 5','5 0')).status,'intersection')
  assert.equal(report(`(gr_poly ${edge})`).status,'unsupported')
  assert.equal(report(`(footprint "X" (fp_line ${edge}))`).status,'unsupported')
  assert.equal(report('').status,'missing')
})

await test('17.24b circular slot, negative coordinates and arc extrema',()=>{
  const slot=`(gr_circle (center 3 3) (end 4 3) ${edge})`
  assert.partialDeepStrictEqual(report(rect+slot),{status:'closed',slots:1,loops:2,
    bounds:{minX:-10,minY:-3,maxX:20,maxY:12}})
  assert.equal(report(rect+slot.replace('3 3','30 3').replace('4 3','31 3')).status,'multiple_regions')
  const arc=`(gr_arc (start 0 0) (mid 5 -5) (end 10 0) ${edge})`
  assert.partialDeepStrictEqual(report(arc+line('10 0','0 0')),{status:'closed',bounds:{minY:-5,maxX:10}})
  assert.equal(report(arc.replace('5 -5','5 0')).status,'unsupported')
})
