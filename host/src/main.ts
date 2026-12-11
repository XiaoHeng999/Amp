import { loadPi } from './pi.js'

const pi = loadPi()
console.log(JSON.stringify({ service: 'amp-host', pid: process.pid, piVersion: pi.version }))
