import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import type { WindowBinding } from './cua-workflow.js'

// Only static code goes on the command line. User text is JSON on stdin.
const bridge = String.raw`
$ErrorActionPreference='Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
$req=[Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.IO;
using System.Text;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class AmpWindow {
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int x,y,right,bottom; }
  [StructLayout(LayoutKind.Sequential)] struct Gui {
    public int size,flags; public IntPtr active,focus,capture,menu,move,caret; public Rect rect;
  }
  delegate bool Visit(IntPtr w, IntPtr data);
  [DllImport("user32")] static extern bool EnumWindows(Visit visit,IntPtr data);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32")] static extern bool IsIconic(IntPtr w);
  [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr w,StringBuilder b,int n);
  [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr w,StringBuilder b,int n);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr w,out uint pid);
  [DllImport("user32")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr w);
  [DllImport("user32")] static extern bool GetGUIThreadInfo(uint thread,ref Gui gui);
  [DllImport("user32")] static extern bool IsChild(IntPtr parent,IntPtr child);
  [DllImport("user32")] static extern int GetWindowLong(IntPtr w,int index);
  [DllImport("user32",CharSet=CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr w,uint msg,IntPtr wp,string text,uint flags,uint timeout,out IntPtr result);
  [DllImport("user32")] static extern bool GetClientRect(IntPtr w,out Rect r);
  [DllImport("user32")] static extern bool PrintWindow(IntPtr w, IntPtr dc,uint flags);
  static string Title(IntPtr w) {
    var b=new StringBuilder(1024); GetWindowText(w,b,b.Capacity); return b.ToString();
  }
  static string Id(IntPtr w) {
    uint pid; GetWindowThreadProcessId(w,out pid);
    return w.ToInt64()+":"+pid;
  }
  public static string Run(string op,string title,string id,string value) {
    IntPtr w=IntPtr.Zero;
    if(op=="bind") {
      int count=0;
      EnumWindows((h,d)=>{if(IsWindowVisible(h) && Title(h)==title){count++;w=h;}return true;},IntPtr.Zero);
      if(count!=1) return count==0?"WINDOW_NOT_FOUND":"WINDOW_AMBIGUOUS";
      return Id(w);
    }
    w=new IntPtr(long.Parse(id.Split(':')[0]));
    if(!IsWindowVisible(w)||IsIconic(w)||Id(w)!=id||Title(w)!=title) return "CUA_WINDOW_CHANGED";
    if(op=="focus") SetForegroundWindow(w);
    if(GetForegroundWindow()!=w) return "CUA_WINDOW_LOST_FOCUS";
    if(op=="focus") return "OK";
    if(op=="capture") {
      Rect r;
      if(!GetClientRect(w,out r)||r.right<=0||r.bottom<=0||(long)r.right*r.bottom>16000000) return "CUA_CAPTURE_FAILED";
      using(var bitmap=new Bitmap(r.right,r.bottom))
      using(var stream=new MemoryStream()){
        using(var g=Graphics.FromImage(bitmap)){
          var dc=g.GetHdc();
          try { if(!PrintWindow(w,dc,3)) return "CUA_CAPTURE_FAILED"; }
          finally { g.ReleaseHdc(dc); }
        }
        if(GetForegroundWindow()!=w||Title(w)!=title||Id(w)!=id) return "CUA_WINDOW_CHANGED";
        bitmap.Save(stream,ImageFormat.Png);
        return Convert.ToBase64String(stream.ToArray());
      }
    }
    if(op!="type") return "CUA_INVALID_ACTION";
    uint pid,childPid;
    var gui=new Gui(); gui.size=Marshal.SizeOf(gui);
    var thread=GetWindowThreadProcessId(w,out pid);
    if(!GetGUIThreadInfo(thread,ref gui)||!IsChild(w,gui.focus)) return "CUA_INPUT_UNSUPPORTED";
    var name=new StringBuilder(256); GetClassName(gui.focus,name,name.Capacity);
    var cls=name.ToString();
    if(cls!="Edit"&&!cls.StartsWith("WindowsForms10.EDIT.")) return "CUA_INPUT_UNSUPPORTED";
    if((GetWindowLong(gui.focus,-16)&0x820)!=0) return "CUA_INPUT_PROTECTED";
    var field=gui.focus;
    if(GetWindowThreadProcessId(field,out childPid)!=thread || childPid!=pid ||
       GetForegroundWindow()!=w||!GetGUIThreadInfo(thread,ref gui)||gui.focus!=field) return "CUA_WINDOW_LOST_FOCUS";
    IntPtr ignored;
    // EM_REPLACESEL targets this control only. No global keystrokes or clipboard.
    return SendMessageTimeout(field,0xC2,new IntPtr(1),value,2,1500,out ignored)==IntPtr.Zero ? "CUA_INPUT_FAILED":"OK";
  }
}
'@
[Console]::Write([AmpWindow]::Run($req.op,$req.title,$req.id,$req.value))
`

export function windowsAction(op: 'bind' | 'focus' | 'capture' | 'type', target: WindowBinding, value = ''): string {
  const shell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', bridge], {
    input: JSON.stringify({op, ...target, value}), windowsHide: true, encoding: 'utf8', timeout: 8000, maxBuffer: 16 * 1024 * 1024,
  })
  if (result.error || result.status !== 0) throw new Error('CUA_WINDOWS_UNAVAILABLE')
  const reply = result.stdout.trim()
  if (/^(CUA_|WINDOW_)/.test(reply)) throw new Error(reply)
  if (op === 'bind' ? !/^\d+:\d+$/.test(reply) : op === 'capture' ? !reply.startsWith('iVBOR') : reply !== 'OK') throw new Error('CUA_INVALID_RESPONSE')
  return reply
}
