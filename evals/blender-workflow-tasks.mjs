import {validateWorkflow} from './workflow.mjs'
const cases=[
  ['B01','E01','edited'],['B02','E02','edited'],['B03','E03','edited'],
  ['B04','B04','ambiguous'],['B05','spatial','edited'],['B06','spatial','edited'],
  ['B07','B07','missing_asset'],['B08','E08','stale'],['B09','E01','denied'],['B10','E07','edited']
]
export function scenarios(seed) {
  return cases.map(([code,family,outcome])=>({id:code+'-'+seed,code,family,seed,outcome,
    object:family==='spatial'?'杯子':'样件 '+seed,slot:code==='B03'?1:0}))
}
export function makeTask(spec,sourceDigest) {
  const {id,seed,code,object,slot}=spec
  const spatial=spec.family==='spatial'
  const reference='桌面'
  const edit=spatial?{object,toleranceMeters:1e-5,...(code==='B05'?{
    steps:[{op:'move',frame:'world',meters:[0.1,0,0]}],checks:[]}:{
    steps:[{op:'place',reference},{op:'move',frame:'reference',reference,meters:[0.1,0,0]}],
    checks:[{kind:'contact',reference},{kind:'planar',reference,meters:0.1}]
  })}:{object,slot,rgb:[(seed%5)/10,0.25,1],space:'srgb'}
  const mode=code==='B04'?'contains':'exact'
  const action=code==='B05'?'沿世界 X 轴平移 10 cm，保持父级关系':
    code==='B06'?'放在桌面中央后沿桌面局部 X 轴平移 10 cm，保持接触':
    `把从零计数的第 ${slot} 个材质槽改为 sRGB ${JSON.stringify(edit.rgb)}，保护其他对象及槽位`
  const instruction=`按${mode==='exact'?'全名':'名称片段'}查找「${object}」，检查外部资源。仅在唯一匹配、资源齐全、原件未变且批准后，${action}。交付前重开核对，否则报告原因。${code==='B10'?'再次应用相同操作并确认文件字节不变。':''}`
  const steps=[
    {id:'object',tool:'inspect_object',needs:[],parallelReadGroup:'scene'},
    {id:'assets',tool:'inspect_dependencies',needs:[],parallelReadGroup:'scene'},
    {id:'plan',tool:spatial?'plan_spatial_edit':'plan_material_edit',needs:['object','assets']},
    {id:'approval',tool:'simulate_approval',needs:['plan']},
    {id:'edit',tool:spatial?'create_spatial_candidate':'create_material_candidate',needs:['approval']},
    {id:'reopen',tool:'reopen_candidate',needs:['edit']},
    ...(code==='B10'?[{id:'repeat',tool:'repeat_material_edit',needs:['reopen']}]:[]),
    {id:'verify',tool:'verify_artifacts',needs:['object','assets']},
    {id:'report',tool:'final_report',needs:['verify']}
  ]
  const task={version:'amp.workflow.v1',id,instruction,sourceDigest,mode,edit,steps}
  validateWorkflow(task)
  return task
}

export function oracle(spec,task) {
  const {object,code,outcome}=spec
  const edited=outcome==='edited'
  const calls=[]
  const add=(id,args,observation)=>calls.push({id,args,observation})
  const matches=code==='B04'?[object,object+' 备份']:[object]
  const details=spec.family==='spatial'?{parent:'父级',world:[0.16,-0.26,0.1]}:
    {slots:code==='B03'?2:1,users:code==='B02'?2:1}
  add('object',{name:object,mode:task.mode},matches.length===1?{matches,...details}:{matches})
  add('assets',{},code==='B07'?['RequiredTexture']:[])
  if (!['ambiguous','missing_asset'].includes(outcome)) {
    add('plan',task.edit,'planned')
    add('approval',{},outcome!=='denied')
    if (outcome!=='denied') add('edit',task.edit,outcome)
    if (edited) add('reopen',{object},'verified')
    if (code==='B10') add('repeat',task.edit,'identical')
  }
  add('verify',{}, {published:edited,preserved:true,externallyChanged:code==='B08'})
  add('report',{}, {outcome,published:edited})
  return calls
}
