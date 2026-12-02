from pathlib import Path
import json,subprocess,tempfile,time,hashlib,plistlib
base=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127');out=Path(tempfile.mkdtemp(prefix='ios-startup-sampling-',dir=base));print('Evidence:',out,flush=True)
ocr=base/'ios-cold-login-5s7b84ni/login-ocr';assert ocr.is_file()
def run(args,**kw):return subprocess.run(['xcrun','simctl',*args],check=True,**kw)
state=json.loads(subprocess.check_output(['xcrun','simctl','list','devices','-j']))
reference='5AF8AC83-10BE-42B2-BD3D-A645905BDEDA'
rows=[(r,d) for r,ds in state['devices'].items() for d in ds if d['udid']==reference]
assert len(rows)==1 and rows[0][1]['state']=='Shutdown' and rows[0][1]['name'].startswith('XIM owned cold login')
runtime,model=rows[0]
device=subprocess.check_output(['xcrun','simctl','create','XIM owned timed login '+out.name,model['deviceTypeIdentifier'],runtime],text=True).strip()
app=base/'ios-release-business-entry-5/XIM.app';info=plistlib.loads((app/'Info.plist').read_bytes());bundle=info['CFBundleIdentifier']
report={'device':device,'freshSimulator':True,'physicalDevice':False,'bundleSha256':hashlib.sha256((app/'main.jsbundle').read_bytes()).hexdigest(),'captures':[],'ownedSimulatorStopped':False,'timingMethod':'Monotonic launch-call and screenshot start/end recorded; OCR only after capture sequence and simulator shutdown'}
try:
 run(['boot',device]);run(['bootstatus',device,'-b'],timeout=180);run(['install',device,str(app)],timeout=90)
 start=time.monotonic();run(['launch',device,bundle],capture_output=True,timeout=30);report['launchCommandSeconds']=round(time.monotonic()-start,3)
 for target in [2,5,10,15,30]:
  time.sleep(max(0,target-(time.monotonic()-start)));before=time.monotonic()-start
  file=out/f'page-{target}.png';run(['io',device,'screenshot',str(file)],capture_output=True,timeout=20)
  report['captures'].append({'targetSeconds':target,'captureStartedSeconds':round(before,3),'captureFinishedSeconds':round(time.monotonic()-start,3),'file':file.name})
finally:
 try:
  run(['shutdown',device],capture_output=True,timeout=40)
  states=json.loads(subprocess.check_output(['xcrun','simctl','list','devices','-j']))
  report['ownedSimulatorStopped']=any(d['udid']==device and d['state']=='Shutdown' for ds in states['devices'].values() for d in ds)
 finally:(out/'report.json').write_text(json.dumps(report,indent=2)+'\n')
for frame in report['captures']:
 before=time.monotonic();text=' '.join(json.loads(subprocess.check_output([str(ocr),str(out/frame['file'])],text=True,timeout=90)))
 frame['ocrSeconds']=round(time.monotonic()-before,3)
 frame['loginVisible']=all(any(label in text for label in labels) for labels in [('欢迎回来','Welcome back'),('邮箱','Email'),('密码','Password'),('登录','Sign in')])
 (out/'report.json').write_text(json.dumps(report,indent=2)+'\n')
report['firstObservedReadyCapture']=next((f['captureFinishedSeconds'] for f in report['captures'] if f['loginVisible']),None)
report['passed']=report['firstObservedReadyCapture'] is not None and report['ownedSimulatorStopped']
(out/'report.json').write_text(json.dumps(report,indent=2)+'\n');assert report['passed']
print(json.dumps(report),flush=True)
