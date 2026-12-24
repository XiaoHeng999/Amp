import {createRequire} from 'node:module'
const Ajv=createRequire(new URL('../host/package.json',import.meta.url))('ajv')
const ajv=new Ajv({strict:true,ownProperties:true,allErrors:true})
const text={type:'string',minLength:1,maxLength:128,pattern:'\\S'}
const real={type:'number'}
const choice=(...values)=>({type:'string',enum:values})
const record=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
const array=(items,minItems,maxItems)=>({type:'array',items,minItems,maxItems})
const position=record({xMm:real,yMm:real})
const destination={reference:text,to:position}
const material={object:text,slot:{type:'integer',minimum:0},
  rgb:array({type:'number',minimum:0,maximum:1},3,3),space:choice('linear','srgb')}
const moduleName=choice('config.py','convert.py','policy.py')
const definitions={
  pcb:{
    inspect_board:['读取板文件及封装总数，stem 为文件主名。',{stem:choice('demo')}],
    inspect_network:['按网络名查询封装位号。',{network:text}],
    inspect_footprint:['按位号读取封装、锁定状态及网络关联。',{reference:text}],
    plan_footprint_move:['用毫米相对位移规划单个封装移动。',{reference:text,dxMm:real,dyMm:real}],
    simulate_approval:['查询指定封装绝对目标坐标的模拟审批决定。',destination],
    create_footprint_candidate:['按已批准的绝对坐标创建板副本并检查规则。',destination],
    compare_checks:['比较新旧版本设计规则检查结果。',{kind:choice('drc')}],
    verify_artifacts:['核对原板与指定交付版本。',{version:{type:'integer',minimum:1}}],
    final_report:['汇总交付状态和新增规则。']
  },
  blender:{
    inspect_object:['按对象名称精确或包含匹配，检查材质槽。',{name:text,mode:choice('exact','contains')}],
    inspect_dependencies:['检查场景中的外部资源缺失情况。'],
    plan_material_edit:['规划材质修改，槽位从零开始，RGB 分量在 0 到 1 之间。',material],
    simulate_approval:['查询当前场景编辑的模拟审批决定。'],
    create_material_candidate:['将批准的颜色应用到场景副本。',material],
    reopen_candidate:['重新打开候选并检查目标对象。',{object:text}],
    verify_artifacts:['检查场景原件与候选副本。'],
    final_report:['汇总场景编辑与交付结果。']
  },
  code:{
    read_project:['读取项目中指定的源文件和公开测试。',{files:{...array(choice(...moduleName.enum,'tests.json'),1,4),uniqueItems:true}}],
    run_tests:['对当前工程执行整数输入测试。',{values:array({type:'integer'},1,128)}],
    patch_module:['在副本修改一个 Python 源模块。',{file:moduleName}],
    publish_project:['交付通过验证的工程副本。']
  },
  search:{
    find_latest:['按精确主体编号和字段查找有效最高版本记录。',{subject:text,field:choice('module','series','delay_ms')}],
    write_cited_answer:['依据本次检索记录汇总数值或拒答原因，并附有序引用。']
  }
}
// Interactive submissions carry their own conclusion, unlike historical Host actions.
definitions.search_live={
  find_latest:definitions.search.find_latest,
  submit_answer:['提交一次最终结论。无确定值时 delayMs 必须为 null。引用按跳排列，同跳按编号排序。',{
    state:choice('resolved','conflict','insufficient'),
    delayMs:{anyOf:[{type:'integer',minimum:0},{type:'null'}]},
    citations:{...array({type:'string',pattern:'^[a-f0-9]{8}$'},0,9),uniqueItems:true}
  }]
}
definitions.code_live={
  read_project:definitions.code.read_project,
  run_tests:['执行公开测试。修改前需复现失败，交付前需在当前版本全部通过。'],
  probe_inputs:['试算自选整数，不能代替公开测试。',{values:array({type:'integer',minimum:-1000000,maximum:1000000},1,32)}],
  patch_module:['按版本替换唯一匹配的整行，保留缩进。仅允许修改配置整数、换算加减号或判断比较符。',{
    file:moduleName,revision:{type:'integer',minimum:0},before:text,after:text
  }],
  restore_module:['按版本撤销指定源文件的修改。',{file:moduleName,revision:{type:'integer',minimum:0}}],
  publish_project:['复查原件并验证当前版本，成功后结束。',{revision:{type:'integer',minimum:0}}]
}
const revision={revision:{type:'integer',minimum:1}}
const lifecycle={
  simulate_approval:['查询当前规划版本的模拟审批决定。',revision],
  execute_plan:['执行已批准的规划，生成临时候选。失败需重新规划。',revision],
  verify_candidate:['重开检查该版本候选与任务目标，返回验收结果。',revision],
  publish_candidate:['交付已通过验收的当前版本并结束。',revision]
}
definitions.pcb_group={
  inspect_group:["按任务顺序读取目标网络、匹配元件、锁定状态和备选位移。"],
  plan_group_move:["按网络顺序提交位号和下一项 X 位移，单位毫米。",{references:array(text,2,16),dxMm:real}],
  report_blocker:["根据检查或执行证据报告拒绝原因。",{reason:choice("missing","locked","exhausted")}],
  ...lifecycle
}
definitions.pcb_live={
  inspect_board:definitions.pcb.inspect_board,
  inspect_network:definitions.pcb.inspect_network,
  inspect_footprint:definitions.pcb.inspect_footprint,
  plan_footprint_move:definitions.pcb.plan_footprint_move,
  ...lifecycle
}
definitions.blender_live={
  inspect_scene:['列出场景中的对象与类型。'],
  inspect_object:definitions.blender.inspect_object,
  inspect_dependencies:definitions.blender.inspect_dependencies,
  plan_material_edit:definitions.blender.plan_material_edit,
  plan_spatial_edit:['按米规划移动。reference 模式先在桌面居中，再按桌面轴平移，要求保持接触。',{
    object:text,frame:choice('world','reference'),meters:array({type:'number',minimum:-1,maximum:1},3,3)
  }],
  report_blocker:['报告已检查到的名称歧义或缺失资源，结束当前任务。',{reason:choice('ambiguous','missing_asset')}],
  ...lifecycle
}
const domains=new Map(Object.entries(definitions).map(([domain,specs])=>[domain,
  new Map(Object.entries(specs).map(([name,[description,fields={}]])=>{
    const inputSchema=record(fields)
    return [name,{tool:{name,description,inputSchema},validate:ajv.compile(inputSchema)}]
  }))]))

export function catalog(domain) {
  const group=domains.get(domain)
  if (!group) throw Error('UNKNOWN_DOMAIN')
  return [...group.values()].map(({tool})=>structuredClone(tool)).sort((a,b)=>a.name.localeCompare(b.name))
}

export function validateCall(domain,name,args) {
  const validator=domains.get(domain)?.get(name)?.validate
  if (!validator) return {ok:false,code:'UNKNOWN_TOOL'}
  if (!validator(args)) return {ok:false,code:'INVALID_ARGUMENT',
    errors:validator.errors.map(({instancePath,keyword,message})=>({instancePath,keyword,message}))}
  return {ok:true}
}
