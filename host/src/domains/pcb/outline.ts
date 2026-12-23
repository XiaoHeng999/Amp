import {coordinate,field,parseBoard,type Form} from './inspection.js'

export type Point={x:number;y:number}
interface Edge {a:Point;b:Point;id:number}
const toleranceMm=0.001
const tau=Math.PI*2
const angle=(n:number)=>(n%tau+tau)%tau
const near=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y)<=toleranceMm
const cross=(a:Point,b:Point,p:Point)=>(b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x)

function point(shape:Form,key:string):Point {
  const args=field(shape,key)
  return {x:coordinate(args?.[0]),y:coordinate(args?.[1])}
}

// Approximate circular paths at <= 3 degrees per chord, including exact quadrant extrema.
function curve(center:Point,r:number,start:number,sweep:number) {
  if (!Number.isFinite(r) || r<=toleranceMm) throw new Error('INVALID_RADIUS')
  const count=Math.ceil(Math.abs(sweep)*120/tau)
  const positions=Array.from({length:count+1},(_,i)=>i/count)
  for(let i=0;i<4;i++) {
    const fraction=angle(Math.sign(sweep)*(i*Math.PI/2-start))/Math.abs(sweep)
    if (fraction>0 && fraction<1 && Math.abs(fraction*count-Math.round(fraction*count))>1e-8) positions.push(fraction)
  }
  return positions.sort((a,b)=>a-b).map(t=>({
    x:center.x+r*Math.cos(start+t*sweep),y:center.y+r*Math.sin(start+t*sweep),
  }))
}

function polyline(shape:Form):Point[] {
  const b=point(shape,'end')
  if (shape.tag==='gr_circle') {
    const c=point(shape,'center')
    return curve(c,Math.hypot(b.x-c.x,b.y-c.y),0,tau)
  }
  const a=point(shape,'start')
  if (shape.tag==='gr_line') return [a,b]
  if (shape.tag==='gr_rect') return [a,{x:b.x,y:a.y},b,{x:a.x,y:b.y},a]
  if (shape.tag!=='gr_arc') throw new Error('UNSUPPORTED_EDGE')
  const m=point(shape,'mid')
  const d=2*cross(a,m,b)
  if (Math.abs(d)<1e-10) throw new Error('INVALID_ARC')
  const u=(m.x-a.x)**2+(m.y-a.y)**2,v=(b.x-a.x)**2+(b.y-a.y)**2
  const c={x:a.x+(u*(b.y-a.y)-v*(m.y-a.y))/d,y:a.y+(v*(m.x-a.x)-u*(b.x-a.x))/d}
  const theta=(p:Point)=>Math.atan2(p.y-c.y,p.x-c.x)
  const start=theta(a),ccw=angle(theta(b)-start)
  const points=curve(c,Math.hypot(a.x-c.x,a.y-c.y),start,angle(theta(m)-start)<ccw?ccw:ccw-tau)
  points[0]=a
  points[points.length-1]=b
  return points
}

function intersects({a,b}:Edge,{a:c,b:d}:Edge) {
  for (const axis of ['x','y'] as const) {
    if (Math.max(a[axis],b[axis])<Math.min(c[axis],d[axis]) ||
        Math.max(c[axis],d[axis])<Math.min(a[axis],b[axis])) return false
  }
  return cross(a,b,c)*cross(a,b,d)<=0 && cross(c,d,a)*cross(c,d,b)<=0
}

function contains(edges:Edge[],p:Point) {
  return edges.reduce((inside,{a,b})=>
    (a.y>p.y)!==(b.y>p.y) && p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x ? !inside:inside,false)
}

export function analyzeOutline(source:string) {
  const board=parseBoard(source)
  const onEdge=(shape:Form)=>field(shape,'layer')?.[0]==='Edge.Cuts'
  const shapes=board.children.filter(onEdge)
  const unsupported:string[]=[]
  for (const fp of board.children.filter(c=>c.tag==='footprint')) {
    if (fp.children.some(onEdge)) unsupported.push('footprint_edge')
  }
  const edges:Edge[]=[],nodes:Point[]=[]
  const adjacent=new Map<Point,Edge[]>()
  const duplicates:number[]=[],crossings:number[]=[]
  function snap(p:Point) {
    const known=nodes.find(other=>near(p,other))
    if (known) return known
    nodes.push(p)
    adjacent.set(p,[])
    return p
  }
  for(const [id,shape] of shapes.entries()) {
    if(edges.length>=3000 || id>=3000) {unsupported.push('complexity_limit');break}
    let points:Point[]
    try {points=polyline(shape)}
    catch(error) {
      if (!(error instanceof Error)) throw error
      unsupported.push(shape.tag)
      continue
    }
    if (points.length<2) {unsupported.push(shape.tag);continue}
    let previous:Point|undefined
    for(const p of points) {
      const current=snap(p)
      if (current===previous) {unsupported.push('degenerate');continue}
      if (previous) {
        const edge={a:previous,b:current,id}
        for (const other of edges) {
          if ((edge.a===other.a && edge.b===other.b)||(edge.a===other.b && edge.b===other.a)) {
            duplicates.push(id)
            break
          }
          if (edge.a!==other.a && edge.a!==other.b && edge.b!==other.a && edge.b!==other.b &&
              intersects(edge,other)) {crossings.push(id,other.id);break}
        }
        adjacent.get(previous)?.push(edge)
        adjacent.get(current)?.push(edge)
        edges.push(edge)
      }
      previous=current
    }
  }
  const gaps=nodes.filter(p=>adjacent.get(p)?.length===1)
  const branches=nodes.filter(p=>(adjacent.get(p)?.length??0)>2)
  const loops:Edge[][]=[]
  if (!gaps.length && !branches.length && !duplicates.length && !crossings.length && !unsupported.length) {
    const visited=new Set<Edge>()
    for(const edge of edges) {
      if (visited.has(edge)) continue
      const loop:Edge[]=[]
      const stack=[edge]
      while(stack.length) {
        const next=stack.pop()
        if (!next || visited.has(next)) continue
        visited.add(next)
        loop.push(next)
        for(const p of [next.a,next.b]) stack.push(...(adjacent.get(p)??[]))
      }
      loops.push(loop)
    }
  }
  const depths=loops.map(loop=>loops.filter(other=>other!==loop && loop[0] && contains(other,loop[0].a)).length)
  const slots=depths.filter(depth=>depth===1).length
  const status=unsupported.length?'unsupported':duplicates.length?'duplicate':crossings.length||branches.length?
    'intersection':gaps.length?'open':!loops.length?'missing':loops.length-slots!==1?'multiple_regions':'closed'
  const bounds=nodes.length?{
    minX:Math.min(...nodes.map(p=>p.x)),maxX:Math.max(...nodes.map(p=>p.x)),
    minY:Math.min(...nodes.map(p=>p.y)),maxY:Math.max(...nodes.map(p=>p.y)),
  }:null
  return {edges,report:{status,toleranceMm,bounds,slots,loops:loops.length,gaps,branches,
    duplicateIds:[...new Set(duplicates)],crossingIds:[...new Set(crossings)],unsupported}}
}
