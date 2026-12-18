import type { Server } from 'node:http'
import type { TestContext } from 'node:test'
import { chromium } from 'playwright-core'

export async function launchTestBrowser(t: TestContext, server: Server) {
  t.after(() => new Promise<void>(resolve => { server.close(() => resolve()) }))
  return chromium.launch(process.platform === 'win32'
    ? { channel: 'msedge', headless: true }
    : { executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
}
