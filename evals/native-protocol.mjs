// Validate the recorded native-v1 script lifecycle independently of final score flags.
export function checkProtocol(history,domain) {
  const planner=domain==='pcb'?'plan_footprint_move':'plan_material_edit'
  let revision=0,state='initial'
  const check=value=>{if (!value) throw Error('INVALID_PROTOCOL')}
  for (const {request:{op,name,args},response:r} of history) {
    check(typeof r.ok==='boolean')
    if (op==='describe') {check(r.ok);continue}
    check(op==='call')
    if (name.startsWith('inspect_')) {check(r.ok&&state==='initial');continue}
    if (name===planner) {
      revision++
      check(state==='initial'||state==='planned')
      if (r.ok) {
        check(r.revision===revision)
        state='planned'
      } else {
        check(r.code==='WRONG_TARGET')
        state='initial'
      }
      continue
    }
    if (!r.ok) {
      if (r.code==='STALE_REVISION') {
        check(name==='simulate_approval'&&state==='planned'&&args.revision===revision-1&&revision>1&&r.revision===revision)
      } else {
        check(args.revision===revision&&(
          (r.code==='APPROVAL_REQUIRED'&&name==='execute_plan'&&state==='planned')||
          (r.code==='VERIFICATION_REQUIRED'&&name==='publish_candidate'&&state==='executed')))
      }
      continue
    }
    check(args.revision===revision)
    if (name==='simulate_approval') {
      check(state==='planned'&&r.approved===true)
      state='approved'
    } else if (name==='execute_plan') {
      check(state==='approved'&&r.revision===revision)
      state='executed'
    } else if (name==='verify_candidate') {
      check(state==='executed')
      state='verified'
    } else {
      check(name==='publish_candidate'&&state==='verified'&&r.revision===revision)
      state='published'
    }
  }
  check(state==='published')
}

export function checkOutcome(history,row,result) {
  const check=value=>{if (!value) throw Error('INVALID_OUTCOME')}
  const near=(value,target)=>Number.isFinite(value)&&Math.abs(value-target)<=1e-5
  const params=row.provenance.params
  const calls=history.filter(e=>e.request.op==='call'&&e.response.ok)
  const plan=calls.findLast(e=>e.request.name.startsWith('plan_')).request.args
  if (row.domain==='pcb') {
    const input=calls.find(e=>e.request.name==='inspect_footprint')?.response.matches?.[0]
    check(input&&input.reference===plan.reference&&params.dxMm===plan.dxMm&&params.dyMm===plan.dyMm&&
      near(result.xMm,input.xMm+params.dxMm)&&near(result.yMm,input.yMm+params.dyMm)&&
      Array.isArray(result.added)&&result.added.length===0)
  } else {
    const input=calls.find(e=>e.request.name==='inspect_object')?.response
    const material=result.materials?.[plan.slot]
    check(row.domain==='blender'&&input?.matches?.length===1&&input.matches[0]===plan.object&&
      plan.slot===0&&plan.space==='srgb'&&params.rgb?.length===3&&material?.rgb?.length===3&&
      material.users?.length===1&&material.users[0]===plan.object&&
      params.rgb.every((v,i)=>v===plan.rgb?.[i]&&near(material.rgb[i],v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4)))
  }
}
