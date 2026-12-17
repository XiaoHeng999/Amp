import {useState} from 'react'
import type {RestorePreview,RestoreResult} from '../../../contracts/conversation'
import '../styles/checkpoints.css'

const labels:Record<string,string>={
  completed:'已复读核实',intent:'已登记写入，结果待核实',pending:'未处理',verify:'结果待人工核实，请勿重复执行',
  NEWER_VERSION:'已有更新的交付记录',NO_CHANGE:'内容未变化',MISSING_SNAPSHOT:'快照缺失或损坏，无法恢复',
  NO_IDENTITY:'缺少原始文件身份记录',TARGET_BUSY:'目标被占用',INVALID_TARGET:'路径或链接不安全',
  FILE_CHANGED:'文件内容或身份已变化',PATH_CHANGED:'目录或目标已变化',TASK_NOT_READY:'任务状态已变化',
  FORBIDDEN_APPROVER:'需要原审批人',NO_SPACE:'磁盘空间不足',STALE:'版本已变化',EXPIRED:'确认已过期',
  HEAD_CHANGED:'分支已变化',UNSUPPORTED_FILE:'文件类型或大小不支持',INTERRUPTED:'中断前未执行'
}
function size(n:number|null) {return n===null?'不存在':n+' 字节'}

export function Checkpoints({available,workspace,taskId,branchId,refresh}:{
  available:boolean;workspace:string;taskId:string;branchId?:string;refresh:()=>void
}) {
  const [preview,setPreview]=useState<RestorePreview>()
  const [result,setResult]=useState<RestoreResult>()
  const [selected,select]=useState<string[]>([])
  const [deletions,confirm]=useState<string[]>([])
  const [busy,setBusy]=useState(false)
  const [error,warn]=useState('')
  const [unknown,uncertain]=useState(false)
  async function load() {
    setBusy(true);warn('');select([]);confirm([]);setResult(undefined);setPreview(undefined)
    try {
      const response=await window.amp.conversation(workspace,{version:1,command:'checkpoint.preview',taskId,...(branchId?{branchId}:{})})
      if(response.kind!=='checkpoints') throw new Error()
      setPreview(response)
    } catch {warn('读取失败，请检查工作区权限与当前分支。')}
    finally {setBusy(false)}
  }
  async function apply() {
    if(!preview||busy) return
    setBusy(true);warn('')
    try {
      const id=preview.id
      const response=await window.amp.conversation(workspace,unknown?{version:1,command:'checkpoint.receipt',id}:
        {version:1,command:'checkpoint.apply',id,selected,deletions})
      if(response.kind!=='restored') throw new Error()
      if(!response.items.length) warn('暂未查到回执。请先核实磁盘文件，再重新预览。')
      uncertain(false);setResult(response);refresh()
    } catch {uncertain(true);warn('尚未确认执行结果，请查询回执。')}
    finally {setBusy(false)}
  }
  if(!available&&!preview&&!busy&&!error) return null
  const locked=busy||unknown||!!result
  const needsDelete=preview?.items.some(f=>selected.includes(f.source)&&f.after===null&&!deletions.includes(f.source))
  return <section className="checkpoints stack">
    <div className="row">
      <button disabled={busy||unknown} onClick={()=>void load()}>{preview?'刷新检查点':'文件检查点'}</button>
      {preview&&!unknown&&<button disabled={busy} onClick={()=>{setPreview(undefined);warn('')}}>{result?'关闭记录':'取消预览'}</button>}
    </div>
    {busy&&<small role="status">正在核对文件…</small>}
    {error&&<small role="alert">{error}</small>}
    {preview&&<>
      <small>恢复会修改所有分支共用的文件。已发送的通知、外部操作和模型费用无法撤销。</small>
      {preview.effects.map((effect,i)=><small key={i}>{effect}</small>)}
      {!preview.items.length&&<small>尚无已核实的文件交付。</small>}
      <div className="checkpoint-files">
        {preview.items.map(f=>{
          const checked=selected.includes(f.source)
          const status=result?.items.find(r=>r.source===f.source)?.status??f.reason
          return <section key={f.source}>
            <label><input type="checkbox" disabled={locked||!!f.reason||(!checked&&selected.length>=32)} checked={checked}
              onChange={()=>{
                select(checked?selected.filter(id=>id!==f.source):[...selected,f.source])
                confirm(deletions.filter(id=>id!==f.source))
              }}/> {f.target} · {f.version?'V'+f.version:'移除记录'}</label>
            <small>{size(f.before)} → {size(f.after)} · {f.steps} 次变更</small>
            {status&&<strong role="status">{labels[status]??'无法恢复，请检查权限、占用和快照'}</strong>}
            {checked&&f.after===null&&!locked&&<label className="removal"><input type="checkbox"
              checked={deletions.includes(f.source)} onChange={event=>confirm(event.target.checked?[...deletions,f.source]:deletions.filter(id=>id!==f.source))}/>
              确认删除 {f.target}，保留恢复副本</label>}
            <details><summary>反向差异与来源</summary>
              <small>任务 {f.taskId} · 检查点 {f.source}{f.turn&&' · 来源轮次 '+f.turn}{f.restoredFrom&&' · 恢复自 '+f.restoredFrom}</small>
              <code>{f.from} → {f.to}</code><pre>{f.diff}</pre>
            </details>
          </section>
        })}
      </div>
      {unknown?<button disabled={busy} onClick={()=>void apply()}>查询恢复回执</button>:!result&&!!preview.items.length&&<>
        <small>确认有效至 {new Date(preview.expires).toLocaleTimeString()}，逐文件执行，冲突项跳过。</small>
        <button className="danger" disabled={busy||!selected.length||needsDelete} onClick={()=>void apply()}>确认恢复所选文件 · {selected.length}</button>
      </>}
    </>}
  </section>
}
