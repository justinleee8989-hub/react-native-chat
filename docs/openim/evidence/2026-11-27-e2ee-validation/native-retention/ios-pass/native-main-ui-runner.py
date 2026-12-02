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
prior=base/'business-stack/native-ui-result-ulcnMb/ios'
owned=json.loads((prior/'owned-device.json').read_text())
prior_result=json.loads((prior/'report.json').read_text())
assert prior_result['ownedSimulatorStopped'] and not prior_result['passed']
owned_name=owned['name'];device=owned['device']
assert device=='6858735F-3496-4D61-86EE-1357DBAC01FE' and owned_name=='XIM owned main UI ulcnMb'
# Reuse only this owned initialized simulator; retain all prior application data.
(output/'owned-device.json').write_text(json.dumps({'device':device,'name':owned_name,'runtime':runtime}))
run=lambda args,**kwargs:subprocess.run(['xcrun','simctl',*args],check=True,**kwargs)
def state():
 values=json.loads(subprocess.check_output(['xcrun','simctl','list','devices','-j']))
 devices=[d for ds in values['devices'].values() for d in ds if d['udid']==device]
 assert len(devices)==1 and devices[0]['name']==owned_name
 return devices[0]['state']
assert state()=='Shutdown'
source=list((base/'native-main-ui-ios/derived-data/Build/Products').glob('*.xctestrun'));assert len(source)==1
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
report={'passed':False,'device':device,'physicalDevice':False};child=None
signal.signal(signal.SIGTERM,lambda *args:sys.exit(143))
try:
 run(['boot',device]);run(['bootstatus',device,'-b'],timeout=180)
 run(['install',device,str(base/'ios-protected-main-ui-retained-2/XIM.app')])
 container=run(['get_app_container',device,bundle,'data'],capture_output=True,text=True).stdout.strip()
 (output/'container.private.json').write_text(json.dumps({'path':container}))
 command=['xcodebuild','test-without-building','-xctestrun',str(spec),'-destination','id='+device,'-resultBundlePath',str(output/'MainLifecycle.xcresult'),'-jobs','1','-parallel-testing-enabled','NO','-maximum-test-execution-time-allowance','420']
 with (output/'xctest.private.log').open('x') as stream:
  child=subprocess.Popen(command,stdout=stream,stderr=subprocess.STDOUT)
  report['testExitCode']=child.wait(timeout=600)
 report['passed']=report['testExitCode']==0
 run(['io',device,'screenshot',str(output/'last-screen.private.png')],capture_output=True)
finally:
 if child and child.poll() is None:
  child.terminate()
  try:child.wait(timeout=20)
  except subprocess.TimeoutExpired:child.kill();child.wait()
 subprocess.run(['xcrun','simctl','shutdown',device],capture_output=True,timeout=30)
 report['ownedSimulatorStopped']=state()=='Shutdown'
 (output/'report.json').write_text(json.dumps(report,indent=2)+'\n')
 assert report['ownedSimulatorStopped']
sys.exit(0 if report['passed'] else 1)
