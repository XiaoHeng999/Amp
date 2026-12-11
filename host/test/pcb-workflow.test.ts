import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readPcbProject, snapshotPcbProject } from '../src/tasks/pcb-workflow.js'

await test('08.25 KiCad reader lists board and project files needed for the sample', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pcb-'))
  try {
    writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (version 20211014) (generator pcbnew) (gr_rect (start 0 0) (end 10 10) (layer "Edge.Cuts")))')
    writeFileSync(join(dir, 'sample.kicad_pro'), '{}')
    assert.deepEqual(readPcbProject(dir, 'sample').files, ['sample.kicad_pcb', 'sample.kicad_pro'])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

await test('08.26 a versioned KiCad snapshot opens independently of its source', () => {
  const dir = mkdtempSync(join(tmpdir(), 'amp-pcb-'))
  try {
    writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (version 20211014) (generator pcbnew))')
    writeFileSync(join(dir, 'sample.kicad_pro'), '{}')
    const snapshot = snapshotPcbProject(readPcbProject(dir, 'sample'), join(dir, 'versions'), 1)
    writeFileSync(join(dir, 'sample.kicad_pcb'), '(kicad_pcb (version 20211014) (generator changed))')
    assert.match(readPcbProject(snapshot.path, 'sample').board, /generator pcbnew/)
    assert.notEqual(readFileSync(join(dir, 'sample.kicad_pcb'), 'utf8'), readFileSync(join(snapshot.path, 'sample.kicad_pcb'), 'utf8'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
