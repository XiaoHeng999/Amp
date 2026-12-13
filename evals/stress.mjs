import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, statfsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startHost } from '../host/dist/src/server.js'
import { openDatabase } from '../host/dist/src/storage/database.js'
import { getTask, getEvents } from '../host/dist/src/tasks/task-service.js'

const dir = mkdtempSync(join(tmpdir(), 'amp-load-'))
const size = Number(process.argv[5])
const end = Date.now() + Number(process.argv[6]) * 1000
const report = []
const target = join(process.env.AMP_EVAL_EVIDENCE, 'stress.json')
let total = 0
try {
  do {
    const disk = statfsSync(dir)
    assert.ok(disk.bavail * disk.bsize > 2 ** 31, 'low disk space')
    const host = await startHost({ dataDir: dir, port: 0 })
    const expected = new Map()
    try {
      for (const concurrency of [1, 5, 10, 20]) {
        const times = []
        const start = performance.now()
        let index = 0
        const limit = Math.floor(size / 4) + (size % 4 > [1, 5, 10, 20].indexOf(concurrency) ? 1 : 0)
        if (!limit) continue
        async function worker() {
          while (index++ < limit) {
            const id = String(++total)
            const before = performance.now()
            const response = await fetch(host.url + '/commands', {
              method: 'POST',
              headers: { 'content-type': 'application/json', 'x-amp-workspace': dir },
              body: JSON.stringify({ version: 1, command: 'task.create', goal: '任务' + id, requestId: id }),
            })
            assert.equal(response.status, 200)
            const { taskId } = await response.json()
            assert.ok(taskId && !expected.has(taskId))
            expected.set(taskId, id)
            times.push(performance.now() - before)
          }
        }
        await Promise.all(Array.from({ length: concurrency }, worker))
        const elapsed = performance.now() - start
        times.sort((a, b) => a - b)
        const p = (q) => +times[Math.ceil(times.length * q) - 1].toFixed(2)
        report.push({
          total,
          concurrency,
          count: times.length,
          perSecond: Math.round((times.length * 1000) / elapsed),
          p50ms: p(0.5),
          p95ms: p(0.95),
          p99ms: p(0.99),
          maxMs: p(1),
          rss: process.memoryUsage().rss,
          descriptors: readdirSync('/proc/self/fd').length,
        })
      }
    } finally {
      await host.close()
    }
    const db = openDatabase(dir)
    try {
      assert.equal(db.prepare('select count(*) n from tasks').get().n, total)
      for (const [task, id] of expected) {
        assert.equal(getTask(db, dir, task).goal, '任务' + id)
        assert.equal(getEvents(db, dir, task, 0).length, 1)
      }
    } finally {
      db.close()
    }
    writeFileSync(target, JSON.stringify(report, null, 2))
    if (Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 1000))
  } while (Date.now() < end)
  console.log('verified', total)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
