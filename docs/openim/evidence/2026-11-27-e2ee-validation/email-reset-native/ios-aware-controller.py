from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import hashlib,json,os,secrets,subprocess,threading,time,urllib.request,email,re,sys,tempfile
os.umask(0o077)
base=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127');root=base/'business-stack'
settings=json.loads((root/'endpoints.json').read_text());actor=json.loads((root/'ios-archive5-actor.json').read_text());assert not actor['pending']
output=Path(tempfile.mkdtemp(prefix='ios-smtp-reset5-',dir=root));native=output/'ios'
report={'success':False,'phases':[],'physicalDevice':False,'externalEmailDelivery':False,'releaseGateChanged':False}
control_token=secrets.token_hex(32)
def post(route,body,token=None):
 headers={'Content-Type':'application/json','operationID':'owned-ios-smtp-'+secrets.token_hex(8)}
 if token:headers['token']=token
 request=urllib.request.Request('http://127.0.0.1:'+str(settings['ports']['chat'])+route,data=json.dumps(body).encode(),headers=headers)
 with urllib.request.urlopen(request,timeout=10) as response: value=json.load(response)
 assert value['errCode']==0,'Owned read endpoint failed: '+route+' code='+str(value['errCode'])
 return value.get('data')
login=post('/account/login',{'email':actor['email'],'password':hashlib.md5(actor['password'].encode()).hexdigest(),'platform':5,'deviceID':'owned-ios-smtp-controller'})
chat_token=login['chatToken'];assert login['userID']==actor['userID'];login=None

def directory():
 value=post('/e2ee/device/find',{'userIDs':[actor['userID']]},chat_token);assert len(value['users'])==1;return value['users'][0]
def dbname(device):
 return hashlib.sha256(json.dumps(['http://127.0.0.1:'+str(settings['ports']['chat']),actor['userID']+':'+device],separators=(',',':')).encode()).hexdigest()+'.db'
def inventory():
 container=Path(json.loads((native/'container.private.json').read_text())['path']);folder=container/'Documents/xim-e2ee'
 files=sorted(p.name for p in folder.glob('*.db') if re.fullmatch(r'[a-f0-9]{64}\.db',p.name))
 for name in files:
  with (folder/name).open('rb') as f:assert f.read(16)!=b'SQLite format 3\x00','Plain SQLCipher header'
 return files
baseline={};old_directory=None;complete=False;mail_before={p.name for p in (root/'qa-smtp/mailbox').glob('*.eml')}
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_POST(self):
  global old_directory,complete
  try:
   assert self.headers.get('Authorization')=='Bearer '+control_token
   size=int(self.headers.get('Content-Length','0'));assert 0<size<8192
   body=json.loads(self.rfile.read(size));event=self.path.removeprefix('/__native/');answer={}
   if event=='configuration':answer={'email':actor['email']}
   elif event=='phase':
    name=body['name'];assert re.fullmatch(r'[a-z-]{1,80}',name);report['phases'].append(name);print('Native reset phase:',name,flush=True)
   elif event=='input-observation':
    assert set(body)=={'stage','length','placeholder','matches'} and body['stage'] in ['before','after']
    assert type(body['length']) is int and 0<=body['length']<1000
    assert type(body['placeholder']) is bool and type(body['matches']) is bool
    report.setdefault('inputObservations',[]).append(body)
   elif event=='baseline':
    files=inventory();assert len(files)==2
    old_directory=directory();active=[d for d in old_directory['devices'] if d['status']==1 and dbname(d['deviceID']) in files];assert len(active)==1
    baseline.update(files=files,deviceID=active[0]['deviceID']);answer={'files':files}
   elif event=='verification':
    prefix=hashlib.sha256(actor['email'].encode()).hexdigest()+'-'
    files=[p for p in (root/'qa-smtp/mailbox').glob(prefix+'*.eml') if p.name not in mail_before]
    if not files:answer={'ready':False}
    else:
     assert len(files)==1 and files[0].stat().st_mode&0o777==0o600
     message=email.message_from_bytes(files[0].read_bytes());raw=message.get_payload(decode=True).decode('utf-8');match=re.search(r'Your verification code is:\s*(\d{4,16})\b',raw);assert match
     code=match[1];answer={'ready':True,'code':code,'wrong':('8' if code[0]=='9' else '9')+code[1:]};report['actualSMTPReceived']=True
   elif event=='wrong-rejected':
    assert directory()==old_directory
    assert set(baseline['files']).issubset(inventory())
    report['wrongCode']={'remoteDirectoryUnchanged':True,'oldDatabaseRetained':True};answer={'verified':True}
   elif event in ['verify-success','reopened']:
    current=directory();files=inventory();new=[d for d in current['devices'] if d['status']==1 and dbname(d['deviceID']) in files and d['deviceID']!=baseline['deviceID']]
    ready=len(new)==1 and not any(d['status']==1 and d['deviceID']==baseline['deviceID'] for d in current['devices'])
    if ready:
     assert current['amkPub']!=old_directory['amkPub'] and current['amkVersion']==old_directory['amkVersion']+1
     assert sorted([*baseline['files'],dbname(new[0]['deviceID'])])==files
     report['reset']={'accountRootChanged':True,'amkVersionIncrement':1,'oldDeviceInactive':True,'newDeviceActive':True,'oldDatabaseRetained':True,'databaseCount':len(files)}
     if event=='reopened':report['activeAfterRelaunch']=True;complete=True
    answer={'ready':ready}
   else:raise ValueError('Unknown owned event')
   data=json.dumps(answer).encode();self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
  except Exception as error:
   report['controllerFailure']={'event':self.path.split('/')[-1],'type':type(error).__name__}
   self.send_response(500);self.end_headers()
server=ThreadingHTTPServer(('127.0.0.1',0),Handler);server.daemon_threads=True
thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
try:
 env=dict(os.environ,XIM_QA_NATIVE_OUTPUT=str(native),XIM_QA_CONTROL_URL='http://127.0.0.1:'+str(server.server_port),XIM_QA_CONTROL_TOKEN=control_token)
 with (output/'runner.private.log').open('x') as stream:
  result=subprocess.run(['python3','/private/tmp/xim-e2ee-ios-smtp-runner5.py'],env=env,stdout=stream,stderr=subprocess.STDOUT,timeout=720)
 report['runnerExitCode']=result.returncode
 if (native/'report.json').exists():report['native']=json.loads((native/'report.json').read_text())
 report['success']=result.returncode==0 and complete and bool(report.get('wrongCode')) and report['native']['ownedSimulatorStopped']
finally:
 server.shutdown();server.server_close();thread.join(timeout=10);chat_token=''
 (output/'report.json').write_text(json.dumps(report,indent=2)+'\n');print('Native SMTP report:',output/'report.json',flush=True)
sys.exit(0 if report['success'] else 1)
