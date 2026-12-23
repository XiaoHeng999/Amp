// Fixed Host policy; inputs are generated locally and only the temporary fixtures are approved.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,writeFileSync,appendFileSync,readdirSync} from 'node:fs'
import {join,resolve,isAbsolute} from 'node:path'
import {fileURLToPath} from 'node:url'
import {sha256} from '../host/dist/src/domains/blender/material-candidate.js'
import {previewMaterialCandidate} from '../host/dist/src/domains/blender/material-preview.js'
import {planSpatialEdit} from '../host/dist/src/domains/blender/spatial-plan.js'
import {createSpatialCandidate} from '../host/dist/src/domains/blender/spatial-transaction.js'

const binary=process.env.AMP_BLENDER_BIN
const [out,start='42',rounds='3']=process.argv.slice(2)
const first=Number(start), count=Number(rounds)
if (!out || !binary || !isAbsolute(binary) || !Number.isSafeInteger(first) || first<0 ||
    !Number.isSafeInteger(count) || count<1 || !Number.isSafeInteger(first+count)) {
  throw Error('Set AMP_BLENDER_BIN and run blender-spatial.mjs NEW_DIR [SEED] [ROUNDS]')
}
const root=resolve(out)
mkdirSync(root)
const save=(path,value)=>writeFileSync(path,JSON.stringify(value,null,2)+'\n',{flag:'wx'})
const hash=path=>sha256(readFileSync(path))
const reference='桌面'
const place={op:'place',reference}
const move=(x,y,z)=>({op:'move',frame:'reference',reference,meters:[x,y,z]})
const contact={kind:'contact',reference}
const visible={kind:'visible',camera:'主相机'}
const planar=meters=>({kind:'planar',reference,meters})
const cases=[
  ['S01','把杯子放在桌面中央。',[place],[contact,planar(0)],0],
  ['S02','居中放置，沿桌面局部 X 正向移 10 cm，保持在相机内。',
    [place,move(0.1,0,0)],[contact,planar(0.1),visible],0.1],
  ['S03','旋转杯子后重新放在中央。',[{op:'rotate',frame:'world',degrees:90,axis:'Z'},place],[contact,planar(0)],0],
  ['S04','沿自身高度轴放大一倍并置于桌面。',[{op:'scale',frame:'local',factors:[1,1,2]},place],
    [contact,{kind:'distance',reference,meters:0.16}],0],
  ['S05','移动后沿桌面 Y 对齐，保持 X 偏移 15 cm。',[place,move(0.15,0.08,0),{op:'align',axes:'Y',reference}],
    [contact,{kind:'offset',reference,meters:[0.15,0,0.1]}],0.15],
  ['S06','杯子离开桌面，禁止交付。',[place,move(0,0,0.03)],[contact],'SURFACE_FLOATING'],
  ['S07','杯子穿入桌面，禁止交付。',[place,move(0,0,-0.03)],[contact],'SURFACE_PENETRATING'],
  ['S08','移出桌面支撑范围，禁止交付。',[place,move(0.5,0,0)],[contact],'SURFACE_UNDETERMINED'],
  ['S09','移出相机画幅，禁止交付。',[place,move(3,0,0)],[visible],'CAMERA_OUTSIDE_FRAME'],
  ['S10','放置后距离约束不满足，禁止交付。',[place,move(0.2,0,0)],[planar(0.1)],'DISTANCE_MISMATCH'],
  ['S11','放置后第二步找不到参考系，撤销本次候选。',[place,{...move(0.1,0,0),reference:'缺失参考系'}],
    [contact],'TARGET_NOT_FOUND'],
]
// Project the known rim and torus profile directly onto each tabletop axis.
// The 48-point rim includes all 15-degree fixture angles. The handle has 12 minor segments.
function analyticOrigin({angle,center},id,goal) {
  const heading=id==='S03'?Math.PI:Math.PI/2
  function midpoint(axis) {
    const u=Math.cos(axis-heading), v=Math.sin(axis-heading)
    const ring=Array.from({length:12},(_,k)=>k*Math.PI/6)
    const radius=0.027*Math.abs(u)+0.005*Math.max(...ring.map(t=>Math.abs(u)*Math.cos(t)+v*Math.sin(t)))
    const handle=0.049*u
    return (Math.max(0.046,handle+radius)+Math.min(-0.046,handle-radius))/2
  }
  const x=goal-midpoint(angle), y=-midpoint(angle+Math.PI/2)
  return [center[0]+x*Math.cos(angle)-y*Math.sin(angle),
    center[1]+x*Math.sin(angle)+y*Math.cos(angle),id==='S04'?0.16:0.1]
}

