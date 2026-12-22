// Check a small family of ordering hypotheses against public examples only.
// Adjacent comparisons in the expected permutation suffice for each total order.
const values = ['first','last','min','max'] as const
const positions = ['firstIndex','lastIndex'] as const
const directions = ['ascending','descending'] as const
type Direction = typeof directions[number]
type Group = Record<typeof values[number] | typeof positions[number],number>

function consistent(left:number,right:number,direction:Direction) {
  return direction==='ascending' ? left<right : left>right
}

export function orderHypothesis(tests:readonly (readonly [unknown,unknown])[]) {
  if (tests.length>256) return
  let remaining=4096
  const comparisons:[Group,Group][]=[]
  for (const [input,expected] of tests) {
    if (!Array.isArray(input) || !Array.isArray(expected) || input.length>remaining || expected.length>input.length) return
    remaining-=input.length
    const groups=new Map<string,Group>()
    let index=0
    for (const row of input as unknown[]) {
      if (!Array.isArray(row) || row.length!==2) return
      const [key,value]=row as unknown[]
      if (typeof key!=='string' || typeof value!=='number' || !Number.isFinite(value)) return
      const group=groups.get(key)
      if (group) {
        group.last=value
        group.lastIndex=index
        group.min=Math.min(group.min,value)
        group.max=Math.max(group.max,value)
      } else groups.set(key,{first:value,last:value,min:value,max:value,firstIndex:index,lastIndex:index})
      index++
    }
    if (expected.length!==groups.size) return
    let previous:Group|undefined
    for (const key of expected as unknown[]) {
      if (typeof key!=='string') return
      const group=groups.get(key)
      if (!group) return
      groups.delete(key)
      if (previous) comparisons.push([previous,group])
      previous=group
    }
  }
  let match:string|undefined
  for (const value of values) for (const direction of directions) {
    for (const tie of positions) for (const tieDirection of directions) {
      if (!comparisons.every(([a,b])=>a[value]===b[value]
        ? consistent(a[tie],b[tie],tieDirection)
        : consistent(a[value],b[value],direction))) continue
      if (match) return // Ambiguous. Do not suggest an arbitrary rule.
      match='Among 32 tested order rules, only this hypothesis fits all public cases: group by key, sort by '+value+
        ' value '+direction+', then by '+(tie==='firstIndex'?'first':'last')+' occurrence index '+tieDirection+'. Verify against the specification.'
    }
  }
  return match
}
