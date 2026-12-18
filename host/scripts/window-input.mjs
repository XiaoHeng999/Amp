// Interactive local opt-in. The operator chooses both the window and the focused edit.
import {createInterface} from 'node:readline/promises'
import {setTimeout as delay} from 'node:timers/promises'
import {CuaWindow} from '../dist/src/domains/cua/cua-workflow.js'

if (process.platform !== 'win32' || !process.stdin.isTTY) {
  console.error('请在 Windows 交互式终端中运行。')
  process.exit(1)
}
const io=createInterface({input:process.stdin,output:process.stdout})
const reasons={
  WINDOW_NOT_FOUND:'没有找到标题完全匹配的可见窗口。',
  WINDOW_AMBIGUOUS:'存在多个同名窗口，请先关闭重复窗口或更改标题。',
  CUA_WINDOW_LOST_FOCUS:'目标窗口没有焦点，已停止。',
  CUA_WINDOW_CHANGED:'窗口已更改或最小化，已停止。',
  CUA_INPUT_UNSUPPORTED:'请使用标准 Windows Edit 或 WinForms 文本框。',
  CUA_INPUT_PROTECTED:'不能写入密码框或只读文本框。',
  CUA_WINDOWS_UNAVAILABLE:'无法启动 Windows 桌面适配器，请检查 PowerShell 环境。',
}
try {
  const cua=new CuaWindow()
  const title=await io.question('请输入目标窗口的完整标题：')
  const target=cua.bind(title)
  const text=await io.question('请输入单行普通文本，请勿输入密码或密钥：')
  if (!text || text.length>1024 || /[\x00-\x1f]/.test(text)) throw Error('INVALID_CUA_INPUT')
  console.log('窗口',target.title,'标识',target.id)
  console.log('本次只插入以下文字，若有选区会替换选中内容。不会按回车。',JSON.stringify(text))
  if (await io.question('输入 YES 允许本次操作，其他输入取消：')==='YES') {
    console.log('请在 5 秒内切换到目标窗口，点选目标文本框并保持焦点。')
    await delay(5000)
    cua.typeText(text,true)
    console.log('已发送一次输入请求，请在目标窗口核对内容。')
  } else console.log('已取消。')
} catch (err) {
  console.error(reasons[err.message] ?? '未确认输入结果，请核对目标窗口，程序不会自动重试。')
  process.exitCode=1
} finally {io.close()}
