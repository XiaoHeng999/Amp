import { Ajv } from 'ajv'
import { lstat, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { sha256 } from './material-candidate.js'

type Triple = [number,number,number]
type Frame = {frame:'world'|'local'} | {frame:'reference';reference:string}
type Motion = {op:'move';meters:Triple} | {op:'rotate';axis:'X'|'Y'|'Z';degrees:number} |
  {op:'scale';factors:Triple}
type Step = (Motion & Frame) | {op:'place';reference:string} |
  {op:'align';reference:string;axes:string}
type Check = {kind:'visible';camera:string} | {kind:'contact';reference:string} |
  {kind:'distance'|'planar';reference:string;meters:number} |
  {kind:'offset';reference:string;meters:Triple}

export interface SpatialEdit {
  source:string
  destination:string
  object:string
  steps:Step[]
  checks:Check[]
  toleranceMeters:number
}

const name = {type:'string',minLength:1,maxLength:512,pattern:'^[^\\x00]+$'}
const vector = (positive=false)=>({type:'array',minItems:3,maxItems:3,
  items:{type:'number',...(positive?{exclusiveMinimum:0}:{})}})
const fields = (properties:Record<string,unknown>)=>({type:'object',properties,
  required:Object.keys(properties),additionalProperties:false})
const motions = [
  {op:{const:'move'},meters:vector()},
  {op:{const:'rotate'},axis:{enum:['X','Y','Z']},degrees:{type:'number'}},
  {op:{const:'scale'},factors:vector(true)},
]
const validate = new Ajv({strict:true,ownProperties:true}).compile<SpatialEdit>(fields({
  source:name,destination:name,object:name,toleranceMeters:{type:'number',exclusiveMinimum:0,maximum:0.01},
  steps:{type:'array',minItems:1,maxItems:32,items:{oneOf:[
    ...motions.flatMap(m=>[fields({...m,frame:{enum:['world','local']}}),
      fields({...m,frame:{const:'reference'},reference:name})]),
    fields({op:{const:'place'},reference:name}),
    fields({op:{const:'align'},reference:name,axes:{enum:['X','Y','Z','XY','XZ','YZ','XYZ']}}),
  ]}},
  checks:{type:'array',maxItems:32,items:{oneOf:[
    fields({kind:{const:'visible'},camera:name}),
    fields({kind:{const:'contact'},reference:name}),
    fields({kind:{enum:['distance','planar']},reference:name,meters:{type:'number',minimum:0}}),
    fields({kind:{const:'offset'},reference:name,meters:vector()}),
  ]}},
}))

export async function spatialBytes(path:string) {
  const info=await lstat(path)
  if (!info.isFile() || info.nlink!==1 || info.size>64*1024*1024) throw new Error('INVALID_SOURCE')
  return readFile(path)
}

// Normalize once before any await so subsequent caller mutations cannot change the action.
export async function planSpatialEdit(input:SpatialEdit) {
  const action:unknown=structuredClone(input)
  if (!validate(action)) throw new Error('INVALID_SPATIAL_EDIT')
  action.source=resolve(action.source)
  action.destination=resolve(action.destination)
  if (action.source===action.destination || dirname(action.source)!==dirname(action.destination) ||
    !action.source.endsWith('.blend') || !action.destination.endsWith('.blend')) throw new Error('INVALID_SCENE_PATH')
  for (const operation of [...action.steps,...action.checks]) {
    if ('reference' in operation && operation.reference===action.object) throw new Error('SELF_REFERENCE')
  }
  const sourceDigest=sha256(await spatialBytes(action.source))
  const fingerprint=sha256(JSON.stringify({action,sourceDigest}))
  return {action,sourceDigest,fingerprint}
}
