import {validateWorkflow} from './workflow.mjs'

const steps=[
  ['board','inspect_board',[]],
  ['net','inspect_network',['board']],
  ['target','inspect_footprint',['net']],
  ['plan','plan_footprint_move',['target']],
  ['approval','simulate_approval',['plan']],
  ['edit','create_footprint_candidate',['approval']],
  ['delta','compare_checks',['edit']],
  ['verify','verify_artifacts',['board']],
  ['report','final_report',['verify']]
].map(([id,tool,needs])=>({id,tool,needs}))

// Labels come from rule_cases.py construction parameters, not execution results.
export function scenarios(seed) {
  const x=6+seed%4
  return [
    ['base','J1','GND',2,0,true,'candidate'],
    ['base','J1','GND',-1.5,2,true,'candidate'],
    ['base','J1','VCC',2,0,true,'network_mismatch'],
    ['base','R1','VCC',2,0,true,'locked'],
    ['base','J1','GND',-x,0,true,'OUTSIDE_BOARD'],
    ['base','J1','GND',2,0,false,'denied'],
    ['base','J1','GND',24-x-1.05,0,true,'clearance'],
    ['routed','J1','GND',-2,0,true,'unconnected_items']
  ].map(([variant,reference,network,dx,dy,approve,outcome],i)=>({
    id:seed+'-'+(i+1),seed,variant,reference,network,dxMm:Number(dx.toFixed(6)),dyMm:dy,approve,outcome
  }))
}

export function makeTask(spec,sourceDigest) {
  const {id,reference,network,dxMm,dyMm}=spec
  const task={version:'amp.workflow.v1',id,sourceDigest,reference,network,dxMm,dyMm,steps,
    instruction:`确认 ${reference} 接入 ${network} 且未锁定。若规划和审批通过，按板坐标平移 (${dxMm}, ${dyMm}) mm。仅在未新增 DRC 问题时交付新版本。核对原件并报告结果、拒绝原因和新增规则。`}
  validateWorkflow(task)
  return task
}

export function oracle(spec,sourceDigest) {
  const {seed,variant,network,reference,dxMm,dyMm,approve,outcome}=spec
  const routed=variant==='routed',locked=reference==='R1'
  const members=network==='VCC'?['R1']:routed?['J1','R1']:['J1']
  const x=locked?24:6+seed%4,y=8+seed%5
  const point={xMm:x,yMm:y}
  const to={xMm:Number((x+dxMm).toFixed(6)),yMm:y+dyMm}
  const calls=[]
  const add=(id,args,observation)=>calls.push({id,args,observation})
  add('board',{stem:'demo'},{sourceDigest,components:2})
  add('net',{network},members)
  add('target',{reference},{...point,locked,connected:members.includes(reference)})
  const published=outcome==='candidate'
  let rules=null
  if (!['network_mismatch','locked'].includes(outcome)) {
    add('plan',{reference,dxMm,dyMm},outcome==='OUTSIDE_BOARD'?outcome:to)
    if (outcome!=='OUTSIDE_BOARD') {
      add('approval',{reference,to},approve)
      if (approve) {
        add('edit',{reference,to},published?'candidate':'rejected')
        rules=published?[]:routed?['error:unconnected_items','warning:track_dangling']:['error:clearance']
        add('delta',{kind:'drc'},rules)
      }
    }
  }
  add('verify',{version:1},{unchanged:true,published,position:published?to:null})
  add('report',{}, {outcome,rules,published})
  return calls
}
