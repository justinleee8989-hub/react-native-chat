from pathlib import Path
import hashlib,json,os,re,signal,socket,subprocess,sys,tempfile,time,urllib.request,xml.etree.ElementTree as ET
os.umask(0o077)
base=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127')
prior=json.loads((base/'business-stack/android-ui-result-MWjXdC/android/report.json').read_text());assert prior['passed'] and prior['ownedSimulatorStopped']
owned=Path(prior['ownedAVD']);assert owned.parent==base and owned.name.startswith('android-main-ui-avd-')
output=Path(os.environ['XIM_QA_NATIVE_OUTPUT']);output.mkdir();assert output.is_relative_to(base/'business-stack') and output.parent.name.startswith('android-smtp-reset4-')
sdk=Path('/Volumes/E/forge/tools/android-sdk');adb=str(sdk/'platform-tools/adb');serial='emulator-5564';bundle='com.anonymous.example'
for port in [5564,5565]:
 with socket.socket() as probe:probe.bind(('127.0.0.1',port))
# Reuse only the owned completed archive-test device; never clear app data.
avd=owned/'device.avd';assert avd.is_dir()
definitions=list((owned/'avds').glob('xim_e2ee_qa_*.ini'));assert len(definitions)==1
name=definitions[0].stem
config={k.strip():v.strip() for line in definitions[0].read_text().splitlines() if '=' in line for k,v in [line.split('=',1)]}
assert Path(config['path']).resolve()==avd.resolve(), 'Owned AVD definition must resolve to preserved original data'
env=dict(os.environ,ANDROID_AVD_HOME=str(owned/'avds'))
report={'passed':False,'physicalDevice':False,'ownedAVD':str(owned),'ownedSimulatorStopped':False};counter=0
signal.signal(signal.SIGTERM,lambda *args:sys.exit(143))
def run(args,timeout=40,check=True):return subprocess.run([adb,'-s',serial,*args],capture_output=True,check=check,timeout=timeout)
def shell(*args,**kw):return run(['shell',*map(str,args)],**kw)
def control(event,data={}):
 req=urllib.request.Request(os.environ['XIM_QA_CONTROL_URL']+'/__native/'+event,data=json.dumps(data).encode(),headers={'Content-Type':'application/json','Authorization':'Bearer '+os.environ['XIM_QA_CONTROL_TOKEN']})
 with urllib.request.urlopen(req,timeout=20) as res:return json.load(res)
def snapshot():
 global counter
 counter+=1;filename=f'flow-{output.parent.name}-{counter}.xml'
 for attempt in range(3):
  filename=f'flow-{output.parent.name}-{counter}-{attempt}.xml'
  try:
   result=shell('am','instrument','-w','-e','package',bundle,'-e','output',filename,'ac.xim.qa.snapshot/ac.xim.qa.snapshot.Snapshot',timeout=25)
   break
  except subprocess.TimeoutExpired:
   report['hierarchyTimeoutRetries']=report.get('hierarchyTimeoutRetries',0)+1
   # Stop only the owned read-only instrumentation, never the product or its data.
   shell('am','force-stop','ac.xim.qa.snapshot')
   if attempt==2:raise
   time.sleep(1)
 assert b'captured=true' in result.stdout,'Owned accessibility hierarchy unavailable'
 data=run(['exec-out','run-as','ac.xim.qa.snapshot','cat','files/'+filename]).stdout
 (output/f'ui-{counter}.private.xml').write_bytes(data)
 return [n for n in ET.fromstring(data).iter('node') if n.get('package')==bundle and n.get('visible-to-user')=='true']
def find(labels,timeout=90,prefix=False,text_only=False):
 deadline=time.monotonic()+timeout
 while time.monotonic()<deadline:
  for n in snapshot():
   values=[n.get('text','')] if text_only else [n.get('text',''),n.get('content-desc','')]
   if any((v.startswith(label) if prefix else v==label) for v in values for label in labels):return n
  time.sleep(1)
 raise AssertionError('Expected product control is absent: '+str(labels))
