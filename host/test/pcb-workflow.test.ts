import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readPcbProject } from '../src/tasks/pcb-workflow.js'

await test('08.25 KiCad reader lists board and project files needed for the sample', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pcb-'))
  try {
    writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (version 20211014) (generator pcbnew) (gr_rect (start 0 0) (end 10 10) (layer "Edge.Cuts")))')
    writeFileSync(join(dir, 'sample.kicad_pro'), '{}')
    assert.deepEqual(readPcbProject(dir, 'sample').files, ['sample.kicad_pcb', 'sample.kicad_pro'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
