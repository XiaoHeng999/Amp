import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

export const executablePath = process.env.AMP_TEST_EXECUTABLE
  ? resolve(process.env.AMP_TEST_EXECUTABLE)
  : fileURLToPath(new URL(process.platform === 'win32'
    ? '../release/win-unpacked/Amp.exe'
    : '../release/linux-unpacked/amp-desktop',import.meta.url))

export function profileArgs(directory) {
  return ['--user-data-dir='+directory,...(process.platform === 'linux' ? ['--no-sandbox'] : [])]
}
