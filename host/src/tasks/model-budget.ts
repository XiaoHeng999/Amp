export class ModelBudget {
  private turns = 0
  constructor(readonly maxTurns: number) {
    if (!Number.isSafeInteger(maxTurns) || maxTurns < 1) throw new Error('INVALID_MODEL_BUDGET')
  }
  claimTurn(): boolean {
    if (this.turns >= this.maxTurns) return false
    this.turns += 1
    return true
  }
  get usedTurns(): number { return this.turns }
  get stopReason(): 'budget_exhausted' | null { return this.turns >= this.maxTurns ? 'budget_exhausted' : null }
}
