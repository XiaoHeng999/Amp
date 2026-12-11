import { cp, mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

export async function stageHost(source: string, target: string): Promise<void> {
  await rm(target, { recursive: true, force: true })
  await mkdir(path.join(target, 'dist'), { recursive: true })
  await cp(path.join(source, 'dist/src'), path.join(target, 'dist/src'), { recursive: true })
  for (const name of ['package.json', 'package-lock.json']) await cp(path.join(source, name), path.join(target, name))
}

async function main(): Promise<void> {
  const desktop = path.resolve(__dirname, '../..')
  const target = path.join(desktop, '.host-stage')
  await stageHost(path.resolve(desktop, '../host'), target)
  const npm = process.env.npm_execpath
  if (!npm) throw new Error('Run this script through npm run stage:host')
  execFileSync(process.execPath, [npm, 'ci', '--omit=dev', '--ignore-scripts'], { cwd: target, stdio: 'inherit' })
}
if (require.main === module) main().catch((error: unknown) => { console.error(error); process.exitCode = 1 })
