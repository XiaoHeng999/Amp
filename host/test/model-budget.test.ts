import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ModelBudget } from '../src/tasks/model-budget.js'

await test('05.02 budget prevents the next model request and reports the stop reason', () => {
  const budget = new ModelBudget(2)
  assert.equal(budget.claimTurn(), true)
  assert.equal(budget.claimTurn(), true)
  assert.equal(budget.claimTurn(), false)
  assert.equal(budget.usedTurns, 2)
  assert.equal(budget.stopReason, 'budget_exhausted')
  assert.throws(() => new ModelBudget(0), /INVALID_MODEL_BUDGET/)
})
