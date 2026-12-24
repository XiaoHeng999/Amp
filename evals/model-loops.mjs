// An identical request after changed feedback is not a cycle. Ignore only the budget's done bit.
import {fingerprint} from './native-duplicates.mjs'

export function cycles(history) {
  const keys=history.map(({request,response:{done,...feedback}})=>fingerprint([request,feedback]))
  const spans=[]
  for (let start=0;start<keys.length;) {
    let found=false
    for (let period=1;period<=4&&start+3*period<=keys.length;period++) {
      let end=start+period
      while (end<keys.length&&keys[end]===keys[end-period]) end++
      if (end-start<period*3) continue
      const block=history.slice(start,start+period)
      spans.push({first:start+1,last:end,period,cycles:Math.floor((end-start)/period),
        repeatedTurns:end-start-period,rejected:block.every(e=>e.response.ok===false),
        tools:block.map(e=>e.request?.name??null)})
      start=end
      found=true
      break
    }
    if (!found) start++
  }
  return spans
}

export function rejectedLoop(history) {
  return cycles(history).some(s=>s.rejected&&s.last===history.length)
}
