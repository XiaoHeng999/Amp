// New instructions for a separately generated, trusted pair suite.
import {copyFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './read-dataset.mjs'

const board={
  overview:'请给出 PCB 文件的格式版本、各层名称、封装总数以及有名称的网络总数。',
  outline:'检查 Edge.Cuts，说明轮廓状态，并数出内槽与未闭合端点。',
  location:'查找位号 J1。若唯一，给出 UUID、毫米坐标、旋转角、板面及锁定状态，否则报告歧义及数量。',
  pads:'J1 各个焊盘接到了什么网络？按焊盘号升序回答，若有多个 J1 则只报告歧义。',
  network:'哪些封装焊盘声明了 GND 网络？按封装 UUID 和焊盘号列举，不判断布线。',
  absent:'核对这块板的位号，U99 在不在其中？',
  dependencies:'检查工程资源，指出未找到的本地模型路径和自定义规则文件的可用状态。',
  coverage:'从已有检查记录判断，是否分别运行了官方的设计规则检查和电气规则检查？'
}
const scene={
  scene:()=> '统计当前场景里一共有几个对象，其中多少个是网格？',
  localization:q=> '根据名称片段「'+q+'」定位唯一匹配项并返回全名。',
  materials:q=> '哪些对象用到了「'+q+'」的活动材质？请包含它本身，按对象名称排序。',
  ambiguity:q=> '用「'+q+'」检索对象会有多个匹配吗？请给出状态及候选名单。',
  missing:q=> '对象清单里能精确匹配「'+q+'」这个名字吗？',
  hierarchy:q=> '请给出「'+q+'」上一级父对象的名称。',
  spatial:q=> '把「'+q+'」的对象原点转换到世界空间，按场景单位给出 XYZ。',
  dependency:()=> '定位名为 BenchmarkTexture 的外部图像，报告相对路径与文件存在状态。'
}
const read=file=>JSON.parse(readFileSync(file,'utf8'))
const save=(file,obj)=>writeFileSync(file,JSON.stringify(obj,null,2)+'\n',{flag:'wx'})

export function confirm(input,out,domain) {
  const pcb=domain==='pcb'
  if (!pcb&&domain!=='blender') throw Error('UNKNOWN_DOMAIN')
  const ids=read(join(input,'projects.json'))
  if (!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||
      ids.some(id=>typeof id!=='string'||!(pcb?/^PCB-\d+$/:/^B-\d+$/).test(id))) throw Error('INVALID_INDEX')
  mkdirSync(out)
  for (const id of ids) {
    const src=join(input,id),dst=join(out,id)
    const file=pcb?'task.json':'project.json',key=pcb?'taskDigest':'project_digest'
    const task=read(join(src,file)),answers=read(join(src,'private/answers.json'))
    if (answers[key]!==digest(readFileSync(join(src,file)))) throw Error('INVALID_BINDING')
    mkdirSync(join(dst,'private'),{recursive:true})
    const files=pcb?['project/demo.kicad_pcb','project/demo.kicad_pro']:['source.blend']
    if (pcb) {
      mkdirSync(join(dst,'project'))
      if (task.files['demo.kicad_dru']) files.push('project/demo.kicad_dru')
      task.questions=board
    } else {
      if (task.texture_digest!==null) files.push('texture.png')
      for (const q of task.questions) q.instruction=scene[q.family](q.query)
    }
    for (const path of files) copyFileSync(join(src,path),join(dst,path))
    save(join(dst,file),task)
    answers[key]=digest(readFileSync(join(dst,file)))
    save(join(dst,'private/answers.json'),answers)
  }
  save(join(out,'projects.json'),ids)
}
if (import.meta.main) {
  const [pcb,blender,out]=process.argv.slice(2)
  if (!out) throw Error('Usage: read-confirm.mjs FRESH_PCB FRESH_BLENDER NEW_DIR')
  mkdirSync(out)
  confirm(pcb,join(out,'pcb'),'pcb')
  confirm(blender,join(out,'blender'),'blender')
}
