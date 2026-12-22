// Bounded, zero-initialized integer sums. Neither the task name nor a reference
// implementation is available here. A unique fit is evidence, not a verdict.
export function accumulatorHypothesis(tests:readonly (readonly [unknown,unknown])[]) {
  if (!tests.length || tests.length>256) return
  const cases:{steps:number[];expected:number}[]=[]
  let low=Infinity, high=-Infinity, remaining=4096
  for (const [input,expected] of tests) {
    if (!Array.isArray(input) || input.length>remaining || typeof expected!=='number' ||
        !Number.isSafeInteger(expected) || !Array.from(input as unknown[]).every(Number.isSafeInteger)) return
    remaining-=input.length
    low=Math.min(low,expected)
    high=Math.max(high,expected)
    cases.push({steps:input as number[],expected})
  }
  const width=high-low+1
  if (low>0 || high<0 || width<2 || !Number.isSafeInteger(width)) return
  const singles=cases.filter(c=>c.steps.length===1)
  if (!singles.some(c=>Number(c.steps[0])<low && c.expected===low) ||
      !singles.some(c=>Number(c.steps[0])>high && c.expected===high)) return

  const clamp=(n:number)=>Math.max(low,Math.min(high,n))
  const wrap=(n:number)=>{ const r=(n-low)%width; return low+(r<0?r+width:r) }
  const candidates=[
    {name:'clamp after each addition',step:clamp},
    {name:'wrap after each addition',step:wrap},
    {name:'floor underflows and wrap overflows after each addition',step:(n:number)=>n<low?low:wrap(n)},
    {name:'clamp only the final sum',step:(n:number)=>n,final:clamp},
  ]
  let unsafe=false
  const fits=candidates.filter(rule=>cases.every(({steps,expected})=>{
    let state=0
    for(const delta of steps) {
      const sum=state+delta
      if (!Number.isSafeInteger(sum) || !Number.isSafeInteger(sum-low)) { unsafe=true; return false }
      state=rule.step(sum)
    }
    return (rule.final?rule.final(state):state)===expected
  }))
  const match=fits[0]
  if (unsafe || !match || fits.length!==1) return
  return 'Of four bounded sum rules, only this fits all public examples: start at 0, '+match.name+
    ' within ['+low+', '+high+'] inclusive. Verify against the specification.'
}
