import {compositeSuite} from './blender-composite-session.mjs'
import {groupSuite} from './pcb-group-session.mjs'
import {join} from 'node:path'
import {existsSync} from 'node:fs'
import {openCode,exportCode} from './code-session.mjs'
import {openPcb} from './pcb-session.mjs'
import {openBlender} from './blender-session.mjs'
import {exportNative} from './native-session.mjs'
import {openSearch} from './search-session.mjs'
import {serve} from './agent-environment.mjs'
import {loadPackage} from './recovery-quality.mjs'
import {splits} from './agent-prompts.mjs'

export function benchmark(base,split) {
  if (split==='groups') return groupSuite(base)
  if (split==='composite') return compositeSuite(base)
  if (!splits.includes(split)) throw Error('UNKNOWN_SPLIT')
  const root=join(base,split)
  const {groups}=loadPackage(root)
  const factories=new Map([['code',openCode],['search',openSearch],['pcb',openPcb],['blender',openBlender]])
  const tasks=groups.filter(({entry})=>entry.domain==='code'?entry.task.id.startsWith('repo-'):
    entry.domain==='search'?entry.task.id.startsWith('evidence-'):
    entry.domain==='pcb'||(entry.domain==='blender'&&entry.task.id.startsWith('B02-')))
  return {
    tasks:()=>tasks.map(({entry})=>({id:entry.id,domain:entry.domain})),
    create(id,options) {
      const group=tasks.find(g=>g.entry.id===id)
      if (!group) throw Error('UNKNOWN_OR_UNSUPPORTED_TASK')
      return factories.get(group.entry.domain)(root,group,split,options)
    }
  }
}

if (import.meta.main) {
  const [base,split,id,mode='progressive',out]=process.argv.slice(2)
  if (!id) throw Error('Usage: agent-session.mjs SPLIT_ROOT SPLIT ID [MODE] [NEW_ARTIFACT_DIR]')
  const suite=benchmark(base,split)
  const domain=suite.tasks().find(t=>t.id===id)?.domain
  if (out&&(domain==='search'||existsSync(out))) throw Error('INVALID_OUTPUT')
  const env=suite.create(id,{mode})
  try {
    await serve(env)
    if (out&&env.evaluate().status==='passed'&&env.evaluate().decision!=='refused') {
      if (domain==='code') exportCode(env,out)
      else exportNative(env,out)
    }
  } finally {env.close()}
}
