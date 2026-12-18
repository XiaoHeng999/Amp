// Run against the unpacked build on the current OS, without shell-specific tools.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { executablePath } from './packaged.mjs'

const desktop = fileURLToPath(new URL('../',import.meta.url))
const out = resolve(desktop,'../evals/reports',process.platform+'-'+Date.now())
mkdirSync(out,{recursive:true})
console.log(out)
const env = {...process.env,AMP_EVAL_EVIDENCE:out}
delete env.AMP_DESKTOP_LIVE
delete env.DEEPSEEK_API_KEY
const live = process.argv.includes('--live')
const result = {platform:process.platform,executablePath,passed:[],complete:false}
try {
  for (const name of ['package','task','workbench','fault','workbench-cases','layout','theme','chat-ui','workspace-ui','task-navigation','interactions','training',...(live?['live']:[])]) {
    console.log(name)
    const json = join(out,(name==='live'?'desktop-live':name)+'.json')
    const script = name==='fault'?'workbench':name
    const args = ['layout','theme','chat-ui','workspace-ui','task-navigation','interactions','training','live'].includes(name)
      ? [join(desktop,'scripts','smoke-'+name+'.mjs')]
      : [join(desktop,'dist-electron/scripts','smoke-'+script+'.js'),executablePath,json,...(name==='fault'?['--fault']:[])]
    execFileSync(process.execPath,args,{env:name==='live'?{...env,DEEPSEEK_API_KEY:process.env.DEEPSEEK_API_KEY}:env,stdio:'inherit'})
    const report = JSON.parse(readFileSync(json,'utf8'))
    if (!(name==='live'?report.status==='PASS':report.passed===true)) throw Error(name+' did not pass')
    result.passed.push(name)
  }
  result.complete=true
} finally {
  writeFileSync(join(out,'desktop-suite.json'),JSON.stringify(result,null,2))
}
