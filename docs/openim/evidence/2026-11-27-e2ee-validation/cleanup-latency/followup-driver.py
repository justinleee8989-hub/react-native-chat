from pathlib import Path
import json,os,subprocess,time
os.umask(0o077)
root=Path('/Users/benjiamin/Documents/Codex/2026-11-24/xim-e2ee/work/chat');base=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127');out=base/'cleanup-latency-followup';out.mkdir()
prior=json.loads((base/'cleanup-latency-regression/report.json').read_text());assert prior['ownedContainerStopped'] and prior['green-unit']['exitCode']==0 and prior['green-mongo']['exitCode']==0 and len(prior['green-mongo']['pass'])==14 and not prior['green-mongo']['skip']
container=None;report={'success':False,'ownedContainerStopped':False,'priorEvidence':'cleanup-latency-regression/report.json','priorDriverFailure':'Incorrect expected test count; selected 14 real Mongo cases passed, one concurrent cleanup case was omitted by filter'}
env=dict(os.environ,GOMODCACHE='/Volumes/E/forge/cache/gomod',GOCACHE='/Volumes/E/forge/cache/go-build',GOMAXPROCS='2');go='/Volumes/E/forge/tools/go/bin/go'
try:
 container=subprocess.check_output(['docker','run','-d','--pull=never','--name','xim-e2ee-cleanup-followup-20261127','--label','xim.qa.owner=e2ee-cleanup-followup-20261127','--memory=512m','--cpus=1','-p','127.0.0.1::27017','mongo@sha256:32b5cbf6e1075ad0f5eb2b880ee61e985d5135519a7a34a7d81712af37f27913','mongod','--bind_ip_all','--wiredTigerCacheSizeGB','0.25'],text=True).strip()
 for _ in range(60):
  ping=subprocess.run(['docker','exec',container,'mongosh','--quiet','--eval','quit(db.adminCommand({ping:1}).ok ? 0 : 1)'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  if ping.returncode==0:break
  time.sleep(1)
 else:raise RuntimeError('Owned Mongo readiness timed out')
 address=subprocess.check_output(['docker','port',container,'27017/tcp'],text=True).strip();assert address.startswith('127.0.0.1:');env['E2EE_TEST_MONGO_URI']='mongodb://'+address
 with (out/'concurrent-cleanup.jsonl').open('x') as stream:result=subprocess.run([go,'test','-json','-count=1','-p','1','./pkg/common/db/model/chat','-run','^TestConcurrentBackupCleanupPublishesOneReceipt$'],cwd=root,env=env,stdout=stream,stderr=subprocess.STDOUT)
 events=[json.loads(line) for line in (out/'concurrent-cleanup.jsonl').read_text().splitlines() if line.startswith('{')]
 assert result.returncode==0 and any(e.get('Action')=='pass' and e.get('Test')=='TestConcurrentBackupCleanupPublishesOneReceipt' for e in events) and not any(e.get('Action')=='skip' for e in events)
 subprocess.run([go,'vet','-p','1','./pkg/e2eebackup','./internal/rpc/chat','./pkg/common/db/model/chat'],cwd=root,env=env,check=True)
 subprocess.run(['git','diff','--check'],cwd=root,check=True)
 report.update(success=True,additionalMongoCasePassed=True,vetPassed=True,diffCheckPassed=True)
finally:
 if container:
  item=json.loads(subprocess.check_output(['docker','inspect',container]))[0];assert item['Config']['Labels'].get('xim.qa.owner')=='e2ee-cleanup-followup-20261127'
  subprocess.run(['docker','stop','--time','20',container],check=True,stdout=subprocess.DEVNULL);subprocess.run(['docker','rm',container],check=True,stdout=subprocess.DEVNULL);report['ownedContainerStopped']=True
 (out/'report.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report),flush=True)
