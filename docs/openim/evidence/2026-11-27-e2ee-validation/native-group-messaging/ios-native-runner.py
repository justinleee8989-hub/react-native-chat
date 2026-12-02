from pathlib import Path
import json,os,plistlib,signal,subprocess,sys,time
os.umask(0o077)
base=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127')
output=Path(os.environ['XIM_QA_NATIVE_OUTPUT']);output.mkdir()
bundle='com.anonymous.example'
all_devices=json.loads(subprocess.check_output(['xcrun','simctl','list','devices','-j']))['devices']
reference=[(runtime,d) for runtime,devices in all_devices.items() for d in devices if d['udid']=='436A66FA-1C11-45BF-88A7-DE7A7314BB13']
assert len(reference)==1
runtime,template=reference[0]
assert template['state']=='Shutdown'
owned_name='XIM owned cold login ios-cold-login-5s7b84ni'
device='047CB535-69FE-45FD-8A97-516DA94960B9'
previous=json.loads((base/'business-stack/ios-archive-result-Ewh9aO/ios/report.json').read_text())
assert previous['ownedSimulatorStopped']
# Reuse only this owned unauthenticated guest, and keep the no-database assertion below.
(output/'owned-device.json').write_text(json.dumps({'device':device,'name':owned_name,'runtime':runtime}))
run=lambda args,**kwargs:subprocess.run(['xcrun','simctl',*args],check=True,**kwargs)
def state():
 values=json.loads(subprocess.check_output(['xcrun','simctl','list','devices','-j']))
 devices=[d for ds in values['devices'].values() for d in ds if d['udid']==device]
 assert len(devices)==1 and devices[0]['name']==owned_name
 return devices[0]['state']
assert state()=='Shutdown'
source=list((base/'ios-group-ui-1/derived-data/Build/Products').glob('*.xctestrun'));assert len(source)==1
config=plistlib.loads(source[0].read_bytes())
def adjust(value):
 if isinstance(value,dict):
  result={key:adjust(v) for key,v in value.items()}
  if 'TestBundlePath' in result:
   result.setdefault('EnvironmentVariables',{}).update({key:os.environ[key] for key in ['XIM_QA_CONTROL_URL','XIM_QA_CONTROL_TOKEN']})
  return result
 if isinstance(value,list):return [adjust(v) for v in value]
 if isinstance(value,str):return value.replace('__TESTROOT__',str(source[0].parent))
 return value
spec=output/'MainLifecycle.xctestrun';spec.write_bytes(plistlib.dumps(adjust(config)))
report={'passed':False,'device':device,'physicalDevice':False};child=None;log_child=None;log_file=None
signal.signal(signal.SIGTERM,lambda *args:sys.exit(143))
try:
 run(['boot',device]);run(['bootstatus',device,'-b'],timeout=180)
 log_file=(output/'app-runtime.private.log').open('x')
 log_child=subprocess.Popen(['xcrun','simctl','spawn',device,'log','stream','--level','debug','--style','compact','--predicate','process == "XIM"'],stdout=log_file,stderr=subprocess.STDOUT)
 run(['install',device,str(base/'ios-reset-resume-20261128/XIM.app')])
 container=run(['get_app_container',device,bundle,'data'],capture_output=True,text=True).stdout.strip()
 initial_files={f.name for f in (Path(container)/'Documents/xim-e2ee').glob('*.db')}
 assert len(initial_files)==4, 'Expected active and retained databases from completed SMTP reset'
 (output/'container.private.json').write_text(json.dumps({'path':container}))
 command=['xcodebuild','test-without-building','-xctestrun',str(spec),'-destination','id='+device,'-resultBundlePath',str(output/'MainLifecycle.xcresult'),'-jobs','1','-parallel-testing-enabled','NO','-maximum-test-execution-time-allowance','900']
 with (output/'xctest.private.log').open('x') as stream:
  child=subprocess.Popen(command,stdout=stream,stderr=subprocess.STDOUT)
  report['testExitCode']=child.wait(timeout=900)
 report['passed']=report['testExitCode']==0
 final_files={f.name for f in (Path(container)/'Documents/xim-e2ee').glob('*.db')}
 report['originalDatabasesRetained']=initial_files==final_files
 assert report['originalDatabasesRetained']
 for name in final_files:
  with (Path(container)/'Documents/xim-e2ee'/name).open('rb') as f:assert f.read(16)!=b'SQLite format 3\x00'
 run(['io',device,'screenshot',str(output/'last-screen.private.png')],capture_output=True)
finally:
 if child and child.poll() is None:
  child.terminate()
  try:child.wait(timeout=20)
  except subprocess.TimeoutExpired:child.kill();child.wait()
 if log_child:
  log_child.terminate()
  try:log_child.wait(timeout=10)
  except subprocess.TimeoutExpired:log_child.kill();log_child.wait()
 if log_file:log_file.close()
 subprocess.run(['xcrun','simctl','shutdown',device],capture_output=True,timeout=30)
 report['ownedSimulatorStopped']=state()=='Shutdown'
 (output/'report.json').write_text(json.dumps(report,indent=2)+'\n')
 assert report['ownedSimulatorStopped']
sys.exit(0 if report['passed'] else 1)
