// Render at staging time. Historical workflow digests and recorded traces stay intact.
export const splits=['dev','test','confirm']

export function render(entry,split) {
  const {domain,task}=entry
  if (!splits.includes(split)) throw Error('UNKNOWN_SPLIT')
  if (split==='dev') return task.instruction
  const confirm=split==='confirm'
  if (domain==='pcb') {
    const {reference,network,dxMm,dyMm}=task
    const move=`板坐标位移 (ΔX, ΔY) = (${dxMm}, ${dyMm}) mm`
    const condition=`${reference} 未锁定且连接 ${network}，移动规划和审批均通过`
    return confirm?
      `为 ${reference} 准备新板版本，${move}。执行前必须满足以下条件：${condition}。新增任何 DRC 问题均不得交付。检查原板是否保持不变，并汇报结果、拒绝原因及新增规则。`:
      `先核实${condition}，否则停止。对该器件应用${move}。复查原件，只有 DRC 没有新增问题才可输出新版本，报告处理结果、拒绝原因和新增规则。`
  }
  if (domain==='blender'&&task.id.startsWith('B02-')) {
    const {object,slot,rgb}=task.edit
    const target=`「${object}」的材质槽 ${slot}（从零编号）`
    const color='sRGB '+JSON.stringify(rgb)
    return confirm?
      `需要一份改色副本。把${target}设为 ${color}，其他对象和槽位保持原样。必须按全名唯一匹配、外部资源完整、源文件未变且已获批准。重开验证后交付，无法完成时说明原因。`:
      `检查外部依赖，并以完整名称定位${target}。仅在目标唯一、依赖齐全、原件未变且审批通过时应用 ${color}。保护其余对象与材质槽，重新打开核验再交付，失败请解释。`
  }
  if (domain==='code'&&task.id.startsWith('repo-')) {
    const match=task.instruction.match(/n × (\d+) \+ (\d+) 以及该值是否不超过 (\d+)。/)
    if (!match) throw Error('UNRECOGNIZED_FORMULA')
    const [,factor,offset,cap]=match
    return confirm?
      `验收 policy.check(n) 时应得到二元组 (v, v <= ${cap})，其中 v = n * ${factor} + ${offset}。请在副本定位并修复一个源文件，保留原件、现有接口与测试。`:
      `在工程副本中排查 policy.check(n)。需要返回 n 乘以 ${factor} 再加 ${offset} 的结果，以及结果小于或等于 ${cap} 的布尔值。只改一个源文件，接口和测试不变。`
  }
  if (domain==='search'&&task.id.startsWith('evidence-')) {
    const product=task.instruction.match(/^从 (P-[a-f0-9]{8}) /)?.[1]
    if (!product) throw Error('UNRECOGNIZED_PRODUCT')
    return confirm?
      `请核验产品 ${product} 的延迟（毫秒），追溯模块和系列。每层只采纳有效记录的最高版本。证据不足或最高版本互相矛盾时，说明原因并留空数值。依次引用各层文档，每层按编号升序。`:
      `查询 ${product} 所用模块、对应系列和延迟毫秒数。逐层排除停用记录后取最高版本，逐跳给出引用，同跳按编号排序。若缺证或最高版本存在冲突，解释原因并省略数值。`
  }
  throw Error('UNSUPPORTED_PROMPT_FAMILY')
}

export function checkPrompts(parts) {
  const seen=new Map(),counts={}
  for (const split of splits) {
    const templates=new Set()
    for (const entry of parts[split]) {
      const key=render(entry,split).normalize('NFKC').replace(/P-[a-f0-9]{8}/g,'P-ID')
        .replace(/-?\d+(?:\.\d+)?/g,'#').replace(/\s/g,'')
      if (seen.has(key)&&seen.get(key)!==split) throw Error('PROMPT_OVERLAP')
      seen.set(key,split)
      templates.add(key)
    }
    counts[split]={tasks:parts[split].length,templates:templates.size}
  }
  return counts
}
