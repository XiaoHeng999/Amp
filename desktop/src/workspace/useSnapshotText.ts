import { useEffect, useState } from 'react'

// Keep base64 groups aligned. A UTF-8 character can still straddle two chunks.
async function decode(value: string, signal: AbortSignal) {
  const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true})
  const chunks = []
  const size = 65536
  let length = 0
  for (let i = 0; i < value.length; i += size) {
    if (i) await new Promise(resolve => setTimeout(resolve, 0))
    signal.throwIfAborted()
    const raw = atob(value.slice(i,i+size))
    const bytes = new Uint8Array(raw.length)
    for (let j = 0; j < raw.length; j++) bytes[j] = raw.charCodeAt(j)
    chunks.push(decoder.decode(bytes, {stream:true}))
    length += raw.length
  }
  chunks.push(decoder.decode())
  return {text:chunks.join(''), length}
}

interface Snapshot {
  source: string
  target: string
  result?: {before:string; after:string; bytes:number}
}
export function useSnapshotText(source?: string, target?: string) {
  const [state, set] = useState<Snapshot>()
  useEffect(() => {
    if (source === undefined || target === undefined) return
    const controller = new AbortController()
    const { signal } = controller
    Promise.all([decode(source,signal),decode(target,signal)]).then(([a,b]) => {
      if (!signal.aborted) set({source,target,result:{before:a.text,after:b.text,bytes:b.length}})
    }).catch(() => {
      if (!signal.aborted) set({source,target})
      controller.abort()
    })
    return () => controller.abort()
  },[source,target])
  if (state && state.source === source && state.target === target) return state.result ?? null
  return undefined
}
