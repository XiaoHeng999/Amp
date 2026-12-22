import { diffHeaders } from './actions.js'
import { currentPatch, patchBytes } from './patch-store.js'

type Owner=Parameters<typeof currentPatch>[0]
const lines=(data:Buffer)=>data.toString().match(/[^\n]*\n|[^\n]+$/g)??[]
const mark=(prefix:string,line:string)=>prefix+line+(line.endsWith('\n')?'':'\n\\ No newline at end of file\n')

// Trim unchanged edges first. Bound the remaining longest-common-subsequence
// table even for pathological inputs consisting of thousands of tiny lines.
export function changedLines(path:string,original:Buffer,proposed:Buffer) {
  const a=lines(original), b=lines(proposed)
  let start=0,m=a.length,n=b.length
  while(start<m && start<n && a[start]===b[start]) start++
  while(m>start && n>start && a[m-1]===b[n-1]) { m--; n-- }
  const width=n-start+1
  const cells=(m-start+1)*width
  if(cells>1_000_000) return {diff:'',truncated:true,added:null,removed:null}
  const table=new Uint16Array(cells)
  const at=(i:number,j:number)=>(i-start)*width+j-start
  for(let i=m-1;i>=start;i--) for(let j=n-1;j>=start;j--){
    const k=at(i,j)
    table[k]=a[i]===b[j]?1+(table[k+width+1]??0):Math.max((table[k+width]??0),(table[k+1]??0))
  }
  const common=(table[0]??0)
  const added=n-start-common, removed=m-start-common
  let diff=diffHeaders(path).join('\n')+'\n'
  let i=start,j=start
  while(i<m || j<n) {
    if(i<m && j<n && a[i]===b[j]) { i++; j++; continue }
    const left=i,right=j
    let body=''
    while(i<m || j<n) {
      if(i<m && j<n && a[i]===b[j]) break
      if(i<m && (j===n || (table[at(i+1,j)]??0)>=(table[at(i,j+1)]??0))) body+=mark('-',a[i++]??'')
      else body+=mark('+',b[j++]??'')
    }
    diff+=`@@ -${left+Number(i>left)},${i-left} +${right+Number(j>right)},${j-right} @@\n`+body
    if(Buffer.byteLength(diff)>8192) return {diff:'',truncated:true,added,removed}
  }
  return {diff,truncated:false,added,removed}
}

export function previewPatch(owner:Owner,candidateId:string,version:number) {
  const candidate=currentPatch(owner)
  if(candidate?.candidateId!==candidateId || candidate.version!==version) throw new Error('STALE_CANDIDATE')
  const {original,proposed}=patchBytes(owner,candidateId)
  return {...candidate,...changedLines(candidate.path,original,proposed)}
}
