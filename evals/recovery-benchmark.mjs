import {repo} from './repo-recovery.mjs'
import {evidenceSearch} from './evidence-recovery.mjs'
import {adapters} from './engineering-recovery.mjs'
import {code} from './code-recovery.mjs'
import {search} from './search-recovery.mjs'
import {runSuite} from './recovery-suite.mjs'

const [out,first='42',count='3',mode='classic']=process.argv.slice(2)
if (!out) throw Error('Usage: recovery-benchmark.mjs NEW_DIR [FIRST] [COUNT] [classic|extended]')
const native=adapters({cli:process.env.AMP_KICAD_CLI,python:process.env.AMP_PCB_PYTHON,
  binary:process.env.AMP_BLENDER_BIN})
if (!['classic','extended'].includes(mode)) throw Error('INVALID_MODE')
const extra=mode==='extended'?[repo,evidenceSearch]:[code,search]
const summary=await runSuite([...native,...extra],out,Number(first),Number(count))
console.log(summary)
if (summary.overall.total!==summary.overall.passed) process.exitCode=1
