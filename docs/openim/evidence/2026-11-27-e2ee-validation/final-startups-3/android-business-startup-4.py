from pathlib import Path
import hashlib,json,os,socket,subprocess,tempfile,time
base=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127')
owned=Path(tempfile.mkdtemp(prefix='android-final-release-avd-',dir=base))
name='xim_e2ee_qa_'+owned.name.rsplit('-',1)[-1]
(owned/'avds').mkdir();avd=owned/'device.avd';avd.mkdir()
config=(base/'android-simulator-8gn3f3bh/device.avd/config.ini').read_text().splitlines()
config=[('avd.id='+name if line.startswith('avd.id=') else 'avd.name='+name if line.startswith('avd.name=') else line) for line in config]
(avd/'config.ini').write_text('\n'.join(config)+'\n')
(owned/'avds'/(name+'.ini')).write_text('avd.ini.encoding=UTF-8\npath='+str(avd)+'\ntarget=android-36\n')
output=Path(tempfile.mkdtemp(prefix='android-business-startup-',dir=base));print('QA output:',output,flush=True)
sdk=Path('/Volumes/E/forge/tools/android-sdk');adb=str(sdk/'platform-tools/adb');serial='emulator-5564'
for port in [5564,5565]:
 with socket.socket() as probe:
  probe.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1);probe.bind(('127.0.0.1',port))
configs=list((owned/'avds').glob('*.ini'));assert len(configs)==1
name=configs[0].stem;assert name.startswith('xim_e2ee_qa_')
env=dict(os.environ,ANDROID_AVD_HOME=str(owned/'avds'))
run=lambda args,**kwargs:subprocess.run([adb,'-s',serial,*args],check=True,**kwargs)
report={'physicalDevice':False,'ownedAVD':str(owned),'purpose':'APK startup only; core results retained separately'}
with (output/'emulator.log').open('w') as stream:
 emulator=subprocess.Popen([str(sdk/'emulator/emulator'),'-avd',name,'-port','5564','-no-window','-no-audio','-no-snapshot','-memory','2048','-cores','2','-gpu','swiftshader'],env=env,stdout=stream,stderr=subprocess.STDOUT)
 try:
  deadline=time.monotonic()+180
  while time.monotonic()<deadline:
   if emulator.poll() is not None:raise RuntimeError('Owned emulator exited during boot')
   ready=subprocess.run([adb,'-s',serial,'shell','getprop','sys.boot_completed'],capture_output=True,text=True)
   if ready.returncode==0 and ready.stdout.strip()=='1':break
   time.sleep(2)
  else:raise TimeoutError('Boot timed out')
  run(['shell','wm','dismiss-keyguard'])
  apk=base/'android-release-business-entry-3/XIM-E2EE-QA-arm64-release.apk'
  report['apkSha256']=hashlib.sha256(apk.read_bytes()).hexdigest()
  run(['install','--no-incremental','-r',str(apk)],timeout=120)
  run(['shell','am','force-stop','com.anonymous.example']);run(['logcat','-c'])
  run(['shell','am','start','-W','-n','com.anonymous.example/.MainActivity'])
  time.sleep(15)
  with (output/'page-15s.png').open('wb') as shot:run(['exec-out','screencap','-p'],stdout=shot)
  logs=run(['logcat','-d'],capture_output=True,text=True).stdout;(output/'app-logcat.txt').write_text(logs)
  report['appProcessAlive']=bool(run(['shell','pidof','com.anonymous.example'],capture_output=True,text=True).stdout.strip())
  report['fatalAppLog']=any(s in logs for s in ['FATAL EXCEPTION','Fatal signal','ApiChecksumMismatch','Unable to load script','Failed to install Rust'])
  snapshot=base/'android-hierarchy-apk-2/XIM-owned-hierarchy-QA.apk'
  report['hierarchyApkSha256']=hashlib.sha256(snapshot.read_bytes()).hexdigest()
  run(['install','--no-incremental','-r',str(snapshot)],timeout=60)
  filename='startup-'+output.name+'.xml'
  captured=run(['shell','am','instrument','-w','-e','package','com.anonymous.example','-e','output',filename,'ac.xim.qa.snapshot/ac.xim.qa.snapshot.Snapshot'],capture_output=True,text=True,timeout=40)
  (output/'ui-snapshot.log').write_text(captured.stdout+captured.stderr)
  assert 'captured=true' in captured.stdout,'Owned hierarchy instrumentation did not capture the active XIM window'
  pulled=run(['exec-out','run-as','ac.xim.qa.snapshot','cat','files/'+filename],capture_output=True)
  (output/'ui.xml').write_bytes(pulled.stdout)
  report['uiHierarchyCaptured']=bool(pulled.stdout)
  report['hierarchyMethod']='Actual UiAutomation hierarchy without waitForIdle; product animations unchanged'
  with (output/'page-final.png').open('wb') as shot:run(['exec-out','screencap','-p'],stdout=shot)
  print(json.dumps(report),flush=True)
  import xml.etree.ElementTree as ET
  assert report['uiHierarchyCaptured'],'UI hierarchy missing'
  nodes=list(ET.parse(output/'ui.xml').iter('node'))
  texts=[n.get('text','') for n in nodes if n.get('package')=='com.anonymous.example' and n.get('visible-to-user')=='true']
  report['loginScreen']=any(v in texts for v in ['欢迎回来','Welcome back']) and any(v in texts for v in ['登录','Log in','Sign in'])
  report['passed']=report['appProcessAlive'] and not report['fatalAppLog'] and report['loginScreen']
  assert report['passed'],report
 finally:
  (output/'report.json').write_text(json.dumps(report,indent=2)+'\n')
  if emulator.poll() is None:
   subprocess.run([adb,'-s',serial,'emu','kill'],capture_output=True,timeout=10)
   try:emulator.wait(timeout=30)
   except subprocess.TimeoutExpired:emulator.terminate();emulator.wait(timeout=15)
  print('Owned emulator exited. Evidence:',output,flush=True)
