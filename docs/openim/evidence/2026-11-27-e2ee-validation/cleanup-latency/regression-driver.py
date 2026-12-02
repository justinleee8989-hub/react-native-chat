from pathlib import Path
import json,os,subprocess,time
os.umask(0o077)
root=Path('/Users/benjiamin/Documents/Codex/2026-11-24/xim-e2ee/work/chat');base=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127');out=base/'cleanup-latency-regression';out.mkdir()
go='/Volumes/E/forge/tools/go/bin/go';env=dict(os.environ,GOMODCACHE='/Volumes/E/forge/cache/gomod',GOCACHE='/Volumes/E/forge/cache/go-build',GOMAXPROCS='2');report={'success':False,'ownedContainerStopped':False};container=None
try:
 container=subprocess.check_output(['docker','run','-d','--pull=never','--name','xim-e2ee-cleanup-latency-20261127','--label','xim.qa.owner=e2ee-cleanup-latency-20261127','--memory=512m','--cpus=1','-p','127.0.0.1::27017','mongo@sha256:32b5cbf6e1075ad0f5eb2b880ee61e985d5135519a7a34a7d81712af37f27913','mongod','--bind_ip_all','--wiredTigerCacheSizeGB','0.25'],text=True).strip()
 for _ in range(60):
  ping=subprocess.run(['docker','exec',container,'mongosh','--quiet','--eval','quit(db.adminCommand({ping:1}).ok ? 0 : 1)'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  if ping.returncode==0:break
  time.sleep(1)
 else:raise RuntimeError('Owned Mongo readiness timed out')
 address=subprocess.check_output(['docker','port',container,'27017/tcp'],text=True).strip();assert address.startswith('127.0.0.1:');env['E2EE_TEST_MONGO_URI']='mongodb://'+address
 def tests(label,args):
  with (out/(label+'.jsonl')).open('x') as stream:result=subprocess.run([go,'test','-json','-count=1','-p','1',*args],cwd=root,env=env,stdout=stream,stderr=subprocess.STDOUT)
  events=[]
  for line in (out/(label+'.jsonl')).read_text().splitlines():
   try:events.append(json.loads(line))
   except ValueError:pass
  stats={k:[e['Test'] for e in events if e.get('Action')==k and 'Test' in e] for k in ['pass','fail','skip']}
  report[label]={'exitCode':result.returncode,**stats};print(label,json.dumps(report[label]),flush=True);return result.returncode,stats
 code,stats=tests('red',['./pkg/e2eebackup','./internal/rpc/chat','./pkg/common/db/model/chat','-run','^(TestCleanupWakesAfterDurableRetirement|TestHistoryRetirementNormalCleanupRetryIsPrompt|TestCompletedBackupCanBeDeletedWithoutUploadDrain)$'])
 assert code!=0 and not stats['skip'] and all(x in stats['fail'] for x in ['TestCleanupWakesAfterDurableRetirement','TestHistoryRetirementNormalCleanupRetryIsPrompt','TestCompletedBackupCanBeDeletedWithoutUploadDrain']),'Expected three baseline behavioral failures'
 subprocess.run(['python3','/private/tmp/xim-e2ee-apply-cleanup-fix.py'],check=True)
 code,stats=tests('green-unit',['-race','./pkg/e2eebackup','./internal/rpc/chat'])
 assert code==0,'Unit/race regression failed'
 code,stats=tests('green-mongo',['./pkg/common/db/model/chat','-run','^(TestOwnedBackup|TestBackup|TestCompletedBackup|TestFailedTombstone|TestHistoryMigrationCAS|TestHistoryRetirement)'])
 assert code==0 and len(stats['pass'])>=15 and not stats['skip'],'Real Mongo regression failed or skipped'
 subprocess.run([go,'vet','-p','1','./pkg/e2eebackup','./internal/rpc/chat','./pkg/common/db/model/chat'],cwd=root,env=env,check=True)
 subprocess.run(['git','diff','--check'],cwd=root,check=True)
 report['success']=True
finally:
 if container:
  item=json.loads(subprocess.check_output(['docker','inspect',container]))[0];assert item['Config']['Labels'].get('xim.qa.owner')=='e2ee-cleanup-latency-20261127'
  subprocess.run(['docker','stop','--time','20',container],check=True,stdout=subprocess.DEVNULL)
  subprocess.run(['docker','rm',container],check=True,stdout=subprocess.DEVNULL)
  report['ownedContainerStopped']=True
 (out/'report.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({'success':report['success'],'ownedContainerStopped':report['ownedContainerStopped']}),flush=True)
