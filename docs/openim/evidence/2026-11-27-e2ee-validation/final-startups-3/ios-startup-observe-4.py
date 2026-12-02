from pathlib import Path
import hashlib,json,subprocess,tempfile,time
base=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127')
out=Path(tempfile.mkdtemp(prefix='ios-startup-observe-',dir=base));print('Evidence:',out,flush=True)
device='33264F44-5225-4824-A34A-BE4E6C3D479C';bundle='com.anonymous.example'
def run(args,**kw):return subprocess.run(['xcrun','simctl',*args],check=True,**kw)
states=json.loads(subprocess.check_output(['xcrun','simctl','list','devices','-j']))
selected=[d for ds in states['devices'].values() for d in ds if d['udid']==device]
assert len(selected)==1 and selected[0]['state']=='Shutdown' and selected[0]['name'].startswith('XIM owned final Release QA')
report={'device':device,'samePreviouslyBlankDevice':True,'requiresVisualReview':True,'frames':[],'ownedSimulatorStopped':False}
try:
 run(['boot',device]);run(['bootstatus',device,'-b'],timeout=180)
 run(['launch',device,bundle],capture_output=True);start=time.monotonic()
 for sec in [15,45,90]:
  time.sleep(max(0,sec-(time.monotonic()-start)))
  file=out/f'page-{sec}.png';run(['io',device,'screenshot',str(file)],capture_output=True)
  report['frames'].append({'elapsedSeconds':round(time.monotonic()-start,1),'file':file.name})
 report['appProcessAlive']=any(bundle in line and line.split()[0]!='-' for line in run(['spawn',device,'launchctl','list'],capture_output=True,text=True).stdout.splitlines())
 logs=run(['spawn',device,'log','show','--last','3m','--style','compact','--predicate','process == "XIM"'],capture_output=True,text=True).stdout
 (out/'app-log.private.txt').write_text(logs)
 report['fatalAppLog']=any(s in logs for s in ['ApiChecksumMismatch','Unable to load script','Failed to install Rust','Unhandled JS Exception'])
finally:
 try:
  run(['shutdown',device],capture_output=True,timeout=40)
  states=json.loads(subprocess.check_output(['xcrun','simctl','list','devices','-j']))
  report['ownedSimulatorStopped']=any(d['udid']==device and d['state']=='Shutdown' for ds in states['devices'].values() for d in ds)
 finally:(out/'report.json').write_text(json.dumps(report,indent=2)+'\n')
assert report['ownedSimulatorStopped']
