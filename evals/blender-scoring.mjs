import {isDeepStrictEqual} from 'node:util'

const scene = () => ['inspect_scene', {}]
const detail = name => ['inspect_object', {name}]
export const queries = {
  scene,
  localization: query => ['list_objects', {query}],
  materials: detail,
  ambiguity: detail,
  missing: detail,
  hierarchy: detail,
  spatial: detail,
  dependency: scene,
}

export function answer(family, data, query) {
  if (['materials','hierarchy','spatial'].includes(family) &&
      (data.status !== 'found' || data.name !== query)) return null
  switch (family) {
    case 'scene': return {total:data.objectCount, meshes:data.types.MESH}
    case 'localization': return data.total === 1 ? data.items[0].name : null
    case 'materials': return data.sharedUsers
    case 'ambiguity': return {status:data.status, candidates:data.items?.map(o=>o.name)}
    case 'missing':
      if (data.status==='found') return data.name===query?{status:'found',count:1}:null
      return {status:data.status, count:data.total}
    case 'hierarchy': return data.parent
    case 'spatial': return data.worldMatrix.slice(0,3).map(row=>row[3])
    case 'dependency': {
      const ref = data.dependencies.find(item=>item.kind==='image' && item.name==='BenchmarkTexture')
      return ref ? {path:ref.path,status:ref.status} : null
    }
    default: throw Error('UNKNOWN_FAMILY')
  }
}

export function accepts(family, actual, expected) {
  if (actual == null || expected == null) return false
  if (family === 'spatial') {
    return Array.isArray(actual) && actual.length===3 && Array.isArray(expected) && expected.length===3 &&
      actual.every((x,i)=>Number.isFinite(x) && Number.isFinite(expected[i]) && Math.abs(x-expected[i])<=1e-5)
  }
  return isDeepStrictEqual(actual, expected)
}

export function wrongAnswer(family, value) {
  switch (family) {
    case 'scene': return {...value, meshes:value.meshes+1}
    case 'localization':
    case 'hierarchy': return value+'.001'
    case 'materials': return value.slice(1)
    case 'ambiguity': return {...value,candidates:value.candidates.slice(1)}
    case 'missing': return value.status==='found'?{status:'not_found',count:0}:{status:'found',count:1}
    case 'spatial': return [value[0]+1,...value.slice(1)]
    case 'dependency': return {...value,status:value.status==='missing'?'present':'missing'}
    default: throw Error('UNKNOWN_FAMILY')
  }
}

export function summarize(rows) {
  const groups = {}
  for (const family of Object.keys(queries)) {
    const samples = rows.filter(row=>row.family===family)
    const times = samples.filter(row=>row.action).map(row=>row.elapsedMs).sort((a,b)=>a-b)
    groups[family] = {
      total:samples.length, passed:samples.filter(row=>row.status==='passed').length,
      medianMs:times.length ? (times[Math.floor((times.length-1)/2)]+times[Math.floor(times.length/2)])/2 : null,
    }
  }
  const statuses = {}
  for (const row of rows) statuses[row.status]=(statuses[row.status]??0)+1
  return {
    mode:'scripted-host', projects:new Set(rows.map(r=>r.project)).size,
    tasks:rows.length, statuses, toolCalls:rows.filter(row=>row.action).length,
    negativeRejected:rows.filter(row=>row.negativeRejected).length, byFamily:groups,
  }
}
