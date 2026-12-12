import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'
import { BrowserSessions } from '../src/domains/browser/browser-workflow.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../src/storage/database.js'
import { createTask } from '../src/tasks/task-service.js'
import { registerBrowserResult, listBrowserResults } from '../src/domains/browser/browser-results.js'

await test('08.08 two tasks have isolated browser storage', async () => {
  const server = createServer((_request, response) => { response.end('<html><body>fixture</body></html>') })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing address')
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
  try {
    const sessions = new BrowserSessions(browser)
    const first = await sessions.create('task-a')
    const second = await sessions.create('task-b')
    const url = `http://127.0.0.1:${address.port}`
    await first.goto(url)
    await second.goto(url)
    await first.evaluate(() => { localStorage.setItem('sample', 'from-a') })
    assert.equal(await second.evaluate(() => localStorage.getItem('sample')), null)
    await sessions.close()
  } finally { await browser.close(); await new Promise<void>(resolve => { server.close(() => resolve()) }) }
})

await test('08.09 navigation returns the page actually reached', async () => {
  const server = createServer((request, response) => {
    if (request.url === '/start') { response.writeHead(302, { Location: '/final' }).end(); return }
    response.end('<html><body>final</body></html>')
  })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing address')
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
  try {
    const sessions = new BrowserSessions(browser)
    await sessions.create('task-a')
    assert.equal(await sessions.navigate('task-a', `http://127.0.0.1:${address.port}/start`), `http://127.0.0.1:${address.port}/final`)
    await sessions.close()
  } finally { await browser.close(); await new Promise<void>(resolve => { server.close(() => resolve()) }) }
})

await test('08.10 page reading returns requirement text with its source URL', async () => {
  const server = createServer((_request, response) => { response.end('<html><body><main>Requirement: use blue</main></body></html>') })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing address')
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
  try {
    const sessions = new BrowserSessions(browser)
    await sessions.create('task-a')
    const url = await sessions.navigate('task-a', `http://127.0.0.1:${address.port}/requirements`)
    assert.deepEqual(await sessions.readPage('task-a'), { url, text: 'Requirement: use blue' })
    await sessions.close()
  } finally { await browser.close(); await new Promise<void>(resolve => { server.close(() => resolve()) }) }
})

await test('08.11 filling a field does not submit the form', async () => {
  let submissions = 0
  const server = createServer((request, response) => {
    if (request.method === 'POST') submissions += 1
    response.end('<html><body><form method="post"><input name="sample"><button>Submit</button></form></body></html>')
  })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing address')
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
  try {
    const sessions = new BrowserSessions(browser)
    await sessions.create('task-a')
    await sessions.navigate('task-a', `http://127.0.0.1:${address.port}`)
    assert.equal(await sessions.fillField('task-a', 'input[name="sample"]', 'hello'), 'hello')
    assert.equal(submissions, 0)
    await sessions.close()
  } finally { await browser.close(); await new Promise<void>(resolve => { server.close(() => resolve()) }) }
})

await test('08.12 rejected submission does nothing and approved identical form submits once', async () => {
  let submissions = 0
  const server = createServer((request, response) => {
    if (request.method === 'POST') { submissions += 1; response.end('Done'); return }
    response.end('<html><body><form action="/submit" method="post"><input name="sample"><button type="submit">Submit</button></form></body></html>')
  })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing address')
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
  try {
    const sessions = new BrowserSessions(browser)
    await sessions.create('task-a')
    await sessions.navigate('task-a', `http://127.0.0.1:${address.port}`)
    await sessions.fillField('task-a', 'input[name="sample"]', 'hello')
    const rejected = await sessions.requestSubmission('task-a', 'form', { sample: 'hello' })
    await sessions.resolveSubmission(rejected, false)
    assert.equal(submissions, 0)
    const approved = await sessions.requestSubmission('task-a', 'form', { sample: 'hello' })
    await sessions.resolveSubmission(approved, true)
    assert.equal(submissions, 1)
    await sessions.close()
  } finally { await browser.close(); await new Promise<void>(resolve => { server.close(() => resolve()) }) }
})

await test('08.13 Task can open a result snapshot with its source page', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-browser-result-'))
  const db = openDatabase(dir)
  const { taskId } = createTask(db, dir, 'browser-result', 'submit fixture')
  const server = createServer((request, response) => { response.end(request.method === 'POST' ? '<html><body>Done</body></html>' : '<html><body><form method="post"><input name="sample"><button type="submit">Submit</button></form></body></html>') })
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing address')
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] })
  try {
    const sessions = new BrowserSessions(browser)
    await sessions.create(taskId)
    const source = await sessions.navigate(taskId, `http://127.0.0.1:${address.port}`)
    await sessions.fillField(taskId, 'input[name="sample"]', 'hello')
    const approval = await sessions.requestSubmission(taskId, 'form', { sample: 'hello' })
    await sessions.resolveSubmission(approval, true)
    const capture = await sessions.captureResult(taskId)
    const result = registerBrowserResult(db, taskId, capture)
    assert.equal(result.sourceUrl, source)
    assert.equal(listBrowserResults(db, taskId)[0]?.screenshotId, result.screenshotId)
    assert.ok(result.screenshot.length > 0)
    await sessions.close()
  } finally { await browser.close(); db.close(); rmSync(dir, { recursive: true, force: true }); await new Promise<void>(resolve => { server.close(() => resolve()) }) }
})
