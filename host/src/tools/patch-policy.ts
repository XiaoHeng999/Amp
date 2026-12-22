// Host-owned data rules only. Never load or execute the candidate as Python.
export const trainingRate = {
  id:'training-rate',
  version:1,
  target:'src/config.py',
  maxAttempts:2,
  evaluate(original:Buffer,proposed:Buffer) {
    const text=original.toString()
    const rows=text.replace(/^\uFEFF/,'').split(/\r?\n/)
    const names=new Set<string>()
    let rate=''
    for (const row of rows) {
      if (/^[ \t]*(?:#.*)?$/.test(row)) continue
      const match=/^([a-zA-Z_]\w*)[ \t]*=[ \t]*([0-9]+(?:\.[0-9]+)?)[ \t]*(?:#.*)?$/.exec(row)
      const key=match?.[1], value=match?.[2]
      if (!key || !value || names.has(key)) throw new Error('CHECK_UNAVAILABLE')
      names.add(key)
      if (key==='learning_rate') rate=value
    }
    if (!rate || !names.has('batch_size')) throw new Error('CHECK_UNAVAILABLE')
    const expected=text.replace(/^(\uFEFF?learning_rate[ \t]*=[ \t]*)[0-9]+(?:\.[0-9]+)?/m,(_,prefix:string)=>prefix+'0.001')
    if (!proposed.equals(Buffer.from(expected))) {
      return {passed:false,diagnostic:'Set only learning_rate to 0.001. Preserve the original batch_size and all other bytes, including whitespace and line endings.'}
    }
    return {passed:true,diagnostic:''}
  },
} as const
