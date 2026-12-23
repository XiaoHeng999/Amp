import {renderPcbSvg} from './preview.js'
import {analyzeOutline} from './outline.js'
import type {Finding} from './rule-report.js'
import type {planFootprintMove} from './move-plan.js'

// The background is the original board. A rejected proposal is never labeled as delivered.
export function renderMoveOverlay(board:string,plan:ReturnType<typeof planFootprintMove>,
    added:Finding[],status:'candidate'|'rejected') {
  const {bounds}=analyzeOutline(board).report
  if (!bounds) throw new Error('INVALID_BOARD_OUTLINE')
  const scale=Math.max(bounds.maxX-bounds.minX,bounds.maxY-bounds.minY,12)/80
  const {from,to}=plan
  const dx=to.xMm-from.xMm,dy=to.yMm-from.yMm
  if (![dx,dy,from.xMm,from.yMm,to.xMm,to.yMm].every(Number.isFinite)) throw new Error('INVALID_OVERLAY')
  const color=status==='candidate'?'#4ade80':'#fb7185'
  const svg=renderPcbSvg(Buffer.from(board)).toString()
  const markers=added.flatMap(f=>f.items.map(item=>
    `<circle cx="${item.xMm}" cy="${item.yMm}" r="${scale*1.8}" fill="none" stroke="#fb7185" stroke-width="${scale*0.25}"/>`)).join('')
  return Buffer.from(svg.replace('</svg>',`
  <g id="proposed-motion" stroke="${color}" stroke-width="${scale*0.3}" fill="none">
    <path d="M ${from.xMm} ${from.yMm} L ${to.xMm} ${to.yMm}"/>
    <path transform="translate(${to.xMm} ${to.yMm}) rotate(${Math.atan2(dy,dx)*180/Math.PI}) scale(${scale})" d="M-1 -0.6 L0 0 L-1 0.6" stroke-width="0.3"/>
    <circle cx="${to.xMm}" cy="${to.yMm}" r="${scale}"/>
  </g>
  <g id="new-findings">${markers}</g>
  <text x="${bounds.minX}" y="${bounds.maxY+3*scale}" fill="${color}">${status} · Δ (${dx.toFixed(3)}, ${dy.toFixed(3)}) mm · +${added.length} findings</text>
  </svg>`).replace('DRC not run','source + proposal'))
}