def tap(node):
 bounds=list(map(int,re.findall(r'\d+',node.get('bounds',''))));assert len(bounds)==4
 shell('input','tap',(bounds[0]+bounds[2])//2,(bounds[1]+bounds[3])//2)
def button(labels,**kw):tap(find(labels,**kw))
def inputs():return [n for n in snapshot() if n.get('class')=='android.widget.EditText']
def copy_headers(stage):
 root=f'/data/user/0/{bundle}/files/xim-e2ee'
 files=shell('ls','-1',root).stdout.decode().splitlines()
 selected=[n for n in files if re.fullmatch(r'[a-f0-9]{64}\.db',n)]
 container=output/('database-'+stage);folder=container/'Documents/xim-e2ee';folder.mkdir(parents=True)
 for name in selected:
  header=run(['exec-out','head','-c','16',root+'/'+name]).stdout
  assert len(header)==16,'Encrypted header sample has unexpected length: '+str(len(header))
  assert header!=b'SQLite format 3\x00','Database has a plaintext SQLite header'
  (folder/name).write_bytes(header)
 (output/'container.private.json').write_text(json.dumps({'path':str(container),'kind':'Observed on-device filenames and sampled 16-byte headers; not recoverable database copies'}))
 report[stage+'DatabaseFiles']=len(selected)
def fill_field(labels,value,secret=False):
 deadline=time.monotonic()+10
 while time.monotonic()<deadline:
  candidates=[n for n in inputs() if n.get('content-desc') in labels]
  if len(candidates)==1:break
  time.sleep(.2)
 assert len(candidates)==1,'Synthetic input label is ambiguous'
 tap(candidates[0])
 shell('input','keyevent','123');shell('input','keyevent',*(['67']*100))
 for char in value:
  shell('input','text',char)
 deadline=time.monotonic()+10
 while time.monotonic()<deadline:
  candidates=[n for n in inputs() if n.get('content-desc') in labels]
  if len(candidates)==1:
   actual=candidates[0].get('text','')
   if (len(actual)==len(value) if secret else actual==value):return
  time.sleep(.2)
 raise AssertionError('Synthetic input was not entered completely: '+labels[0])
def go_security():
 for attempt in range(15):
  nodes=snapshot()
  if any(n.get('text') in ['Account security','账号安全'] for n in nodes):break
  warnings=[n for n in nodes if n.get('content-desc','').startswith(('!, Cannot create devtools websocket','!, Failed to load Camera Devices!'))]
  if warnings:
   bounds=list(map(int,re.findall(r'\d+',warnings[-1].get('bounds',''))));shell('input','tap',bounds[2]-58,(bounds[1]+bounds[3])//2)
  else:
   selected=[n for n in nodes if n.get('text') in ['Me','我的']]
   if selected:tap(selected[-1])
  time.sleep(1)
 button(['Account security','账号安全']);button(['End-to-end encryption','端到端加密'])
def scroll_find(labels):
 for attempt in range(20):
  for n in snapshot():
   if any(n.get(k,'') in labels for k in ['text','content-desc']):return n
  shell('input','swipe',540,1900,540,650,350);time.sleep(.3)
 raise AssertionError('Expected archive control is absent')
def database_inventory():
 names=shell('ls','-1',f'/data/user/0/{bundle}/files/xim-e2ee').stdout.decode().splitlines()
 return {n for n in names if re.fullmatch(r'[a-f0-9]{64}\.db',n)}
def wrapped_keys():
 raw=run(['exec-out','cat',f'/data/user/0/{bundle}/shared_prefs/SecureStore.xml']).stdout
 return {n.get('name'):hashlib.sha256((n.text or '').encode()).hexdigest() for n in ET.fromstring(raw) if 'xim.e2ee.db.' in n.get('name','')}
emulator=None
with (output/'emulator.private.log').open('x') as stream:
 try:
  emulator=subprocess.Popen([str(sdk/'emulator/emulator'),'-avd',name,'-port','5564','-no-window','-no-audio','-no-snapshot','-memory','2048','-cores','2','-gpu','swiftshader'],env=env,stdout=stream,stderr=subprocess.STDOUT)
  deadline=time.monotonic()+300
  while time.monotonic()<deadline:
   assert emulator.poll() is None,'Owned emulator exited during boot'
   ready=shell('getprop','sys.boot_completed',check=False)
   if ready.returncode==0 and ready.stdout.strip()==b'1':break
   time.sleep(2)
  else:raise TimeoutError('Owned emulator boot timed out')
  run(['root']);run(['wait-for-device'],timeout=30);assert shell('id','-u').stdout.strip()==b'0','Owned emulator root required for read-only encrypted header checks'
  shell('wm','dismiss-keyguard')
  ports=json.loads((base/'business-stack/endpoints.json').read_text())['ports']
  for key in ['chat','im_api','gateway']:run(['reverse',f'tcp:{ports[key]}',f'tcp:{ports[key]}'])
  artifact=json.loads((base/'android-reset-resume-20261128/artifact.json').read_text());apk=Path(artifact['apk']);assert hashlib.sha256(apk.read_bytes()).hexdigest()==artifact['apkSha256']
  run(['install','--no-incremental','-r',str(apk)],timeout=120)
  run(['install','--no-incremental','-r',str(base/'android-hierarchy-apk-2/XIM-owned-hierarchy-QA.apk')],timeout=60)
  shell('am','force-stop',bundle);shell('am','start','-W','-n',bundle+'/.MainActivity')
  run(['logcat','-c'])
  control('phase',{'name':'android-main-launched'})
  actor=control('configuration')
  deadline=time.monotonic()+90
  while time.monotonic()<deadline:
   nodes=snapshot()
   if any(n.get('text') in ['Welcome back','欢迎回来','Me','我的'] for n in nodes):break
   time.sleep(1)
  else:raise AssertionError('Native login or main navigation not ready')
  if any(n.get('text') in ['Welcome back','欢迎回来'] for n in nodes):
   fill_field(['Email','邮箱账号'],actor['email'])
   fill_field(['Password','密码'],actor['password'],True);shell('input','keyevent','4')
   button(['Sign in','登录'])
  go_security()
  find(['This device is registered for end-to-end encryption.','此设备已登记，可用于端到端加密。'],timeout=120)
  copy_headers('baseline');original_files=database_inventory();original_keys=wrapped_keys();assert len(original_files)==3 and len(original_keys)==3
  control('baseline');control('phase',{'name':'registered-native-device'})
  tap(scroll_find(['Email','邮箱']));fill_field(['Email','邮箱'],actor['email']);shell('input','keyevent','4')
  tap(scroll_find(['Prepare reset and new recovery code','准备重置并生成新恢复码']))
  recovery_seen=False
  for _ in range(20):
   recovery_seen=any(re.fullmatch(r'[A-Z2-7]{4}(?:-[A-Z2-7]{4}){7}',n.get('text','')) for n in snapshot())
   if recovery_seen:break
   shell('input','swipe',540,1800,540,850,300);time.sleep(.3)
  assert recovery_seen,'New reset recovery code not displayed'
  control('phase',{'name':'new-recovery-code-observed'})
  tap(scroll_find(['Send code','发送验证码']))
  scroll_find(['A verification code was sent to your account email.','验证码已发送至本账号邮箱。'])
  deadline=time.monotonic()+30
  while time.monotonic()<deadline:
   mail=control('verification')
   if mail.get('ready'):break
   time.sleep(.5)
  assert mail.get('ready'),'Actual SMTP verification not received'
  code_labels=['Email code','邮箱验证码'];confirm=['I saved the new code — reset account','已保存新恢复码，确认重置']
  tap(scroll_find(code_labels));fill_field(code_labels,mail['wrong'],True);shell('input','keyevent','4')
  tap(scroll_find(confirm));find(['Cancel','取消']);button(confirm)
  find(['Incorrect verification code.','验证码错误'])
  copy_headers('wrong-code');assert control('wrong-rejected')['verified']
  assert original_files.issubset(database_inventory())
  assert all(wrapped_keys().get(k)==v for k,v in original_keys.items()),'Wrong code changed original wrapped database key'
  control('phase',{'name':'wrong-code-rejected-old-database-retained'})
  button(['Cancel','取消'])
  tap(scroll_find(code_labels));fill_field(code_labels,mail['code'],True);mail={};shell('input','keyevent','4')
  tap(scroll_find(confirm));find(['Cancel','取消']);button(confirm)
  ready=False
  for index in range(90):
   copy_headers('reset-wait-'+str(index))
   ready=control('verify-success')['ready']
   if ready:break
   time.sleep(.5)
  assert ready,'Native reset did not activate replacement'
  assert original_files.issubset(database_inventory())
  assert all(wrapped_keys().get(k)==v for k,v in original_keys.items()),'Successful reset removed original wrapped key'
  current_files=database_inventory();current_keys=wrapped_keys();assert len(current_files)==4 and len(current_keys)==4
  control('phase',{'name':'valid-code-registered-replacement-device'})
  deadline=time.monotonic()+120
  while time.monotonic()<deadline:
   nodes=snapshot()
   if not any(n.get('text') in ['Cancel','取消'] for n in nodes):break
   time.sleep(.5)
  else:raise AssertionError('Reset confirmation did not finish on the client')
  shell('input','keyevent','4')
  button(['End-to-end encryption','端到端加密'])
  find(['This device is registered for end-to-end encryption.','此设备已登记，可用于端到端加密。'],timeout=120)
  scroll_find(['Prepare reset and new recovery code','准备重置并生成新恢复码'])
  assert not any(n.get('text') in ['Resume pending reset','继续未完成的重置'] for n in snapshot())
  report['resetUICompletedBeforeRelaunch']=True
  control('phase',{'name':'client-reset-complete-before-relaunch'})
  shell('am','force-stop',bundle);shell('am','start','-W','-n',bundle+'/.MainActivity');go_security()
  find(['This device is registered for end-to-end encryption.','此设备已登记，可用于端到端加密。'],timeout=120)
  copy_headers('reopened');assert database_inventory()==current_files and wrapped_keys()==current_keys
  assert control('reopened')['ready'];control('phase',{'name':'reopened-active-with-old-database-retained'})
  report['oldWrappedKeyRetainedAndCurrentReopened']=True
  report['passed']=True
 except Exception as error:
  report['failure']={'type':type(error).__name__,'message':str(error)[:180] if not isinstance(error,subprocess.CalledProcessError) else 'Owned Android operation failed'}
  raise
 finally:
  # Write results even if a device-side command or graceful shutdown times out.
  try:
   if emulator and emulator.poll() is None:
    try:(output/'last-screen.private.png').write_bytes(run(['exec-out','screencap','-p'],timeout=10).stdout)
    except Exception:pass
    try:run(['emu','kill'],check=False,timeout=10)
    except Exception as error:report['shutdownCommandError']=type(error).__name__
    try:emulator.wait(timeout=40)
    except subprocess.TimeoutExpired:
     emulator.terminate()
     try:emulator.wait(timeout=20)
     except subprocess.TimeoutExpired:report['shutdownWaitExpired']=True
  finally:
   report['ownedSimulatorStopped']=emulator is None or emulator.poll() is not None
   (output/'report.json').write_text(json.dumps(report,indent=2)+'\n')
