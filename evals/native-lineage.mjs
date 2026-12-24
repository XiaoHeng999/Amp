import {join} from 'node:path'
import {isDeepStrictEqual as equal} from 'node:util'
import {loadPackage} from './recovery-quality.mjs'
import {render,splits} from './agent-prompts.mjs'
import {variants} from './native-synthesis.mjs'

export function sources(base) {
  return splits.flatMap(split=>loadPackage(join(base,split)).groups
    .filter(({entry:e})=>e.domain==='pcb'||(e.domain==='blender'&&e.task.id.startsWith('B02-')))
    .map(({entry,primary})=>({split,entry,primary})))
}

export function lineage(rows,catalog) {
  const issues=[],seen=new Set(),lookup=new Map()
  for (const field of ['source','sourceDigest','primary']) {
    const key=({entry,primary})=>({source:entry.id,sourceDigest:entry.task.sourceDigest,primary})[field]
    for (const [value,group] of Map.groupBy(catalog,key)) {
      if (new Set(group.map(g=>g.split)).size>1)
        issues.push({code:'CROSS_SPLIT',field,value,sources:group.map(g=>[g.split,g.entry.id])})
    }
  }
  for (const item of catalog) lookup.set(item.split+'/'+item.entry.id,item.entry)
  for (const {id,split,domain,provenance:p,initial,profile} of rows) {
    const key=JSON.stringify([id,profile])
    if (seen.has(key)) issues.push({id,code:'CONFLICTING_PAIR'})
    seen.add(key)
    const source=lookup.get(split+'/'+p.source)
    if (!source||source.domain!==domain) {issues.push({id,code:'SOURCE_SPLIT_MISMATCH'});continue}
    if (!Number.isInteger(p.index)||p.index<0||p.index>=16||!Number.isSafeInteger(p.seed)||p.seed<0) {
      issues.push({id,code:'INVALID_VARIANT'});continue
    }
    const variant=variants(source,p.seed,p.index+1)[p.index]
    if (variant.id!==id||!equal(variant.provenance,p)||render(variant.entry,split)!==initial.instruction)
      issues.push({id,code:'LINEAGE_MISMATCH'})
  }
  return issues
}
