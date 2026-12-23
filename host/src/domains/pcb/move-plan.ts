import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {coordinate,field,inspectPcb,locateFootprint,parseBoard} from './inspection.js'
import {analyzeOutline} from './outline.js'
import {readPcbProject} from './project.js'

export interface MoveRequest {
  root:string
  stem:string
  outputRoot:string
  version:number
  reference:string
  dxMm:number
  dyMm:number
}

// First write scope: one front-side rectangular SMD pad per footprint, no zones, holes or keep-outs.
export function planFootprintMove(request:MoveRequest) {
  const {reference,dxMm,dyMm,version}=request
  if (!Number.isSafeInteger(version) || version<1 || !reference ||
      ![dxMm,dyMm].every(n=>Number.isFinite(n)&&Math.abs(n)<=10000&&Math.abs(n*1e6-Math.round(n*1e6))<1e-5) ||
      (Math.round(dxMm*1e6)===0 && Math.round(dyMm*1e6)===0)) throw new Error('INVALID_MOVE')
  const project=readPcbProject(resolve(request.root),request.stem)
  const report=inspectPcb(project)
  const [fp,...others]=locateFootprint(report,reference).matches
  if (!fp) throw new Error('TARGET_NOT_FOUND')
  if (others.length) throw new Error('AMBIGUOUS_REFERENCE')
  if (fp.locked) throw new Error('FOOTPRINT_LOCKED')
  const forms=parseBoard(project.board).children
  const {bounds,status,loops}=analyzeOutline(project.board).report
  const allowed=['version','generator','generator_version','general','paper','layers','setup',
    'net','footprint','gr_rect','segment','embedded_fonts']
  if (!['20240108','20241229'].includes(report.version??'') || !bounds || status!=='closed' || loops!==1 ||
      forms.some(n=>!allowed.includes(n.tag)) || forms.filter(n=>n.tag==='gr_rect').length!==1) {
    throw new Error('UNSUPPORTED_MOVE_BOARD')
  }
  const ids=new Set<string>()
  const boxes=forms.filter(n=>n.tag==='footprint').map((part,i)=>{
    const item=report.footprints[i]
    const pads=part.children.filter(p=>p.tag==='pad')
    const pad=pads[0]
    const at=pad && field(pad,'at')
    if (!item?.id || !item.reference || ids.has(item.id) || item.layer!=='F.Cu' || item.angleDeg!==0 ||
        part.children.some(c=>!['at','layer','uuid','locked','property','pad','embedded_fonts'].includes(c.tag)) ||
        !pad || pads.length!==1 || pad.args[1]!=='smd' || pad.args[2]!=='rect' ||
        !field(pad,'uuid')?.[0] || field(pad,'layers')?.[0]!=='F.Cu' ||
        !at || at.length<2 || at.some(n=>coordinate(n)!==0)) throw new Error('UNSUPPORTED_FOOTPRINT')
    ids.add(item.id)
    const [w,h]=field(pad,'size')??[]
    const halfX=coordinate(w)/2,halfY=coordinate(h)/2
    if (halfX<=0||halfY<=0) throw new Error('INVALID_PAD_SIZE')
    return {id:item.id,x:item.xMm,y:item.yMm,halfX,halfY}
  })
  const target=boxes.find(b=>b.id===fp.id)
  if (!target) throw new Error('UNSUPPORTED_FOOTPRINT')
  const xMm=Math.round((fp.xMm+dxMm)*1e6)/1e6,yMm=Math.round((fp.yMm+dyMm)*1e6)/1e6
  if (xMm-target.halfX<bounds.minX || xMm+target.halfX>bounds.maxX ||
      yMm-target.halfY<bounds.minY || yMm+target.halfY>bounds.maxY) throw new Error('OUTSIDE_BOARD')
  if (boxes.some(b=>b.id!==target.id && Math.abs(b.x-xMm)<=b.halfX+target.halfX &&
      Math.abs(b.y-yMm)<=b.halfY+target.halfY)) throw new Error('FOOTPRINT_COLLISION')
  const action={source:project.root,stem:project.stem,outputRoot:resolve(request.outputRoot),version,
    reference,id:target.id,from:{xMm:fp.xMm,yMm:fp.yMm},to:{xMm,yMm},nets:fp.pads.map(p=>p.net),
    sourceDigest:project.digest,hasTracks:forms.some(n=>n.tag==='segment')}
  return {...action,fingerprint:createHash('sha256').update(JSON.stringify(action)).digest('hex')}
}
