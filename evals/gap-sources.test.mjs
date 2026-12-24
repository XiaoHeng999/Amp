import {test} from 'node:test'
import assert from 'node:assert/strict'
import {freshSources} from './gap-sources.mjs'
import {relation} from './blender-relations.mjs'
import {designRepo} from './repo-recovery.mjs'

test('fresh generation rejects invalid seed ranges before creating files',async()=>{
  for (const seed of [-1,1.2,Number.MAX_SAFE_INTEGER]) await assert.rejects(freshSources(null,seed),/INVALID_SEED/)
})
test('default seeds exercise all modules and distinct scene layouts',()=>{
  const seeds=[96009,96010,96011]
  assert.equal(new Set(seeds.map(s=>designRepo(s).file)).size,3)
  const old=[42,43,44].map(s=>relation(s).layout)
  for (const seed of seeds) for (const layout of old) assert.notDeepEqual(relation(seed).layout,layout)
})
