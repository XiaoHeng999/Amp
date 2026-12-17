import { common, createLowlight } from 'lowlight'
import type { RootContent } from 'hast'

const highlighter = createLowlight(common)
function render(nodes:RootContent[]): React.ReactNode {
  return nodes.map((node,i)=>{
    if (node.type==='text') return node.value
    if (node.type!=='element') return null
    const classes = node.properties.className
    return <span key={i} className={Array.isArray(classes)?classes.join(' '):''}>{render(node.children)}</span>
  })
}

export default function Highlight({lang,source}:{lang:string;source:string}) {
  try {
    if (source.length<=12000 && highlighter.registered(lang))
      return <>{render(highlighter.highlight(lang,source).children)}</>
  } catch { /* Unrecognized syntax still has a readable source. */ }
  return <>{source}</>
}
