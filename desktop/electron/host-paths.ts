import path from 'node:path'

export function hostEntry(options: { isPackaged: boolean; resourcesPath: string; mainDir: string }): string {
  return options.isPackaged
    ? path.join(options.resourcesPath, 'host', 'dist', 'src', 'main.js')
    : path.resolve(options.mainDir, '../../../host/dist/src/main.js')
}
