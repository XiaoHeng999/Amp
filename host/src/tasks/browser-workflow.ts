import type { Browser, BrowserContext, Page } from 'playwright-core'
import { randomUUID } from 'node:crypto'

interface Submission { taskId: string; formSelector: string; target: string; method: string; fields: Record<string, string> }
export interface BrowserCapture { sourceUrl: string; resultUrl: string; screenshot: Buffer }

export class BrowserSessions {
  private readonly contexts = new Map<string, BrowserContext>()
  private readonly pages = new Map<string, Page>()
  private readonly submissions = new Map<string, Submission>()
  private readonly resultSources = new Map<string, string>()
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

  async requestSubmission(taskId: string, formSelector: string, fields: Record<string, string>): Promise<string> {
    const page = this.pages.get(taskId)
    if (!page) throw new Error('BROWSER_SESSION_NOT_FOUND')
    const form = page.locator(formSelector)
    if (await form.count() !== 1) throw new Error('FORM_NOT_UNIQUE')
    const target = new URL((await form.getAttribute('action')) ?? '', page.url()).href
    const method = ((await form.getAttribute('method')) ?? 'get').toLowerCase()
    for (const [name, value] of Object.entries(fields)) {
      if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(name) || await form.locator(`[name="${name}"]`).inputValue() !== value) throw new Error('FORM_FIELDS_CHANGED')
    }
    const id = randomUUID()
    this.submissions.set(id, { taskId, formSelector, target, method, fields: { ...fields } })
    return id
  }

  async resolveSubmission(id: string, approved: boolean): Promise<string | null> {
    const submission = this.submissions.get(id)
    if (!submission) throw new Error('SUBMISSION_NOT_FOUND')
    this.submissions.delete(id)
    if (!approved) return null
    const page = this.pages.get(submission.taskId)
    if (!page) throw new Error('BROWSER_SESSION_NOT_FOUND')
    const form = page.locator(submission.formSelector)
    if (await form.count() !== 1 || new URL((await form.getAttribute('action')) ?? '', page.url()).href !== submission.target || ((await form.getAttribute('method')) ?? 'get').toLowerCase() !== submission.method) throw new Error('FORM_CHANGED')
    for (const [name, value] of Object.entries(submission.fields)) if (await form.locator(`[name="${name}"]`).inputValue() !== value) throw new Error('FORM_FIELDS_CHANGED')
    const sourceUrl = page.url()
    await form.locator('button[type="submit"]').click()
    this.resultSources.set(submission.taskId, sourceUrl)
    return page.url()
  }

  async captureResult(taskId: string): Promise<BrowserCapture> {
    const page = this.pages.get(taskId)
    const sourceUrl = this.resultSources.get(taskId)
    if (!page || !sourceUrl) throw new Error('BROWSER_RESULT_NOT_FOUND')
    return { sourceUrl, resultUrl: page.url(), screenshot: await page.screenshot({ fullPage: true }) }
  }

  async close(): Promise<void> {
    await Promise.all([...this.contexts.values()].map(context => context.close()))
    this.contexts.clear()
    this.pages.clear()
    this.submissions.clear()
    this.resultSources.clear()
  }
}
