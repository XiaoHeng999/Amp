import {spawn} from 'node:child_process'
import {terminateTree} from './process-tree.js'

interface Options {timeout:number;cwd?:string;env?:NodeJS.ProcessEnv;signal?:AbortSignal|undefined}
interface Result {status:number|null;stdout:string;stderr:string;error?:Error}

export function runProcess(file:string,args:string[],options:Options):Promise<Result> {
  return new Promise((resolve,reject)=>{
    options.signal?.throwIfAborted()
    const child=spawn(file,args,{cwd:options.cwd,env:options.env,stdio:['ignore','pipe','pipe'],
      shell:false,windowsHide:true,detached:process.platform!=='win32'})
    let remaining=1024*1024
    const out:Buffer[]=[],err:Buffer[]=[]
    let error:Error|undefined
    let cleanup:Promise<boolean>|undefined
    function stop(reason:string) {
      if (cleanup || !child.pid) return
      error=new Error(reason)
      // Backpressure keeps a noisy writer from exiting before Windows taskkill can find its tree.
      child.stdout.pause()
      child.stderr.pause()
      cleanup=terminateTree(child.pid).then(ok=>{
        if(ok) {
          child.stdout.resume()
          child.stderr.resume()
        } else {
          child.kill('SIGKILL')
          child.stdout.destroy()
          child.stderr.destroy()
        }
        return ok
      })
    }
    const abort=()=>stop('CANCELLED')
    const timer=setTimeout(()=>stop('TIMEOUT'),options.timeout)
    options.signal?.addEventListener('abort',abort,{once:true})
    function collect(target:Buffer[],data:Buffer) {
      if (cleanup) return
      target.push(data.subarray(0,remaining))
      remaining-=data.length
      if(remaining<0) stop('OUTPUT_LIMIT')
    }
    child.stdout.on('data',(data:Buffer)=>collect(out,data))
    child.stderr.on('data',(data:Buffer)=>collect(err,data))
    child.on('error',failure=>{error=failure})
    child.once('close',status=>{
      clearTimeout(timer)
      options.signal?.removeEventListener('abort',abort)
      const complete=(ok:boolean)=>{
        if(!ok) return reject(new Error('PROCESS_TREE_UNVERIFIED'))
        resolve({status:error?null:status,stdout:Buffer.concat(out).toString(),stderr:Buffer.concat(err).toString(),...(error?{error}:{})})
      }
      if(cleanup) void cleanup.then(complete,reject)
      else complete(true)
    })
  })
}
