from pathlib import Path
import hashlib, json, os, plistlib, shutil, subprocess, sys, time
os.umask(0o077)
folder=Path('/private/tmp/xim-e2ee-validation-20261127')
base=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127')
root=Path('/Users/benjiamin/Documents/Codex/2026-11-24/xim-e2ee/work/react-native-chat/example')
state=folder/'native-followup-queue-4.state.json'
result=folder/'native-followup-queue-4.result.json'
predecessor=folder/'business-group-call-stack-5.result.json'
def write(file,value):
 temp=file.with_suffix('.new');temp.write_text(json.dumps(value,indent=2)+'\n');os.replace(temp,file)
def status(phase):
 write(state,{'phase':phase,'pid':os.getpid(),'updatedUnix':time.time()});print(phase,flush=True)
if '--worker' not in sys.argv:
 assert not state.exists() and not result.exists()
 with (folder/'native-followup-queue-4.log').open('x') as log:
  child=subprocess.Popen([sys.executable,__file__,'--worker'],stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
 print('Queued native follow-up worker:',child.pid);sys.exit(0)
status('waiting-for-business-verification-and-cleanup')
while not predecessor.exists():time.sleep(10)
try:
 assert json.loads(predecessor.read_text())['exitCode']==0,'Earlier verification failed; review before native builds'
 stack=json.loads((base/'business-stack/group-call-stack-run.json').read_text())
 assert stack['success'] and stack['ownedServicesStopped'],'Owned integration services must finish and stop before native builds'
 # Match source identity across both platforms; this does not replace their tests.
 def source_hashes():
  files=[]
  for name in ['features','app','modules/xim-e2ee/src']:
   files.extend(p for p in (root/name).rglob('*') if p.is_file() and p.suffix in ['.ts','.tsx','.js','.mjs','.rs'])
  files.extend(root/name for name in ['package.json','yarn.lock','modules/xim-e2ee/Cargo.toml','modules/xim-e2ee/Cargo.lock'])
  return {str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(files)}
 captured=source_hashes()
 write(folder/'native-followup-source-4.json',captured)
 def serial(label,cwd,command):
  status(label)
  code=subprocess.call(['python3','/private/tmp/xim-e2ee-wait-serial.py',label,*command],cwd=cwd)
  assert code==0,'Verification failed: '+label
 serial('web-release-export-6',root,['env','EXPO_NO_DOTENV=1','NODE_ENV=production','EXPO_PUBLIC_XIM_E2EE_PROBE=0','yarn','expo','export','--platform','web','--max-workers','1','--output-dir',str(base/'web-release-business-final-2')])
 serial('desktop-release-stage-5',root,['node','desktop/stage.cjs',str(base/'web-release-business-final-2'),str(base/'desktop-release-business-final-2'),'1.0.0-e2ee.qa.20261127'])
 serial('android-release-build-4',root/'android',['env','JAVA_HOME=/Volumes/E/forge/tools/jdk/Contents/Home','ANDROID_HOME=/Volumes/E/forge/tools/android-sdk','ANDROID_SDK_ROOT=/Volumes/E/forge/tools/android-sdk','EXPO_NO_DOTENV=1','NODE_ENV=production','./gradlew',':app:assembleRelease','--no-daemon','--max-workers=1','-Dorg.gradle.parallel=false','-PreactNativeArchitectures=arm64-v8a'])
 android=base/'android-release-business-entry-2';android.mkdir()
 apk=android/'XIM-E2EE-QA-arm64-release.apk';shutil.copy2(root/'android/app/build/outputs/apk/release/app-release.apk',apk)
 write(android/'artifact.json',{'artifact':str(apk),'sha256':hashlib.sha256(apk.read_bytes()).hexdigest(),'bytes':apk.stat().st_size,'e2eeReleaseGateEnabled':False,'purpose':'local QA only, not distribution'})
 serial('ios-simulator-release-build-8',root/'ios',['env','EXPO_NO_DOTENV=1','NODE_ENV=production','xcodebuild','-workspace','XIM.xcworkspace','-scheme','XIM','-configuration','Release','-sdk','iphonesimulator','-destination','generic/platform=iOS Simulator','-derivedDataPath',str(base/'ios-derived-data'),'-jobs','1','ARCHS=arm64','ONLY_ACTIVE_ARCH=YES','CODE_SIGNING_ALLOWED=YES','CODE_SIGNING_REQUIRED=NO','CODE_SIGN_IDENTITY=-','DEVELOPMENT_TEAM=57W2T4QX6D','build'])
 ios=base/'ios-release-business-entry-2';ios.mkdir()
 app=ios/'XIM.app';shutil.copytree(base/'ios-derived-data/Build/Products/Release-iphonesimulator/XIM.app',app,symlinks=True)
 info=plistlib.loads((app/'Info.plist').read_bytes())
 subprocess.run(['codesign','--verify',str(app)],check=True)
 write(ios/'artifact.json',{'artifact':str(app),'bundle':info['CFBundleIdentifier'],'executableSha256':hashlib.sha256((app/info['CFBundleExecutable']).read_bytes()).hexdigest(),'bundleSha256':hashlib.sha256((app/'main.jsbundle').read_bytes()).hexdigest(),'e2eeReleaseGateEnabled':False,'purpose':'arm64 Simulator QA only, not IPA or distribution'})
 assert captured==source_hashes(),'Sources changed across native builds; preserve artifacts but do not accept this pair'
 write(result,{'exitCode':0,'finishedUnix':time.time(),'requiresStartupAndBusinessAcceptance':True})
 status('native-builds-complete-review-and-test-startup')
except Exception as error:
 write(result,{'exitCode':1,'failure':str(error),'finishedUnix':time.time()});status('failed-review-evidence');raise
