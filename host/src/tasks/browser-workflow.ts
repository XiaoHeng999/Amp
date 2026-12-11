import type { Browser, BrowserContext, Page } from 'playwright-core'

export class BrowserSessions {
  private readonly contexts = new Map<string, BrowserContext>()
  private readonly pages = new Map<string, Page>()
  constructor(private readonly browser: Browser) {}

  async create(taskId: string): Promise<Page> {
    if (!taskId || this.contexts.has(taskId)) throw new Error('BROWSER_SESSION_EXISTS')
    const context = await this.browser.newContext()
    this.contexts.set(taskId, context)
    const page = await context.newPage()
    this.pages.set(taskId, page)
    return page
  }

  async navigate(taskId: string, address: string): Promise<string> {
    const page = this.pages.get(taskId)
    if (!page) throw new Error('BROWSER_SESSION_NOT_FOUND')
    const url = new URL(address)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('INVALID_BROWSER_URL')
    await page.goto(url.href, { waitUntil: 'domcontentloaded' })
    return page.url()
  }

  async readPage(taskId: string): Promise<{ url: string; text: string }> {
    const page = this.pages.get(taskId)
    if (!page || page.url() === 'about:blank') throw new Error('BROWSER_PAGE_NOT_READY')
    return { url: page.url(), text: (await page.locator('body').innerText()).trim() }
  }

  async fillField(taskId: string, selector: string, value: string): Promise<string> {
    const page = this.pages.get(taskId)
    if (!page) throw new Error('BROWSER_SESSION_NOT_FOUND')
    if (!selector || typeof value !== 'string') throw new Error('INVALID_FIELD')
    const field = page.locator(selector)
    await field.fill(value)
    return await field.inputValue()
  }

  async close(): Promise<void> {
    await Promise.all([...this.contexts.values()].map(context => context.close()))
    this.contexts.clear()
    this.pages.clear()
  }
}
