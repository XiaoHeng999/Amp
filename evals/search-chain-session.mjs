import {serve} from './agent-environment.mjs'
import {searchEnvironment} from './search-session.mjs'
import {designChain} from './search-chain.mjs'
import {readBatch} from './model-pairs.mjs'
import {fingerprint} from './native-duplicates.mjs'

export function openChain(row,mode='progressive') {
  const {seed,hop,trap,key}=row
  const task=designChain(seed,hop,trap)
  if (key!==fingerprint([seed,hop,trap,task])) throw Error('CHAIN_CHANGED')
  const {instruction,docs,required,answer}=task
  return searchEnvironment(instruction,docs,required,answer,{mode})
}

if (import.meta.main) {
  const [root,index,mode]=process.argv.slice(2)
  const row=readBatch(root,'chains','amp.chain.v1')[index]
  if (!row||!/^([1-9]\d*|0)$/.test(index)) throw Error('INVALID_INDEX')
  await serve(openChain(row,mode))
}
