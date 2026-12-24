import {readFileSync} from 'node:fs'
import {configure} from './model-benchmark.mjs'
import {runControls} from './control-runner.mjs'

export function runModel(config,out) {
  const {input,base,scenes,pin,selector='all',client}=config
  const policy=configure(client)
  if (policy.disclosure!=='catalog') throw Error('FULL_DISCLOSURE_ONLY')
  return runControls(input,{base,scenes},out,{...policy,maxTokens:client.maxTokens??512},selector,pin)
}

if (import.meta.main) {
  const [file,out]=process.argv.slice(2)
  const result=await runModel(JSON.parse(readFileSync(file,'utf8')),out)
  console.log(result)
  if (result.errors) process.exitCode=1
}
