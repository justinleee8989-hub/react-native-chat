import fs from 'node:fs/promises'
import path from 'node:path'
import { openUI } from './xim-e2ee-audio-browser-normal-headless.mjs'
const output=await fs.mkdtemp('/private/tmp/xim-e2ee-audio-clock-')
console.log('Evidence:',output)
const page=await openUI({profile:path.join(output,'profile')})
const report={browserMode:'normal-headless',productLoaded:false,liveKitLoaded:false,encryptedMediaLoaded:false}
try {
 const expression=`(async()=>{
  const context=new AudioContext();const oscillator=context.createOscillator();const gain=context.createGain();gain.gain.value=0;
  oscillator.connect(gain);gain.connect(context.destination);oscillator.start();await context.resume();
  const samples=[];for(let i=0;i<5;i++){samples.push({state:context.state,audioTime:context.currentTime,wallMs:performance.now()});await new Promise(r=>setTimeout(r,500));}
  oscillator.stop();await context.close();return samples;
 })()`
 const value=await page.rpc('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true})
 if(value.exceptionDetails)throw Error('Standalone audio clock evaluation failed')
 report.samples=value.result.value
 report.clockAdvanced=report.samples.at(-1).audioTime-report.samples[0].audioTime>1
} finally {await page.stop();report.ownedBrowserStopped=true;await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2)+'\n')}
console.log(JSON.stringify(report))
