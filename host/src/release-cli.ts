import { DatabaseSync } from 'node:sqlite'
import { cacheReport, contextReport } from './conversations/meter.js'
import { resolve } from 'node:path'
import { openDatabase } from './storage/database.js'
import { createReleaseBackup, restoreReleaseBackup } from './storage/release-backup.js'
import { exportRunDiagnosis } from './tasks/release-diagnostics.js'

async function main(args: string[]): Promise<void> {
  const [command, ...values] = args
  if ((command === 'cache-report' || command === 'context-report') && values.length === 2 && values[0] && values[1]) {
    const db = new DatabaseSync(resolve(values[0],'amp.sqlite'),{readOnly:true})
    try {
      if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=60').get()) throw new Error('CACHE_METRICS_UNAVAILABLE')
      if (command==='context-report' && !db.prepare('SELECT 1 FROM schema_migrations WHERE version=61').get()) throw new Error('CONTEXT_METRICS_UNAVAILABLE')
      const report=command==='context-report'?contextReport:cacheReport
      console.log(JSON.stringify(report(db,resolve(values[1]))))
    } finally { db.close() }
    return
  }
  if (command === 'backup' && values.length === 2 && values[0] && values[1]) {
    const db = openDatabase(resolve(values[0]))
    try { console.log(await createReleaseBackup(db, resolve(values[1]))) }
    finally { db.close() }
    return
  }
  if (command === 'restore' && values.length === 2 && values[0] && values[1]) {
    const db = await restoreReleaseBackup(resolve(values[0]), resolve(values[1]))
    db.close()
    console.log(resolve(values[1]))
    return
  }
  if (command === 'diagnose' && values.length === 3 && values[0] && values[1] && values[2]) {
    const db = openDatabase(resolve(values[0]))
    try {
      const report = exportRunDiagnosis(db, resolve(values[1]), values[2])
      if (!report) throw new Error('RUN_NOT_FOUND')
      console.log(report)
    } finally { db.close() }
    return
  }
  throw new Error('Usage: release-cli <context-report dataDir workspace | cache-report dataDir workspace | backup dataDir backupDir | restore backupDir dataDir | diagnose dataDir workspace runId>')
}

main(process.argv.slice(2)).catch((error: unknown) => { console.error(error); process.exitCode = 1 })
