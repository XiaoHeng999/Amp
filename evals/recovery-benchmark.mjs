import {adapters} from './engineering-recovery.mjs'
import {code} from './code-recovery.mjs'
import {search} from './search-recovery.mjs'
import {runSuite} from './recovery-suite.mjs'

const [out,first='42',count='3']=process.argv.slice(2)
if (!out) throw Error('Usage: recovery-benchmark.mjs NEW_DIR [FIRST] [COUNT]')
const native=adapters({cli:process.env.AMP_KICAD_CLI,python:process.env.AMP_PCB_PYTHON,
  binary:process.env.AMP_BLENDER_BIN})
const summary=await runSuite([...native,code,search],out,Number(first),Number(count))
console.log(summary)
if (summary.overall.total!==summary.overall.passed) process.exitCode=1
