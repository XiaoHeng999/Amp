import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {runProcess} from '../process.js'
import {runKiCad} from './kicad.js'
import {planFootprintMove,type MoveRequest} from './move-plan.js'
import {readPcbProject,snapshotPcbProject,type PcbProject} from './project.js'
import {compareChecks,summarizeCheck} from './rule-report.js'
import {inspectPcb} from './inspection.js'
import {analyzeOutline} from './outline.js'

// The Python executable and kicad-cli are selected by the trusted host, not by the model.
export interface PcbTools {cli:string;python:string}
const moveScript=`
import json, sys, pcbnew as p
q=json.loads(sys.argv[1])
def require(ok):
    if not ok:
        raise ValueError("PCB_REOPEN_MISMATCH")
require(p.GetBuildVersion().split("-")[0] == q["version"])
def state(board):
    parts = {}
    for fp in board.GetFootprints():
        pads = sorted((pad.m_Uuid.AsString(),pad.GetNumber(),pad.GetNetname(),
                         pad.GetSize().x,pad.GetSize().y,pad.GetShape(),
                         pad.GetPosition().x-fp.GetPosition().x,pad.GetPosition().y-fp.GetPosition().y)
                         for pad in fp.Pads())
        parts[fp.m_Uuid.AsString()] = (fp.GetReference(),fp.GetLayerName(),fp.IsLocked(),
            fp.GetOrientationDegrees(),fp.GetPosition().x,fp.GetPosition().y,pads)
    tracks = sorted((t.m_Uuid.AsString(),t.GetLayerName(),t.GetNetname(),t.GetWidth(),
                     t.GetStart().x,t.GetStart().y,t.GetEnd().x,t.GetEnd().y) for t in board.GetTracks())
    return parts,tracks
b=p.LoadBoard(q["file"])
target=[f for f in b.GetFootprints() if f.m_Uuid.AsString()==q["id"]]
require(len(target)==1 and not target[0].IsLocked())
fp=target[0]
require(fp.GetReference()==q["reference"])
expected=state(b)
prior=expected[0][q["id"]]
dest=p.VECTOR2I(round(q["xMm"]*1000000),round(q["yMm"]*1000000))
expected[0][q["id"]]=(*prior[:4],dest.x,dest.y,prior[6])
fp.SetPosition(dest)
require(state(b)==expected)
require(p.SaveBoard(q["file"],b,True))
require(state(p.LoadBoard(q["file"]))==expected)
`

async function checkedDrc(cli:string,project:PcbProject,signal?:AbortSignal) {
  const run=await runKiCad(cli,project,'drc',signal)
  if (run.status!=='completed') throw new Error('DRC_'+run.status.toUpperCase())
  return {summary:summarizeCheck(run,project),raw:run.raw}
}

export async function createFootprintCandidate(tools:PcbTools,input:MoveRequest,
    approvedFingerprint:string,signal?:AbortSignal) {
  signal?.throwIfAborted()
  const plan=planFootprintMove(input)
  if (plan.fingerprint!==approvedFingerprint) throw new Error('STALE_OR_UNAPPROVED_MOVE')
  const project=readPcbProject(plan.source,plan.stem)
  if (project.digest!==plan.sourceDigest) throw new Error('PCB_CHANGED')
  const before=await checkedDrc(tools.cli,project,signal)
  if (!before.summary.version.startsWith('9.')) throw new Error('UNSUPPORTED_KICAD_VERSION')
  if (before.summary.errors) throw new Error('BASELINE_DRC_ERRORS')
  const root=await mkdtemp(join(tmpdir(),'amp-move-'))
  try {
    const copy=snapshotPcbProject(project,root,1)
    const file=join(copy.path,plan.stem+'.kicad_pcb')
    const run=await runProcess(tools.python,['-c',moveScript,JSON.stringify({file,id:plan.id,
      reference:plan.reference,version:before.summary.version,...plan.to})],{cwd:copy.path,timeout:30000,signal})
    if (run.error) throw run.error
    if (run.status!==0) throw new Error('PCB_EDIT_OR_REOPEN_FAILED')
    const candidate=readPcbProject(copy.path,plan.stem)
    const prior=inspectPcb(project)
    const next=inspectPcb(candidate)
    const expected=prior.footprints.map(fp=>fp.id===plan.id?{...fp,...plan.to}:fp)
    const order=(a:{id:string|null},b:{id:string|null})=>String(a.id).localeCompare(String(b.id))
    if (!isDeepStrictEqual(expected.sort(order),next.footprints.sort(order)) ||
        !isDeepStrictEqual(prior.networks.sort(),next.networks.sort()) ||
        !isDeepStrictEqual(analyzeOutline(project.board).report,analyzeOutline(candidate.board).report)) {
      throw new Error('PCB_SEMANTIC_DRIFT')
    }
    const after=await checkedDrc(tools.cli,candidate,signal)
    const delta=compareChecks(before.summary,after.summary)
    if (delta.added.length || after.summary.errors) {
      throw new MoveViolation(before,after,delta)
    }
    if (readPcbProject(plan.source,plan.stem).digest!==plan.sourceDigest) throw new Error('PCB_CHANGED')
    signal?.throwIfAborted()
    const artifact=snapshotPcbProject(candidate,plan.outputRoot,plan.version)
    return {plan,artifact,before,after,delta}
  } finally {await rm(root,{recursive:true,force:true})}
}

type Checked=Awaited<ReturnType<typeof checkedDrc>>
export class MoveViolation extends Error {
  constructor(readonly before:Checked,readonly after:Checked,readonly delta:ReturnType<typeof compareChecks>) {
    super('PCB_NEW_VIOLATIONS')
  }
}
