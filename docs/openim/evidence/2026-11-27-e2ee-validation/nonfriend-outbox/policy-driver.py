from pathlib import Path
import hashlib,json,subprocess
root=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127/business-stack');p=root/'compose.json';original=p.read_bytes();c=json.loads(original)
assert not subprocess.check_output(['docker','ps','-aq','--filter','label=com.docker.compose.project=xim-e2ee-qa-20261127'],text=True).strip()
env=c['services']['openim-server']['environment'];assert 'IMENV_OPENIM_RPC_MSG_FRIENDVERIFY' not in env
env['IMENV_OPENIM_RPC_MSG_FRIENDVERIFY']='true'
modified=(json.dumps(c,indent=2)+'\n').encode();p.write_bytes(modified)
report={'existingUpstreamPolicyEnabledForOwnedQAOnly':True,'restored':False,'noOpenIMSourceChange':True}
try:
 result=subprocess.run(['python3','/private/tmp/xim-e2ee-run-nonfriend-outbox-stack.py']);report['exitCode']=result.returncode
finally:
 assert not subprocess.check_output(['docker','ps','-aq','--filter','label=com.docker.compose.project=xim-e2ee-qa-20261127'],text=True).strip(),'Owned services must stop before restoring policy'
 assert p.read_bytes()==modified,'QA configuration changed concurrently'
 p.write_bytes(original);report['restored']=True;(root/'nonfriend-policy-result.json').write_text(json.dumps(report,indent=2)+'\n')
raise SystemExit(result.returncode)
