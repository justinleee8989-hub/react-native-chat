from pathlib import Path
import base64,hashlib,json,time,urllib.request
root=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127/business-stack');settings=json.loads((root/'endpoints.json').read_text());creds=json.loads((root/'credentials.json').read_text());actor=json.loads((root/'android-archive-actor.json').read_text());d=root/'native-chat-ui-ad9Zwh';case=json.loads((d/'synthetic-messages.private.json').read_text())
def post(route,body,token=None):
 req=urllib.request.Request('http://127.0.0.1:'+str(settings['ports']['im_api'])+route,data=json.dumps(body).encode(),headers={'Content-Type':'application/json','operationID':'owned-native-chat-wire-audit',**({'token':token} if token else {})})
 with urllib.request.urlopen(req,timeout=15) as r:v=json.load(r)
 assert v['errCode']==0
 return v['data']
token=post('/auth/get_admin_token',{'secret':creds['openim'],'userID':'imAdmin'})['token'];data=post('/msg/pull_msg_by_seq',{'userID':actor['userID'],'seqRanges':[{'conversationID':case['conversationID'],'begin':1,'end':32,'num':32}]},token)
rows=data['msgs'][case['conversationID']]['Msgs'];start=int(d.stat().st_birthtime*1000)
current=[m for m in rows if m['contentType']==110 and m['sendTime']>=start]
assert len(current)==4 and [m['seq'] for m in current]==[7,8,9,10]
assert len({m['clientMsgID'] for m in current})==4
assert sum(m['sendID']==actor['userID'] for m in current)==2
sizes=[]
for m in current:
 raw=base64.b64decode(m['content'],validate=True);outer=json.loads(raw);envelope=json.loads(outer['data'])
 assert envelope['e2ee']==1 and envelope['g']==case['conversationID']
 ct=base64.b64decode(envelope['ct'],validate=True);assert len(ct)>0
 for text in case['messages']:assert text.encode() not in raw and text.encode() not in ct
 sizes.append(len(ct))
report={'passed':True,'actualResponseField':'Msgs','onlyReadRequests':True,'fixtureStartUnixMs':start,'sequences':[m['seq'] for m in current],'fourDistinctEncryptedMessages':True,'nativeMessages':2,'webMessages':2,'plaintextMarkersAbsentInServerContentAndCiphertext':True,'ciphertextBytes':sizes,'limits':'Limited synthetic marker audit, not full leakage or cryptographic security audit','driverSha256':hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),'checkedUnix':time.time()}
(d/'wire-audit.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report))
