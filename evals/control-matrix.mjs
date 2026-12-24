import {mkdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {configure} from './model-benchmark.mjs'
import {runModel} from './control-model.mjs'
import {save} from './recovery-suite.mjs'

export function plan({datasets,clients,strategies}) {
  for (const names of [datasets.map(d=>d.name),clients.map(c=>c.name),strategies])
    if (!names.length||names.some(n=>typeof n!=='string'||!/^\w[\w-]*$/.test(n))||
        new Set(names).size!==names.length) throw Error('INVALID_MATRIX')
  if (strategies.some(s=>!['full','progressive','preview'].includes(s))) throw Error('INVALID_STRATEGY')
  const jobs=[]
  for (const dataset of datasets) for (const client of clients) for (const strategy of strategies)
    jobs.push({dir:[dataset.name,client.name,strategy].join('.'),config:{...dataset,client,strategy}})
  return jobs
}

export async function matrix(config,out) {
  const jobs=plan(config)
  config.clients.forEach(configure)
  if (config.clients.some(c=>c.disclosure==='preview')&&config.strategies.some(s=>s!=='preview'))
    throw Error('CONFLICTING_DISCLOSURE')
  mkdirSync(out)
  const results=[]
  for (const {dir,config:settings} of jobs) {
    const result=await runModel(settings,join(out,dir))
    results.push({dir,group:settings.name,strategy:settings.strategy,...result})
  }
  save(join(out,'matrix.json'),results)
  return results
}
if (import.meta.main) {
  const [file,out]=process.argv.slice(2)
  const results=await matrix(JSON.parse(readFileSync(file)),out)
  console.table(results.map(({dir,total,passed,errors})=>({dir,total,passed,errors})))
  if (results.some(r=>r.errors)) process.exitCode=1
}
