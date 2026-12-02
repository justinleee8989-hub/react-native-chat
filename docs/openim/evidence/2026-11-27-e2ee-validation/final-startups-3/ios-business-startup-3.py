from pathlib import Path
import hashlib,json,plistlib,subprocess,tempfile,time
base=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127')
output=Path(tempfile.mkdtemp(prefix='ios-business-startup-',dir=base));print('QA output:',output,flush=True)
device='436A66FA-1C11-45BF-88A7-DE7A7314BB13'
command=['xcrun','simctl'];run=lambda args,**kw:subprocess.run([*command,*args],check=True,**kw)
state=json.loads(subprocess.check_output([*command,'list','devices','-j']))
devices=[d for ds in state['devices'].values() for d in ds if d['udid']==device]
assert len(devices)==1 and devices[0]['state']=='Shutdown' and devices[0]['name']=='XIM owned protected-media QA'
runtime=next(key for key,values in state['devices'].items() if any(d['udid']==device for d in values))
device=subprocess.check_output([*command,'create','XIM owned final Release QA '+output.name,devices[0]['deviceTypeIdentifier'],runtime],text=True).strip()
app=base/'ios-release-business-entry-3/XIM.app';info=plistlib.loads((app/'Info.plist').read_bytes());bundle=info['CFBundleIdentifier']
report={'physicalDevice':False,'device':device,'bundle':bundle,'purpose':'final Release Simulator login startup only','bundleSha256':hashlib.sha256((app/'main.jsbundle').read_bytes()).hexdigest()}
try:
 run(['boot',device]);run(['bootstatus',device,'-b'],timeout=180)
 run(['install',device,str(app)])
 launched=run(['launch',device,bundle],capture_output=True,text=True);(output/'launch.log').write_text(launched.stdout+launched.stderr)
 time.sleep(15)
 run(['io',device,'screenshot',str(output/'page.png')])
 processes=run(['spawn',device,'launchctl','list'],capture_output=True,text=True).stdout
 report['appProcessAlive']=any(bundle in line and line.split()[0]!='-' for line in processes.splitlines())
 logs=run(['spawn',device,'log','show','--last','1m','--style','compact','--predicate','process == "XIM"'],capture_output=True,text=True).stdout;(output/'app-log.txt').write_text(logs)
 report['fatalAppLog']=any(s in logs for s in ['ApiChecksumMismatch','Unable to load script','Failed to install Rust','Unhandled JS Exception'])
 report['processPassed']=report['appProcessAlive'] and not report['fatalAppLog']
 assert report['processPassed'],report
finally:
 (output/'report.json').write_text(json.dumps(report,indent=2)+'\n')
 subprocess.run([*command,'shutdown',device],capture_output=True,timeout=30)
 state=json.loads(subprocess.check_output([*command,'list','devices','-j']))
 assert any(d['udid']==device and d['state']=='Shutdown' for ds in state['devices'].values() for d in ds)
 print('Owned simulator shut down. Evidence:',output,flush=True)
