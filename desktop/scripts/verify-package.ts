import { access, readFile } from 'node:fs/promises'
import path from 'node:path'

export default async function verifyPackage(context: { appOutDir: string }): Promise<void> {
  const root = path.join(context.appOutDir, 'resources/host')
  await access(path.join(root, 'dist/src/main.js'))
  const manifest: unknown = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
  const pi: unknown = JSON.parse(await readFile(path.join(root, 'node_modules/@earendil-works/pi-agent-core/package.json'), 'utf8'))
  if (typeof manifest !== 'object' || manifest === null || !('dependencies' in manifest)) throw new Error('Missing Host dependencies')
  const deps = manifest.dependencies
  if (typeof deps !== 'object' || deps === null || !('@earendil-works/pi-agent-core' in deps) || typeof pi !== 'object' || pi === null || !('version' in pi) || pi.version !== deps['@earendil-works/pi-agent-core']) throw new Error('Packaged Pi version does not match Host pin')
}
