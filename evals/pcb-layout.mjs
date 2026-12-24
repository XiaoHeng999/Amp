import {mkdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {digest} from './read-dataset.mjs'
import {readPcbProject} from '../host/dist/src/domains/pcb/project.js'

export function layout(seed) {
  if (!Number.isSafeInteger(seed)||seed<0) throw Error('INVALID_SEED')
  const family=['row','grid','staggered'][seed%3]
  const columns=family==='row'?4:3
  const pitch=7+Math.floor(seed/3)%4
  const count=family==='row'?4:family==='grid'?6:5
  const parts=Array.from({length:count},(_,i)=>{
    const row=Math.floor(i/columns),col=i%columns
    return {reference:'J'+(i+1),network:'N'+(i+1),locked:i===count-1,
      xMm:6+col*pitch+(family==='staggered'?row*3:0),yMm:7+row*pitch}
  })
  return {family,parts,width:16+(columns-1)*pitch,height:15+(count>columns?pitch:0)}
}

export function generateBoard(root,seed) {
  const spec=layout(seed)
  const uuid=label=>{
    const h=digest('amp/layout/'+seed+'/'+label)
    return [h.slice(0,8),h.slice(8,12),'5'+h.slice(13,16),'a'+h.slice(17,20),h.slice(20,32)].join('-')
  }
  const nets=spec.parts.map((p,i)=>`(net ${i+1} "${p.network}")`)
  const parts=spec.parts.map(({reference:r,xMm,yMm,locked},i)=>`
    (footprint "TeachingPad" (layer "F.Cu") (uuid "${uuid(r)}") (at ${xMm} ${yMm})
      ${locked?'(locked yes)':''}
      (property "Reference" "${r}" (at 0 -2) (layer "F.SilkS") (uuid "${uuid(r+'ref')}"))
      (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") ${nets[i]} (uuid "${uuid(r+'pad')}")))`)
  const board=`(kicad_pcb (version 20240108) (generator "pcbnew")
    (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
    (net 0 "") ${nets.join(' ')}
    (gr_rect (start 0 0) (end ${spec.width} ${spec.height}) (fill none)
      (stroke (width 0.05) (type default)) (layer "Edge.Cuts") (uuid "${uuid('edge')}"))
    ${parts.join('')})`
  mkdirSync(root)
  const write=(ext,data)=>writeFileSync(join(root,'demo.kicad_'+ext),data,{flag:'wx'})
  write('pcb',board)
  write('pro','{}\n')
  write('dru','(version 1)\n(rule "Teaching clearance" (constraint clearance (min 0.2mm)))\n')
  return {...spec,seed,sourceDigest:readPcbProject(resolve(root),'demo').digest}
}

if (import.meta.main) {
  const [root,seed]=process.argv.slice(2)
  console.log(JSON.stringify(generateBoard(root,Number(seed))))
}
