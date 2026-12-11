import type { Browser, BrowserContext, Page } from 'playwright-core'

export class BrowserSessions {
  private readonly contexts = new Map<string, BrowserContext>()
  constructor(private readonly browser: Browser) {}

  async create(taskId: string): Promise<Page> {
    if (!taskId || this.contexts.has(taskId)) throw new Error('BROWSER_SESSION_EXISTS')
    const context = await this.browser.newContext()
    this.contexts.set(taskId, context)
    return await context.newPage()
  }

  async close(): Promise<void> {
    await Promise.all([...this.contexts.values()].map(context => context.close()))
    this.contexts.clear()
  }
}
