import fs from 'node:fs/promises'
import path from 'node:path'
import { createServer } from 'node:http'
import { openUI } from './xim-e2ee-audio-browser-capture-headed.mjs'
const output=await fs.mkdtemp('/private/tmp/xim-e2ee-audio-capture-')
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Synthetic audio QA</title>')})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const page=await openUI({profile:path.join(output,'profile')})
const report={productLoaded:false,realMicrophoneUsed:false,audioServiceSandboxDisabledForSyntheticFile:true}
try {
 await page.navigate('http://127.0.0.1:'+server.address().port)
 report.capture=await page.evaluate(`(async()=>{
 const stream=await navigator.mediaDevices.getUserMedia({audio:true});const c=new AudioContext();await c.resume();const source=c.createMediaStreamSource(stream);const analyser=c.createAnalyser();source.connect(analyser);let peak=0;const data=new Float32Array(analyser.fftSize);
 for(let i=0;i<60;i++){analyser.getFloatTimeDomainData(data);for(const v of data)peak=Math.max(peak,Math.abs(v));await new Promise(r=>setTimeout(r,50))}
 const result={peak,time:c.currentTime};stream.getTracks().forEach(t=>t.stop());await c.close();return result
 })()`)
 report.success=report.capture.peak>0.001&&report.capture.time>1
}finally{await page.stop();await new Promise(r=>server.close(r));report.ownedBrowserStopped=true;await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n')}
console.log(JSON.stringify({output,...report}));if(!report.success)process.exitCode=1
