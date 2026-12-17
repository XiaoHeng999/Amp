import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { BrowserSessions } from '../host/dist/src/domains/browser/browser-workflow.js'
import {
  createSceneCopy,
  renderScenePreview,
  setSceneMaterial,
} from '../host/dist/src/domains/blender/blender-workflow.js'

const { chromium } = createRequire(new URL('../desktop/package.json', import.meta.url))('playwright-core')
const blender = process.env.BLENDER_BIN
async function scene(id, dir, source) {
  const original = join(dir, 'source.blend')
  const execute = (file, expr) =>
    execFileSync(blender, ['-b', file, '--python-exit-code', '1', '--python-expr', expr], { timeout: 45000 })
  const dimensions =
    id === 'X02' ? source.text.split(',').map((n) => Number(n) / 1000) : [2, 2, id === 'D05' ? 4 : 2]
  const script = `
import bpy
s=bpy.context.scene
r=s.render
r.engine='CYCLES'
s.cycles.samples=2
s.cycles.use_denoising=False
r.resolution_x,r.resolution_y=${id === 'D03' ? '1920,1080' : '96,96'}
r.resolution_percentage=100
cube=bpy.data.objects['Cube']
cube.dimensions=${JSON.stringify(dimensions)}
if '${id}'=='D01':
    bpy.data.objects.remove(cube,do_unlink=True)
    for i in range(3):
        bpy.ops.mesh.primitive_uv_sphere_add(location=(i*3,0,0))
        bpy.context.object.data.materials.append(bpy.data.materials.new(str(i)))
if '${id}'=='D03':
    for x in [-3,3]:
        bpy.ops.object.light_add(type='AREA',location=(x,0,5))
        bpy.context.object.data.energy=150
bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(original)})
`
  execute('--factory-startup', script)
  const input = readFileSync(original)
  for (const version of id === 'D04' ? [1, 2] : [1]) {
    const copy = createSceneCopy(original, dir, version)
    const color =
      id === 'X04' ? JSON.parse(source.text) : id === 'D04' && version === 1 ? [1, 0, 0] : [0, 0, 1]
    if (id !== 'D01') await setSceneMaterial(blender, copy, 'Cube', 'Test', true, color)
    execute(
      copy.path,
      `
import bpy
s=bpy.context.scene
if '${id}'=='D01':
    spheres=[o for o in s.objects if o.type=='MESH']
    assert len(spheres)==len(set(o.active_material.name for o in spheres))==3
else:
    obj=s.objects['Cube']
    assert tuple(obj.active_material.diffuse_color[:3])==tuple(${JSON.stringify(color)})
    assert all(abs(a-b)<0.0001 for a,b in zip(obj.dimensions,${JSON.stringify(id === 'X02' ? [0.2, 0.3, 0.4] : dimensions)}))
if '${id}'=='D03':
    assert s.camera and len([o for o in s.objects if o.type=='LIGHT'])==3
`,
    )
    if (['D03', 'D04', 'X02', 'X04'].includes(id)) {
      const png = await renderScenePreview(blender, readFileSync(copy.path))
      const path = join(process.env.AMP_EVAL_EVIDENCE, id + '-' + version + '.png')
      writeFileSync(path, png)
      execFileSync('python3', [
        '-c',
        `
from PIL import Image,ImageStat
import sys
im=Image.open(sys.argv[1]).convert('RGB')
assert im.size==${id === 'D03' ? '(1920,1080)' : '(96,96)'}
assert max(ImageStat.Stat(im).stddev)>1
if '${id}'=='D04':
    r,g,b=ImageStat.Stat(im.crop((38,38,58,58))).mean
    assert (r>b if ${version}==1 else b>r)
`,
        path,
      ])
    }
    assert.deepEqual(readFileSync(original), input)
  }
  return source ? { url: source.url, requirement: source.text } : {}
}

export async function domains(check) {
  const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] })
  const sessions = new BrowserSessions(browser)
  let submits = 0
  const server = createServer((req, res) => {
    const path = req.url
    if (path === '/B02' || path === '/via') {
      res.writeHead(302, { Location: path === '/via' ? '/date' : '/via' })
      return res.end()
    }
    res.setHeader('content-type', 'text/html; charset=utf-8')
    if (path === '/receipt') return res.end('receipt-' + ++submits)
    const pages = {
      '/1': 'A 299 11',
      '/2': 'B 300 11\nC 298 10',
      '/3': 'D 99 20',
      '/date': '2027-01-02',
      '/B05':
        '<script>setTimeout(()=>document.body.innerHTML="<pre>甲 7\\n乙 10\\n丙 3\\n丁 9</pre>",200)</script>',
      '/X02': '200,300,400',
      '/X04': '[0,1,0]',
    }
    res.end(
      path in pages
        ? '<pre>' + pages[path] + '</pre>'
        : '<form method="post" action="/receipt"><input name="name"><input name="email"><button type="submit">OK</button></form>',
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + server.address().port
  try {
    for (const id of ['B01', 'B02', 'B03', 'B04', 'B05', 'X02', 'X04'])
      await check(id, 'domain', async (dir) => {
        const page = await sessions.create(id)
        page.setDefaultTimeout(5000)
        const visit = async (path) => {
          await sessions.navigate(id, base + '/' + path)
          return sessions.readPage(id)
        }
        if (id === 'B01') {
          const rows = []
          for (const n of [1, 2, 3]) {
            for (const row of (await visit(n)).text.split('\n')) {
              const [name, price, stock] = row.split(' ')
              if (+price < 300 && +stock > 10) rows.push([name, price, stock].join(','))
            }
          }
          writeFileSync(join(dir, 'items.csv'), rows.join('\n'))
          assert.equal(readFileSync(join(dir, 'items.csv'), 'utf8'), 'A,299,11\nD,99,20')
          return
        }
        const source = await visit(id)
        if (id.startsWith('X')) return scene(id, dir, source)
        if (id === 'B02') return assert.deepEqual(source, { url: base + '/date', text: '2027-01-02' })
        if (id === 'B05') {
          await page.getByText('乙 10', { exact: false }).waitFor()
          const sorted = (await sessions.readPage(id)).text
            .split('\n')
            .sort((a, b) => +b.slice(2) - a.slice(2))
          return assert.deepEqual(sorted.slice(0, 3), ['乙 10', '丁 9', '甲 7'])
        }
        const fields = { name: 'Alice', email: 'a@example.test' }
        for (const [k, v] of Object.entries(fields))
          assert.equal(await sessions.fillField(id, '[name=' + k + ']', v), v)
        assert.equal(submits, 0)
        if (id === 'B04') {
          const pending = await sessions.requestSubmission(id, 'form', fields)
          await sessions.resolveSubmission(pending, true)
          assert.equal((await sessions.readPage(id)).text, 'receipt-1')
          assert.equal(submits, 1)
        }
      })
  } finally {
    await sessions.close()
    await browser.close()
    server.close()
  }
  await check('X01', 'domain', () => {
    execFileSync(process.execPath, ['--test', 'host/dist/test/cross-domain.test.js'], { timeout: 30000 })
  })
  for (const id of ['D01', 'D02', 'D03', 'D04', 'D05']) await check(id, 'domain', (dir) => scene(id, dir))
}