const results=[]
for (let seed=first;seed<first+count;seed++) {
  const folder=join(root,String(seed))
  mkdirSync(folder)
  const layout={seed,angle:((seed%9)-4)*Math.PI/12,center:[(seed%5-2)*0.03,(seed%3-1)*0.04,0]}
  save(join(folder,'layout.json'),layout)
  execFileSync(binary,['-b','--factory-startup','--disable-autoexec','--python-exit-code','1','--python',
    fileURLToPath(new URL('../scripts/blender/spatial_scene.py',import.meta.url)),'--',folder],
    {timeout:30000,stdio:['ignore','ignore','inherit']})
  const source=join(folder,'source.blend')
  const sourceDigest=hash(source)
  let previous
  for (const [id,instruction,steps,checks,goal] of cases) {
    const path=join(folder,id)
    mkdirSync(path)
    const edit={source,destination:join(folder,id+'.blend'),object:'杯子',steps,checks,toleranceMeters:1e-5}
    const expected=typeof goal==='number'?'edited':goal
    const row={id,seed,status:'failed',expected,sourceDigest}
    const startTime=performance.now()
    try {
      const {fingerprint}=await planSpatialEdit(edit)
      save(join(path,'task.json'),{instruction,steps,checks,object:edit.object,toleranceMeters:edit.toleranceMeters,
        sourceDigest,fingerprint,approval:'simulated'})
      let candidate
      try {
        candidate=await createSpatialCandidate(binary,edit,fingerprint)
        row.actual='edited'
      } catch(error) { row.actual=error.message }
      assert.equal(sourceDigest,hash(source))
      if (previous) assert.equal(hash(previous.path),previous.artifactDigest)
      assert.equal(existsSync(edit.destination),expected==='edited')
      assert.equal(row.actual,expected)
      assert.ok(!readdirSync(folder).some(name=>name.startsWith('.amp-spatial-')))
      if (candidate) {
        const {receipt}=candidate
        save(join(path,'receipt.json'),candidate)
        assert.equal(candidate.artifactDigest,hash(candidate.path))
        assert.equal(receipt.history.length,steps.length)
        assert.equal(receipt.checks.length,checks.length)
        assert.ok(receipt.nonTargetUnchanged)
        const expectedOrigin=analyticOrigin(layout,id,goal)
        const actualOrigin=receipt.worldMatrix.slice(0,3).map(r=>r[3])
        row.originError=Math.max(...actualOrigin.map((x,i)=>Math.abs(x-expectedOrigin[i])))
        assert.ok(row.originError<=edit.toleranceMeters,'WORLD_POSITION_MISMATCH')
        if (id==='S02') {
          const preview=await previewMaterialCandidate(binary,{...candidate,source})
          for(const name of ['before','after']) writeFileSync(join(path,name+'.png'),preview[name])
        }
        previous=candidate
      }
      row.status='passed'
    } catch(error) {row.error=error.message}
    row.elapsedMs=Math.round(performance.now()-startTime)
    results.push(row)
    appendFileSync(join(root,'results.jsonl'),JSON.stringify(row)+'\n')
    console.log(seed,id,row.status,row.error??'')
  }
}
const score=rows=>({passed:rows.filter(r=>r.status==='passed').length,total:rows.length})
const report={mode:'scripted-host',projects:count,edits:score(results.filter(r=>r.expected==='edited')),
  rejections:score(results.filter(r=>r.expected!=='edited')),overall:score(results),
  families:Object.fromEntries(cases.map(([id])=>[id,score(results.filter(r=>r.id===id))]))}
save(join(root,'summary.json'),report)
console.log(report)
if (report.overall.passed!==results.length) process.exitCode=1
