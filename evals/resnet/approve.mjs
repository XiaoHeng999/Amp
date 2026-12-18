import {openDatabase} from '../../host/dist/src/storage/database.js'
import {getAction,approveAction} from '../../host/dist/src/tools/actions.js'
import {resolve,join} from 'node:path'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const [folder,reviewedHash]=process.argv.slice(2)
const dir=resolve(folder), workspace=join(dir,'project')
const {actionId,sha256}=JSON.parse(readFileSync(join(dir,'generation.json'),'utf8'))
const db=openDatabase(dir)
try {
  const action=getAction(db,workspace,actionId)
  assert.equal(action.target,'train.py')
  assert.equal(createHash('sha256').update(action.proposed.bytes).digest('hex'),reviewedHash)
  assert.equal(sha256,reviewedHash)
  const result=approveAction(db,workspace,actionId,'desktop-user')
  assert.equal(result.status,'completed')
  assert.equal(result.attemptCount,1)
  assert.deepEqual(readFileSync(join(workspace,'train.py')),action.proposed.bytes)
  console.log('Approved, verified byte for byte',sha256)
} finally {db.close()}
