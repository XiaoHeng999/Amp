import { spawn } from 'node:child_process'
import { join } from 'node:path'

export function terminateTree(pid:number) {
  if (process.platform==='win32') {
    return new Promise<boolean>(resolve=>{
      const killer=spawn(join(process.env.SystemRoot??'C:\\Windows','System32','taskkill.exe'),
        ['/PID',String(pid),'/T','/F'],{stdio:'ignore',windowsHide:true,timeout:5000})
      killer.on('error',()=>resolve(false))
      killer.on('close',code=>resolve(code===0))
    })
  }
  try {process.kill(-pid,'SIGKILL');return Promise.resolve(true)}
  catch {return Promise.resolve(false)}
}
