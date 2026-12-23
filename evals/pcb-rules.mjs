// Only run with locally generated, trusted projects.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {runKiCad} from '../host/dist/src/domains/pcb/kicad.js'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'
import {compareChecks,summarizeCheck} from '../host/dist/src/domains/pcb/rule-report.js'

const [input,output]=process.argv.slice(2)
if(!input||!output) throw Error('node evals/pcb-rules.mjs SUITE NEW_OUTPUT')
const root=resolve(input)
const binary=process.env.AMP_KICAD_CLI||'kicad-cli'
const {seed,expected}=JSON.parse(readFileSync(join(root,'suite.json'),'utf8'))
const cases=['blank','open','base','clearance','routed','disconnected','dangling','no_schematic']
const save=(name,data)=>writeFileSync(join(output,name+'.json'),JSON.stringify(data,null,2)+'\n',{flag:'wx'})
mkdirSync(output)
const rows=[],reports=new Map()
for (const name of cases) {
  for(const [i,kind] of ['drc','erc'].entries()) {
    const wanted=expected[name]?.[i]
    const row={name,kind,wanted,pass:false}
    rows.push(row)
    try {
      const project=readPcbProject(join(root,name),'demo')
      const run=await runKiCad(binary,project,kind)
      const key=name+'-'+kind
      row.status=run.status
      row.exitCode=run.exitCode
      if (run.raw) writeFileSync(join(output,key+'.raw.json'),run.raw,{flag:'wx'})
      if(run.status!=='completed') {
        row.detail=run.detail
        row.pass=wanted==='not_applicable'&&run.status==='not_applicable'
        continue
      }
      const report=summarizeCheck(run,project)
      save(key,report)
      reports.set(key,report)
      row.status=report.status
      row.rules=report.findings.map(f=>f.rule)
      row.version=report.version
      row.pass=wanted==='clean'?report.status==='clean':wanted==='no_errors'?report.errors===0:
        report.findings.some(f=>f.rule===wanted&&f.severity==='error')
    } catch(err) {row.error=err.message}
  }
}
const mutations=[]
for (const [base,variant,kind] of [['blank','open','drc'],['base','clearance','drc'],
  ['routed','disconnected','drc'],['blank','dangling','erc']]) {
  const result={base,variant,kind,pass:false}
  mutations.push(result)
  try {
    const before=reports.get(base+'-'+kind), after=reports.get(variant+'-'+kind)
    if (!before || !after) throw Error('CHECK_NOT_COMPLETED')
    const delta=compareChecks(before,after)
    save(variant+'-diff',delta)
    result.added=delta.added.map(f=>f.rule)
    result.pass=result.added.includes(expected[variant][kind==='drc'?0:1])
  } catch(err) {result.error=err.message}
}
const summary={seed,total:rows.length,completed:reports.size,passed:rows.filter(r=>r.pass).length,
  mutations,rows}
save('summary',summary)
console.log(JSON.stringify({total:rows.length,completed:reports.size,passed:summary.passed,mutations},null,2))
if(rows.some(r=>!r.pass)||mutations.some(r=>!r.pass)) process.exitCode=1
