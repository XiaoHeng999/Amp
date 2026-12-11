import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

let count = 0
async function check(target) {
  if ((await stat(target)).isDirectory()) {
    for (const name of await readdir(target)) await check(join(target, name))
  } else if (/\.(?:c|m)?js$/.test(target)) {
    execFileSync(process.execPath, ['--check', target], { stdio: 'inherit' })
    count++
  }
}
for (const target of process.argv.slice(2)) await check(target)
if (count === 0) throw new Error('No JavaScript found for syntax verification')
console.log(`Syntax checked ${count} JavaScript files`)
