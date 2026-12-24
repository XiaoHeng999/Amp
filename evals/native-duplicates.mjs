import {digest} from './read-dataset.mjs'

// Sort object keys but retain array order, especially ordered tool calls and RGB channels.
export const fingerprint=value=>digest(JSON.stringify(value,(_,v)=>
  v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v))

export function structure(row) {
  const {domain,direct}=row
  function inspect(name) {
    const event=direct.find(e=>e.request.op==='call'&&e.request.name===name&&e.response.ok)
    if (!event) throw Error('MISSING_INSPECTION_'+name)
    return event.response
  }
  if (domain==='pcb') {
    const {networks,references}=inspect('inspect_board')
    const {name,pads}=inspect('inspect_network')
    const [{id,...target}]=inspect('inspect_footprint').matches
    return fingerprint({domain,networks,references,name,pads:pads.map(({id,...pad})=>pad),target})
  }
  if (domain!=='blender') throw Error('UNKNOWN_DOMAIN')
  const {matches,parent,world,materials,protected:other}=inspect('inspect_object')
  const normalize=name=>name===matches[0]?'$target':name
  const objects=inspect('inspect_scene').objects.map(([name,type])=>[normalize(name),type]).sort()
  const slots=materials.map(m=>({...m,users:m.users.map(normalize).sort()}))
  return fingerprint({domain,objects,parent,world,slots,other,missing:inspect('inspect_dependencies').missing})
}

export function duplicates(rows) {
  const seen=new Map(),unique=[],removed=[]
  for (const [index,row] of rows.entries()) {
    const key=fingerprint(row)
    if (seen.has(key)) removed.push({line:index+1,kept:seen.get(key),id:row.id})
    else {seen.set(key,index+1);unique.push(row)}
  }
  const groups=Map.groupBy(unique,row=>fingerprint([structure(row),row.provenance.params]))
  const near=[...groups.values()].filter(group=>group.length>1).map(group=>({
    domain:group[0].domain,ids:group.map(r=>r.id),splits:[...new Set(group.map(r=>r.split))]}))
  return {unique,removed,near}
}
