import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { Workspaces } from './workspaces'
import path from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { hostEntry } from './host-paths'
import { launchHost, waitForHost, stopHost } from './host-process'
import type { ChildProcess } from 'node:child_process'

import type { HostStatus } from '../shared/host-status'
import { requestConversation, createRemoteTask, getRemotePending, getRemoteAction, getRemoteActionPreview, getRemoteArtifact, getRemoteArtifactFile, getRemoteEvents, getRemotePcbDelivery, getRemotePreviewImage, getRemotePreviewProject, getRemoteQuestions, getRemoteTask, listRemoteArtifacts, listRemoteBrowserResults, listRemoteCuaObservations, listRemotePcbDeliveries, listRemotePreviews, listRemoteTestReports, listRemoteTasks, sendRemoteCommand } from './task-client'

let status: HostStatus = { state: 'starting' }
ipcMain.handle('amp:host-status', () => status)

function hostUrl(): string {
  if (status.state !== 'ready') throw new Error('Host is not ready')
  return status.health.url
}
let workspaces: Workspaces
const hostToken = randomBytes(32).toString('hex')
ipcMain.handle('amp:choose-workspace', async (event) => {
  if (status.state !== 'ready') throw new Error('请等待 Host 连接后再选择工作区')
  const result = await dialog.showOpenDialog({ properties: ['openDirectory'] })
  if (result.canceled || !result.filePaths[0]) return null
  const workspace = await workspaces.select(result.filePaths[0])
  status = { ...status, workspace }
  event.sender.send('amp:host-status', status)
  return workspace
})
ipcMain.handle('amp:conversation', async (_event, workspace: unknown, request: unknown) => {
  if (typeof workspace !== 'string' || !workspace) throw new Error('Invalid workspace')
  return requestConversation(hostUrl(), workspaces.id(workspace), hostToken, request)
})
ipcMain.handle('amp:create-task', async (_event, workspace: unknown, goal: unknown, requestId: unknown) => {
  if (typeof workspace !== 'string' || !workspace) throw new Error('Invalid workspace')
  if (typeof goal !== 'string' || !goal.trim() || goal.length > 10000 || typeof requestId !== 'string' || !requestId.trim() || requestId.length > 200) throw new Error('Invalid create request')
  return createRemoteTask(hostUrl(), workspaces.id(workspace), hostToken, goal, requestId)
})
ipcMain.handle('amp:get-task', async (_event, workspace: unknown, taskId: unknown) => {
  if (typeof workspace !== 'string' || !workspace) throw new Error('Invalid workspace')
  if (typeof taskId !== 'string' || !/^[0-9a-f-]{36}$/.test(taskId)) throw new Error('Invalid task ID')
  return getRemoteTask(hostUrl(), workspaces.id(workspace), hostToken, taskId)
})
ipcMain.handle('amp:list-tasks', async (_event, workspace: unknown) => {
  if (typeof workspace !== 'string' || !workspace) throw new Error('Invalid workspace')
  return listRemoteTasks(hostUrl(), workspaces.id(workspace), hostToken)
})
ipcMain.handle('amp:get-events', async (_event, workspace: unknown, taskId: unknown, afterSeq: unknown) => {
  if (typeof workspace !== 'string' || !workspace) throw new Error('Invalid workspace')
  if (typeof taskId !== 'string' || !/^[0-9a-f-]{36}$/.test(taskId) || typeof afterSeq !== 'number' || !Number.isSafeInteger(afterSeq) || afterSeq < 0) throw new Error('Invalid event query')
  return getRemoteEvents(hostUrl(), workspaces.id(workspace), hostToken, taskId, afterSeq)
})
ipcMain.handle('amp:get-questions', async (_event, workspace: string, taskId: string) => getRemoteQuestions(hostUrl(), workspaces.id(workspace), hostToken, taskId))
ipcMain.handle('amp:get-action', async (_event, workspace: string, actionId: string) => getRemoteAction(hostUrl(), workspaces.id(workspace), hostToken, actionId))
ipcMain.handle('amp:get-action-preview', async (_event, workspace: string, actionId: string) => getRemoteActionPreview(hostUrl(), workspaces.id(workspace), hostToken, actionId))
ipcMain.handle('amp:send-command', async (_event, workspace: unknown, command: unknown, fields: unknown) => {
  if (typeof workspace !== 'string' || !workspace || typeof command !== 'string' || !['task.start', 'task.submitPatch', 'task.cancel', 'task.reply', 'action.approve', 'action.reject'].includes(command) || typeof fields !== 'object' || fields === null || Array.isArray(fields) || !Object.values(fields).every(value => typeof value === 'string')) throw new Error('Invalid command')
  return sendRemoteCommand(hostUrl(), workspaces.id(workspace), hostToken, command, fields as Record<string, string>)
})
ipcMain.handle('amp:list-artifacts', async (_event, workspace: string, taskId: string) => listRemoteArtifacts(hostUrl(), workspaces.id(workspace), hostToken, taskId))
ipcMain.handle('amp:list-previews', async (_event, workspace: string, taskId: string) => listRemotePreviews(hostUrl(), workspaces.id(workspace), hostToken, taskId))
ipcMain.handle('amp:get-preview-image', async (_event, workspace: unknown, jobId: unknown) => {
  if (typeof workspace !== 'string' || !workspace || typeof jobId !== 'string' || !/^[0-9a-f-]{36}$/.test(jobId)) throw new Error('Invalid preview image request')
  return getRemotePreviewImage(hostUrl(), workspaces.id(workspace), hostToken, jobId)
})
ipcMain.handle('amp:open-preview-project', async (_event, workspace: unknown, jobId: unknown) => {
  if (typeof workspace !== 'string' || !workspace || typeof jobId !== 'string' || !/^[0-9a-f-]{36}$/.test(jobId)) throw new Error('Invalid preview project request')
  const project = await getRemotePreviewProject(hostUrl(), workspaces.id(workspace), hostToken, jobId)
  const dir = path.join(app.getPath('userData'), 'previews', jobId)
  await mkdir(dir, { recursive: true })
  const target = path.join(dir, `scene-v${project.projectVersion}.blend`)
  await writeFile(target, project.bytes)
  const failure = await shell.openPath(target)
  if (failure) throw new Error(failure)
})
ipcMain.handle('amp:list-test-reports', async (_event, workspace: string, taskId: string) => listRemoteTestReports(hostUrl(), workspaces.id(workspace), hostToken, taskId))
ipcMain.handle('amp:list-browser-results', async (_event, workspace: string, taskId: string) => listRemoteBrowserResults(hostUrl(), workspaces.id(workspace), hostToken, taskId))
ipcMain.handle('amp:list-cua-observations', async (_event, workspace: string, taskId: string) => listRemoteCuaObservations(hostUrl(), workspaces.id(workspace), hostToken, taskId))
ipcMain.handle('amp:list-pcb-deliveries', async (_event, workspace: string, taskId: string) => listRemotePcbDeliveries(hostUrl(), workspaces.id(workspace), hostToken, taskId))
ipcMain.handle('amp:open-pcb-project', async (_event, workspace: unknown, deliveryId: unknown) => {
  if (typeof workspace !== 'string' || !workspace || typeof deliveryId !== 'string' || !/^[0-9a-f-]{36}$/.test(deliveryId)) throw new Error('Invalid PCB delivery request')
  const delivery = await getRemotePcbDelivery(hostUrl(), workspaces.id(workspace), hostToken, deliveryId)
  const dir = path.join(app.getPath('userData'), 'pcb-deliveries', deliveryId)
  await mkdir(dir, { recursive: true })
  for (const file of delivery.files) {
    const target = path.resolve(dir, file.name)
    const part = path.relative(dir, target)
    if (!part || part === '..' || part.startsWith(`..${path.sep}`) || path.isAbsolute(part)) throw new Error('Invalid PCB file path')
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, Buffer.from(file.base64, 'base64'))
  }
  const board = delivery.files.find(file => file.name.endsWith('.kicad_pcb'))
  if (!board) throw new Error('PCB board missing')
  const failure = await shell.openPath(path.join(dir, board.name))
  if (failure) throw new Error(failure)
})
ipcMain.handle('amp:get-artifact', async (_event, workspace: string, artifactId: string) => getRemoteArtifact(hostUrl(), workspaces.id(workspace), hostToken, artifactId))
ipcMain.handle('amp:open-artifact', async (_event, workspace: unknown, artifactId: unknown) => {
  if (typeof workspace !== 'string' || !workspace || typeof artifactId !== 'string' || !/^[0-9a-f-]{36}$/.test(artifactId)) throw new Error('Invalid artifact request')
  const file = await getRemoteArtifactFile(hostUrl(), workspaces.id(workspace), hostToken, artifactId)
  const dir = path.join(app.getPath('userData'), 'artifacts', artifactId)
  await mkdir(dir, { recursive: true })
  const target = path.join(dir, path.basename(file.name))
  await writeFile(target, file.bytes)
  const failure = await shell.openPath(target)
  if (failure) throw new Error(failure)
})

