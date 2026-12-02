const electron = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const root = '/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127/desktop-release-business-final-3'
const { startDesktopShell } = require(path.join(root, 'shell.cjs'))
const output = process.env.XIM_QA_DESKTOP_OUTPUT
if (!output || !path.isAbsolute(output)) throw Error('Explicit QA output required')
electron.app.setName('XIM E2EE QA')
electron.app.setPath('userData',path.join(output,'profile'))
const errors=[]
const timeout=setTimeout(()=>{console.error('App smoke deadline exceeded');electron.app.exit(1)},60000)
electron.app.once('browser-window-created', (_event, win)=>{
 win.webContents.on('console-message', (_event, level, message)=>{if(level===3) errors.push(message)})
 win.webContents.on('render-process-gone', (_event,details)=>{errors.push('Renderer exited: '+details.reason)})
 win.webContents.once('did-finish-load', async()=>{
  try {
   const deadline=Date.now()+30000
   let page
   do {
    page=await win.webContents.executeJavaScript(`({text:document.body.innerText,inputs:document.querySelectorAll('input').length,isolated:crossOriginIsolated,url:location.href})`)
    if(page.inputs>=2) break
    await new Promise(resolve=>setTimeout(resolve,500))
   } while(Date.now()<deadline)
   fs.writeFileSync(path.join(output,'page.png'),(await win.webContents.capturePage()).toPNG())
   const report={versions:process.versions,...page,errors}
   fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
   console.log(JSON.stringify(report));clearTimeout(timeout)
   electron.app.exit(page.inputs>=2 && page.isolated && errors.length===0 ? 0 : 1)
  } catch(error){console.error(error.message);clearTimeout(timeout);electron.app.exit(1)}
 })
})
class QaWindow extends electron.BrowserWindow{constructor(options){super({...options,show:false})}}
startDesktopShell({...electron,BrowserWindow:QaWindow,dialog:{showErrorBox:(_title,message)=>{console.error(message);electron.app.exit(1)}}},{directory:root})
