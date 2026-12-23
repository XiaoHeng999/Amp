import {inspectPcb} from './inspection.js'
import {analyzeOutline,type Point} from './outline.js'

function xml(text:string) {
  return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replaceAll('"','&quot;').replaceAll("'",'&apos;')
}

export function renderPcbSvg(boardBytes:Buffer,view:'front'|'back'='front'):Buffer {
  const board=new TextDecoder('utf8',{fatal:true}).decode(boardBytes)
  const {edges,report}=analyzeOutline(board)
  const {footprints}=inspectPcb({board})
  const positions:Point[]=edges.flatMap(e=>[e.a,e.b])
  const parts=footprints.map(fp=>{
    const center={x:fp.xMm,y:fp.yMm}
    positions.push(center)
    const angle=-fp.angleDeg*Math.PI/180
    const pads=fp.pads.flatMap(p=>{
      const [x,y]=p.localMm??[]
      if (x===undefined || y===undefined) return []
      const point={x:center.x+x*Math.cos(angle)-y*Math.sin(angle),y:center.y+x*Math.sin(angle)+y*Math.cos(angle)}
      positions.push(point)
      return [{point,p}]
    })
    return {fp,center,pads}
  })
  if (!positions.length) positions.push({x:0,y:0},{x:30,y:20})
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity
  for (const {x,y} of positions) {
    left=Math.min(left,x); right=Math.max(right,x); top=Math.min(top,y); bottom=Math.max(bottom,y)
  }
  const width=Math.max(right-left,12),height=Math.max(bottom-top,8)
  const scale=Math.max(width,height)/80
  const project=(p:Point)=>`${view==='back'?left+right-p.x:p.x} ${p.y}`
  const label=(text:string)=>`<title>${xml(text)}</title>`
  const outline=edges.map(({id,a,b})=>
    `<path data-edge="${id}" d="M${project(a)} L${project(b)}">${label('Edge '+id+' · '+a.x+','+a.y+' → '+b.x+','+b.y+' mm')}</path>`).join('')
  const markers=parts.map(({fp,center},i)=>{
    const ref=fp.reference??'?'
    const info=`${ref} · ${fp.layer??'?'} · ${center.x},${center.y} mm · ${fp.angleDeg}° · ${fp.locked?'locked':'unlocked'}`
    return `<g id="fp-${i}" data-ref="${xml(ref)}" transform="translate(${project(center)})">
      ${label(info)}<circle r="${scale}" fill="none" stroke="${fp.layer==='B.Cu'?'#60a5fa':'#fbbf24'}" stroke-width="${scale*0.2}"/>
      <text x="${scale*1.3}" y="${-scale}">${xml(ref)}</text></g>`
  }).join('')
  const pads=parts.flatMap(({fp,pads},i)=>pads.map(({point,p},j)=>
    `<g id="pad-${i}-${j}" transform="translate(${project(point)})">${label((fp.reference??'?')+'.'+p.number+' · '+(p.net??'NC'))}<circle r="${scale*0.42}"/></g>`)).join('')
  const issues=[...report.gaps,...report.branches].map(p=>
    `<circle transform="translate(${project(p)})" r="${scale*0.75}">${label('Edge.Cuts '+p.x+','+p.y+' mm')}</circle>`).join('')
  const invalid=new Set([...report.crossingIds,...report.duplicateIds])
  const highlights=edges.filter(e=>invalid.has(e.id)).map(e=>
    `<path d="M${project(e.a)} L${project(e.b)}" stroke="#fb7185" stroke-width="${scale*0.5}"/>`).join('')
  const pad=scale*5
  const header=`${view==='back'?'BACK · mirrored X':'FRONT'} / ${report.status} / DRC not run`
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left-pad} ${top-pad*2} ${Math.max(width,scale*50)+pad*2} ${height+pad*3}" font-family="monospace" font-size="${scale*1.5}" fill="#f1f5f9">
  <rect x="${left-pad}" y="${top-pad*2}" width="${Math.max(width,scale*50)+pad*2}" height="${height+pad*3}" fill="#102e32"/>
  <text x="${left}" y="${top-pad}">${header}</text>
  <g id="outline" fill="none" stroke="#6ee7b7" stroke-width="${scale*0.3}" stroke-linecap="round">${outline}</g>
  <g id="footprints">${markers}</g><g id="pads" fill="#fcd34d">${pads}</g>
  <g id="issues" fill="#fb7185">${issues}${highlights}</g></svg>`)
}
