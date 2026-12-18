import type { ElectronApplication, Page } from 'playwright-core'

// Replace only the OS picker. Run the real renderer, main process and Host registration.
export async function selectWorkspace(app: ElectronApplication, page: Page, directory: string, button = '打开项目目录') {
  await app.evaluate(({dialog},folder) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled:false, filePaths:[folder] })
  },directory)
  await page.getByRole('button',{name:button}).click()
  // The path stays in the DOM when the responsive sidebar is collapsed.
  await page.getByText('工作区：'+directory,{exact:true}).waitFor({state:'attached'})
  await page.getByRole('button',{name:'打开对话',exact:true}).waitFor()
}
