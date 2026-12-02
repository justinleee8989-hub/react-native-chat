from pathlib import Path
import json,os,re,socket,subprocess,tempfile,time
os.umask(0o077)
base=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127');root=base/'business-stack';case=root/'native-chat-ui-ad9Zwh'
assert json.loads((case/'acceptance.json').read_text())['acceptedUIAndWireChecks']
prior=json.loads((case/'android/report.json').read_text());assert prior['passed'] and prior['ownedSimulatorStopped']
owned=Path(prior['ownedAVD']);assert owned.parent==base and owned.name.startswith('android-main-ui-avd-')
definitions=list((owned/'avds').glob('xim_e2ee_qa_*.ini'));assert len(definitions)==1
cfg={k.strip():v.strip() for row in definitions[0].read_text().splitlines() if '=' in row for k,v in [row.split('=',1)]};assert Path(cfg['path']).resolve()==(owned/'device.avd').resolve()
name=definitions[0].stem;output=Path(tempfile.mkdtemp(prefix='android-marker-scan-',dir=root));print('Evidence:',output,flush=True)
markers=json.loads((case/'synthetic-messages.private.json').read_text())['messages'];assert len(markers)==4 and all(re.fullmatch(r'XIMQA[a-f0-9]{16}M[0-3]',s) for s in markers)
sdk=Path('/Volumes/E/forge/tools/android-sdk');adb=str(sdk/'platform-tools/adb');serial='emulator-5564';bundle='com.anonymous.example'
for port in [5564,5565]:
 with socket.socket() as probe:probe.bind(('127.0.0.1',port))
def run(args,timeout=40,check=True):return subprocess.run([adb,'-s',serial,*args],capture_output=True,timeout=timeout,check=check)
def shell(*args,**kw):return run(['shell',*args],**kw)
report={'passed':False,'physicalDevice':False,'rawFilesCopied':False,'scope':'Device-side fixed-string search of owned XIM files, databases and shared preferences; only matching filenames returned','limit':'UTF8 literal synthetic markers only; no coverage of compression, image pixels, deleted blocks, swap, keychain or all secrets','ownedSimulatorStopped':False}
emulator=None
try:
 with (output/'emulator.private.log').open('x') as stream:
  emulator=subprocess.Popen([str(sdk/'emulator/emulator'),'-avd',name,'-port','5564','-no-window','-no-audio','-no-snapshot','-memory','2048','-cores','2','-gpu','swiftshader'],env=dict(os.environ,ANDROID_AVD_HOME=str(owned/'avds')),stdout=stream,stderr=subprocess.STDOUT)
  end=time.monotonic()+240
  while time.monotonic()<end:
   assert emulator.poll() is None
   ready=shell('getprop','sys.boot_completed',check=False)
   if ready.returncode==0 and ready.stdout.strip()==b'1':break
   time.sleep(2)
  else:raise TimeoutError('Owned guest boot timed out')
  run(['root']);run(['wait-for-device']);assert shell('id','-u').stdout.strip()==b'0'
  shell('am','force-stop',bundle)
  paths=[f'/data/user/0/{bundle}/'+part for part in ['files','databases','shared_prefs']]
  files=shell('find',*paths,'-type','f').stdout.decode().splitlines();report['filesInSelectedDirectories']=len(files)
  options=[v for marker in markers for v in ['-e',marker]]
  scan=shell('grep','-r','-a','-l','-F',*options,*paths,timeout=120,check=False)
  assert scan.returncode in [0,1] and not scan.stderr,'Owned marker scan failed; do not infer absence'
  names=scan.stdout.decode().splitlines();assert all(n.startswith(f'/data/user/0/{bundle}/') for n in names)
  report['matchingFiles']=[n.removeprefix(f'/data/user/0/{bundle}/') for n in names]
  inventory=shell('ls','-1',f'/data/user/0/{bundle}/files/xim-e2ee').stdout.decode().splitlines();report['databaseCount']=sum(bool(re.fullmatch(r'[a-f0-9]{64}\.db',n)) for n in inventory)
  assert report['databaseCount']==4
  report['passed']=not names
finally:
 if emulator and emulator.poll() is None:
  run(['emu','kill'],timeout=10,check=False)
  try:emulator.wait(timeout=40)
  except subprocess.TimeoutExpired:emulator.terminate();emulator.wait(timeout=20)
 report['ownedSimulatorStopped']=emulator is None or emulator.poll() is not None
 (output/'report.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report),flush=True)
assert report['passed'] and report['ownedSimulatorStopped']
