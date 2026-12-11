import { loadPi } from './pi.js'

import { prepareConfig } from './config.js'

const config = await prepareConfig(process.argv.slice(2))
const pi = loadPi()
console.log(JSON.stringify({ service: 'amp-host', pid: process.pid, piVersion: pi.version, dataDir: config.dataDir }))
