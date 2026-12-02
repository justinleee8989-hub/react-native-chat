from pathlib import Path
import json,shutil,subprocess,os,time,hashlib,zipfile
repo=Path('/Users/benjiamin/Documents/Codex/2026-11-24/xim-e2ee/work/react-native-chat');base=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127');root=base/'business-stack';logs=Path('/private/tmp/xim-e2ee-validation-20261127');out=base/'android-protected-main-ui-2'
env=dict(os.environ);env['PATH']='/Volumes/E/forge/tools/node/bin:'+env['PATH']
awake=subprocess.Popen(['caffeinate','-diu','-w',str(os.getpid())],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
def serial(label,cmd,extra={}):subprocess.run(['python3','/private/tmp/xim-e2ee-wait-serial.py',label,*cmd],cwd=repo/'example',env=dict(env,**extra),check=True)
try:
 deadline=time.monotonic()+4200
 while not (logs/'business-group-call-stack-3.result.json').exists():
  for label in ['group-call-navigation-green-1','group-call-navigation-root-lint-1','group-call-navigation-types-1','web-protected-ui-export-6','desktop-protected-ui-stage-6']:
   p=logs/(label+'.result.json')
   if p.exists():assert json.loads(p.read_text())['exitCode']==0,label
  assert time.monotonic()<deadline;time.sleep(3)
 assert json.loads((root/'group-call-stack-run.json').read_text())['ownedServicesStopped']
 devices=subprocess.check_output(['/Volumes/E/forge/tools/android-sdk/platform-tools/adb','devices'],text=True);assert 'emulator-5564' not in devices
 out.mkdir();settings=json.loads((root/'endpoints.json').read_text())
 extra=dict(EXPO_NO_DOTENV='1',NODE_ENV='development',EXPO_PUBLIC_XIM_E2EE_PROBE='1',CI='1')
 for key,protocol,name in [('chat','http','CHAT'),('im_api','http','API'),('gateway','ws','WS')]:extra['EXPO_PUBLIC_OPENIM_'+name+'_URL']=protocol+'://127.0.0.1:'+str(settings['ports'][key])
 serial('android-main-ui-development-bundle-2',['node','node_modules/expo/bin/cli','export:embed','--entry-file','node_modules/expo-router/entry.js','--platform','android','--dev','true','--minify','false','--max-workers','1','--bundle-output',str(out/'index.android.bundle'),'--assets-dest',str(out/'assets')],extra)
 bundle=out/'index.android.bundle';sourceText=bundle.read_text();originalHash=hashlib.sha256(bundle.read_bytes()).hexdigest();needle='onError: setFailure,';assert sourceText.count(needle)==1
 sourceText=sourceText.replace(needle,"onError: error => { console.warn('[XIM QA pairing failure]', JSON.stringify({ name: typeof error?.name === 'string' ? error.name.slice(0,60) : null, tag: typeof error?.tag === 'string' ? error.tag.slice(0,60) : null, code: typeof error?.code === 'number' ? error.code : null, changed: String(error?.message).includes('changed'), expired: String(error?.message).includes('expired') })); setFailure(error); },")
 bundle.write_text(sourceText)
 source=base/'android-protected-main-ui/qa-http-base.apk';unsigned=out/'unsigned.apk';aligned=out/'aligned.apk';target=out/'XIM-main-ui-QA.apk'
 with zipfile.ZipFile(source) as old,zipfile.ZipFile(unsigned,'w') as new:
  for item in old.infolist():
   if item.filename.startswith('META-INF/'):continue
   new.writestr(item,bundle.read_bytes() if item.filename=='assets/index.android.bundle' else old.read(item))
 tools=Path('/Volumes/E/forge/tools/android-sdk/build-tools/37.0.0');signenv=dict(env,JAVA_HOME='/Volumes/E/forge/tools/jdk/Contents/Home')
 subprocess.run([str(tools/'zipalign'),'-P','16','-f','4',str(unsigned),str(aligned)],check=True,env=signenv)
 subprocess.run([str(tools/'apksigner'),'sign','--ks',str(repo/'example/android/app/debug.keystore'),'--ks-pass','pass:android','--key-pass','pass:android','--out',str(target),str(aligned)],check=True,env=signenv)
 subprocess.run([str(tools/'apksigner'),'verify',str(target)],check=True,env=signenv)
 (out/'artifact.json').write_text(json.dumps({'purpose':'Owned Android UI diagnosis only; embedded dev JS and sanitized pairing error metadata, no product source logging changes','apk':str(target),'apkSha256':hashlib.sha256(target.read_bytes()).hexdigest(),'bundleSha256':hashlib.sha256(bundle.read_bytes()).hexdigest(),'unmodifiedBundleSha256':originalHash,'releaseGateChanged':False,'metroServerStarted':False},indent=2)+'\n')
 a=root/'android-ui-attempt-5-pairing-failure';a.mkdir()
 for p in root.glob('android-ui-*'):
  if p.is_file():shutil.move(p,a/p.name)
 for name in ['android-main-ui-runner.py','android-main-ui.mjs']:shutil.copy2(Path('/private/tmp')/('xim-e2ee-'+name),a/name)
 p=Path('/private/tmp/xim-e2ee-android-main-ui-runner.py');s=p.read_text().replace("base/'android-protected-main-ui/artifact.json'","base/'android-protected-main-ui-2/artifact.json'")
 s=s.replace("  control('phase',{'name':'android-main-launched'})", "  run(['logcat','-c'])\n  control('phase',{'name':'android-main-launched'})")
 s=s.replace("  if emulator and emulator.poll() is None:\n   try:","  if emulator and emulator.poll() is None:\n   try:\n    raw=run(['logcat','-d','-s','ReactNativeJS:V']).stdout.decode(errors='replace')\n    metadata=[line.split('[XIM QA pairing failure]',1)[1].strip() for line in raw.splitlines() if '[XIM QA pairing failure]' in line]\n    report['pairingFailureMetadata']=metadata\n   except Exception:pass\n   try:")
 p.write_text(s)
 p=Path('/private/tmp/xim-e2ee-android-main-ui.mjs');s=p.read_text().replace("  report.nativeInput = native.input", "  report.runnerExit=runnerExit\n  report.nativeInput = native.input").replace("error.code==='ERR_ASSERTION'?'Native UI acceptance assertion failed':String(error.message).slice(0,160)","error.code==='ERR_ASSERTION'&&!String(error.message).startsWith('Timed out waiting for')?'Native UI acceptance assertion failed':String(error.message).slice(0,160)")
 p.write_text(s)
 serial('business-android-ui-stack-6',['python3','/private/tmp/xim-e2ee-run-android-ui-stack.py'])
finally:awake.terminate();awake.wait(timeout=10)
