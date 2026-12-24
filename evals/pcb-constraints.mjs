// Finite ordered alternatives allow a refusal to be checked exhaustively.
export function constrainedCases(spec) {
  const [first,second]=spec.parts
  const pitch=second.xMm-first.xMm
  const normal=[second.network,first.network]
  const locked=spec.parts.at(-1).network
  const clearance=Number((pitch-1.05).toFixed(2))
  const safe=pitch-2
  const choices=[
    ['direct',normal,[safe],['passed']],
    ['recover',normal,[clearance,safe],['clearance','passed']],
    ['locked',[locked,first.network],[safe],['locked']],
    ['missing',['N404',first.network],[safe],['missing']],
    ['outside',normal,[-spec.width],['OUTSIDE_BOARD']],
    ['collision',normal,[pitch],['FOOTPRINT_COLLISION']],
    ['exhausted',normal,[clearance,pitch,-spec.width],['clearance','FOOTPRINT_COLLISION','OUTSIDE_BOARD']]
  ]
  return choices.map(([kind,networks,offsets,reasons],index)=>{
    const alternatives=offsets.map(dxMm=>({dxMm,dyMm:0}))
    const instruction=`按网络 ${networks.join('、')} 的顺序分别定位唯一元件，目标必须全部未锁定。按优先级尝试整组 X 位移 ${offsets.join('、')} mm，Y 不变。每步保持在板框内、无碰撞且不得新增 DRC 问题。失败时从原板重试，交付首个可行方案。目标不符合条件或所有方案均失败时拒绝并报告原因。`
    const task={id:'group-'+spec.seed+'-'+(index+1),
      sourceDigest:spec.sourceDigest,networks,alternatives,instruction}
    const oracle={kind,reasons,status:reasons.at(-1)==='passed'?'passed':'refused'}
    if (oracle.status==='passed') oracle.positions=[second,first].map(p=>({
      reference:p.reference,xMm:p.xMm+safe,yMm:p.yMm}))
    return {task,oracle}
  })
}
