from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import hashlib,json,os,secrets,subprocess,threading,time,urllib.request,email,re,sys,tempfile
os.umask(0o077)
base=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127');root=base/'business-stack'
settings=json.loads((root/'endpoints.json').read_text());actor=json.loads((root/'android-archive-actor.json').read_text());assert not actor['pending']
output=Path(tempfile.mkdtemp(prefix='android-reset-resume-',dir=root));native=output/'android'
report={'success':False,'phases':[],'physicalDevice':False,'externalEmailDelivery':False,'releaseGateChanged':False}
control_token=secrets.token_hex(32)
def post(route,body,token=None):
 headers={'Content-Type':'application/json','operationID':'owned-android-smtp-'+secrets.token_hex(8)}
 if token:headers['token']=token
 request=urllib.request.Request('http://127.0.0.1:'+str(settings['ports']['chat'])+route,data=json.dumps(body).encode(),headers=headers)
 with urllib.request.urlopen(request,timeout=10) as response: value=json.load(response)
 assert value['errCode']==0,'Owned read endpoint failed: '+route+' code='+str(value['errCode'])
 return value.get('data')
login=post('/account/login',{'email':actor['email'],'password':hashlib.md5(actor['password'].encode()).hexdigest(),'platform':5,'deviceID':'owned-android-smtp-controller'})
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
baseline={};old_directory=directory();complete=False;mail_before={p.name for p in (root/'qa-smtp/mailbox').glob('*.eml')}
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_POST(self):
  global old_directory,complete
  try:
   assert self.headers.get('Authorization')=='Bearer '+control_token
   size=int(self.headers.get('Content-Length','0'));assert 0<size<8192
   body=json.loads(self.rfile.read(size));event=self.path.removeprefix('/__native/');answer={}
   if event=='configuration':answer={'email':actor['email'],'password':actor['password']}
   elif event=='phase':
    name=body['name'];assert re.fullmatch(r'[a-z-]{1,80}',name);report['phases'].append(name);print('Native reset phase:',name,flush=True)
   elif event in ['inspect','inspect-complete']:
    assert body['registered'] is True
    current=directory()
    assert current['amkPub']==old_directory['amkPub'] and current['amkVersion']==old_directory['amkVersion']
    assert sorted(d['deviceID'] for d in current['devices'] if d['status']==1)==sorted(d['deviceID'] for d in old_directory['devices'] if d['status']==1)
    files=inventory();assert 2<=len(files)<=3
    assert sum(1 for d in current['devices'] if d['status']==1 and dbname(d['deviceID']) in files)==1
    report['inspection']={'rootAndActiveDeviceSetUnchanged':True,'databaseCount':len(files),'registeredUI':True}
    if event=='inspect':report['inspection']['pendingResetVisible']=body['pendingResetVisible']
    if event=='inspect-complete':complete=True
    answer={'verified':True}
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
  result=subprocess.run(['python3','/private/tmp/xim-e2ee-android-reset-resume-runner.py'],env=env,stdout=stream,stderr=subprocess.STDOUT,timeout=720)
 report['runnerExitCode']=result.returncode
 if (native/'report.json').exists():report['native']=json.loads((native/'report.json').read_text())
 report['success']=result.returncode==0 and complete and bool(report.get('inspection')) and report['native']['ownedSimulatorStopped']
finally:
 server.shutdown();server.server_close();thread.join(timeout=10);chat_token=''
 (output/'report.json').write_text(json.dumps(report,indent=2)+'\n');print('Native SMTP report:',output/'report.json',flush=True)
sys.exit(0 if report['success'] else 1)
