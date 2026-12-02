from pathlib import Path
import hashlib,json,os,stat,subprocess,sys,time
os.umask(0o077)
root=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127/business-stack')
case=Path(sys.argv[1]).resolve();assert case.parent==root and case.name.startswith('native-chat-ui-')
report=json.loads((case/'report.json').read_text());assert report['success'] and report['native']['ownedSimulatorStopped']
container=Path(json.loads((case/'ios/container.private.json').read_text())['path']).resolve()
device='047CB535-69FE-45FD-8A97-516DA94960B9'
assert '/CoreSimulator/Devices/'+device+'/data/Containers/Data/Application/' in str(container)
states=json.loads(subprocess.check_output(['xcrun','simctl','list','devices','-j']))
assert any(d['udid']==device and d['state']=='Shutdown' for ds in states['devices'].values() for d in ds)
markers=json.loads((case/'synthetic-messages.private.json').read_text())['messages'];assert len(markers)==4 and all(s.startswith('XIMQA') for s in markers)
patterns=[(i,encoding,s.encode(encoding)) for i,s in enumerate(markers) for encoding in ['utf-8','utf-16le','utf-16be']]
overlap=max(len(v) for _,_,v in patterns)-1;scanned=0;total=0;matched=[];skipped=[];skipped_directories=0
def denied(error):raise error
for directory,dirs,files in os.walk(container,followlinks=False,onerror=denied):
 skipped_directories+=sum((Path(directory)/d).is_symlink() for d in dirs)
 dirs[:]=[d for d in dirs if not (Path(directory)/d).is_symlink()]
 for name in files:
  file=Path(directory)/name
  if not stat.S_ISREG(file.lstat().st_mode):skipped.append(hashlib.sha256(str(file.relative_to(container)).encode()).hexdigest());continue
  hits=set();tail=b''
  with file.open('rb') as stream:
   while True:
    data=stream.read(1024*1024)
    if not data:break
    total+=len(data);data=tail+data
    for index,encoding,value in patterns:
     if value in data:hits.add((index,encoding))
    tail=data[-overlap:]
  scanned+=1
  if hits:matched.append({'relativeFile':str(file.relative_to(container)),'markerIndexes':sorted({i for i,_ in hits}),'encodings':sorted({e for _,e in hits})})
result={'passed':not matched,'scope':'Owned iOS app data container while simulator shut down; UTF8/UTF16 literal unique synthetic message markers only','filesScanned':scanned,'bytesScanned':total,'matchingFiles':matched,'nonRegularEntriesSkipped':len(skipped),'symlinkDirectoriesSkipped':skipped_directories,'rawFilesCopied':False,'limit':'Does not detect compressed/encoded strings, pixels, keychain, swap, deleted blocks or prove absence of all secrets','checkedUnix':time.time()}
(case/'ios-message-marker-scan.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result));assert result['passed']