let host: ChildProcess | undefined

async function createWindow(): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true })
  host = launchHost({ executable: process.execPath, entry: hostEntry({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, mainDir: __dirname }), dataDir: app.getPath('userData'), token: hostToken, desktopWorkspaces: true })
  host.on('message',(message:unknown)=>{
    if(!message || typeof message!=='object'||!('type' in message)||message.type!=='conversation.changed'||
      !('id' in message)||typeof message.id!=='string'||!/^[a-f0-9-]{36}$/.test(message.id)) return
    for(const win of BrowserWindow.getAllWindows()) {
      if(!win.isDestroyed()) win.webContents.send('amp:conversation-changed',message.id)
    }
  })
  workspaces = new Workspaces(host,app.getPath('userData'))
  delete process.env.DEEPSEEK_API_KEY
  host.on('error', (error: Error) => { console.error('Host 启动失败', error) })
  host.stdout?.on('data', (chunk: Buffer) => { console.log(chunk.toString()) })
  host.stderr?.on('data', (chunk: Buffer) => { console.error(chunk.toString()) })
  const window = new BrowserWindow({
    width: 1100,
    height: 720,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  const publish = (value: HostStatus): void => {
    if (!app.isPackaged) console.log('Amp Host:', value.state)
    status = value
    if (!window.isDestroyed()) window.webContents.send('amp:host-status', value)
  }
  host.once('exit', () => {
    if (!quitting && status.state === 'ready') publish({ state: 'failed', message: 'Host 已退出，请重启应用' })
  })
  waitForHost(host).then(async health => {
    const workspace = await workspaces.restore()
    if (host?.exitCode !== null || host.signalCode !== null) throw new Error('Host 已退出')
    publish({ state: 'ready', health, ...(workspace ? {workspace} : {}) })
  }).catch((error: unknown) => {
    publish({ state: 'failed', message: String(error) })
    host?.kill()
  })

  if (app.isPackaged) {
    await window.loadFile(path.join(__dirname, '..', '..', 'dist', 'index.html'))
  } else {
    const port = Number(process.env.AMP_DEV_PORT ?? 5173)
    await window.loadURL(`http://127.0.0.1:${port}`)
    console.log('Amp window loaded')
  }
}

app.whenReady().then(createWindow).catch((error: unknown) => {
  console.error('Amp 窗口启动失败', error)
  process.exitCode = 1
  app.quit()
})
app.on('window-all-closed', () => app.quit())

let quitting = false
let canQuit = false
app.on('before-quit', (event) => {
  if (!host || canQuit) return
  event.preventDefault()
  if (quitting) return
  quitting = true
  stopHost(host).then(() => { canQuit = true; app.quit() }).catch((error: unknown) => {
    console.error('Host 退出失败', error)
    app.exit(1)
  })
})

ipcMain.handle('amp:get-pending', (_event, workspace: unknown, taskId: unknown) => {
  if (typeof workspace !== 'string' || !workspace || typeof taskId !== 'string' || !/^[0-9a-f-]{36}$/.test(taskId)) throw new Error('Invalid pending query')
  return getRemotePending(hostUrl(), workspaces.id(workspace), hostToken, taskId)
})
