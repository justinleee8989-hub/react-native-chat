from pathlib import Path
import hashlib, json, os, secrets, subprocess, urllib.request, time
os.umask(0o077)
root = Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127/business-stack')
settings = json.loads((root / 'endpoints.json').read_text())
credentials = json.loads((root / 'credentials.json').read_text())
assert settings['project'] == 'xim-e2ee-qa-20261127'
target = root / 'native-ui-actor.json'
assert not target.exists(), 'Preserve existing UI account and evidence'
ids = subprocess.check_output(['docker', 'ps', '-q', '--filter', 'label=com.docker.compose.project=' + settings['project']], text=True).split()
assert ids
containers = json.loads(subprocess.check_output(['docker', 'inspect', *ids], text=True))
assert all(c['Config']['Labels'].get('xim.qa.owner') == 'e2ee-20261127' for c in containers)
chat = [c for c in containers if c['Config']['Labels']['com.docker.compose.service'] == 'openim-chat']
assert len(chat) == 1
for target_port, key in [('10008/tcp', 'chat'), ('10009/tcp', 'admin')]:
    assert chat[0]['NetworkSettings']['Ports'][target_port] == [{'HostIp': '127.0.0.1', 'HostPort': str(settings['ports'][key])}]
def post(port, route, body, token=None):
    headers = {'Content-Type': 'application/json', 'operationID': 'xim-e2ee-ui-' + secrets.token_hex(8)}
    if token:
        headers['token'] = token
    request = urllib.request.Request('http://127.0.0.1:' + str(port) + route, data=json.dumps(body).encode(), headers=headers)
    with urllib.request.urlopen(request, timeout=30) as response:
        value = json.load(response)
    assert value.get('errCode') == 0, 'Owned UI account endpoint failed: ' + route + ' code=' + str(value.get('errCode'))
    return value.get('data')
md5 = lambda value: hashlib.md5(value.encode()).hexdigest()
admin = post(settings['ports']['admin'], '/account/login', {'account': credentials['admin'], 'password': md5(credentials['admin']), 'version': '1.0.0-e2ee.qa'})['adminToken']
# Verify downstream user RPCs with read-only calls before any registration mutation.
im_token = post(settings['ports']['im_api'], '/auth/get_admin_token', {'secret': credentials['openim'], 'userID': 'imAdmin'})['token']
deadline = time.monotonic() + 120
while True:
    try:
        post(settings['ports']['chat'], '/user/find/full', {'userIDs': ['xim-qa-readiness-nonexistent']}, admin)
        post(settings['ports']['im_api'], '/user/get_users_info', {'userIDs': ['imAdmin']}, im_token)
        break
    except (AssertionError, OSError):
        if time.monotonic() >= deadline:
            raise
        time.sleep(2)
account = 'qaui' + secrets.token_hex(8)
actor = {'userID': account, 'email': account + '@example.invalid', 'password': secrets.token_hex(24)}
# Record the identity before mutation so a failed response is never blindly retried.
target.write_text(json.dumps({'pending': True, **actor}, indent=2) + '\n')
created = post(settings['ports']['chat'], '/account/register', {
    'deviceID': 'qa-ui-seed-' + secrets.token_hex(8), 'platform': 5, 'autoLogin': False,
    'user': {'userID': account, 'account': account, 'email': actor['email'], 'nickname': 'E2EE UI QA', 'password': md5(actor['password'])},
}, admin)
assert created['userID'] == account
target.write_text(json.dumps({'pending': False, **actor}, indent=2) + '\n')
print('Created one isolated synthetic UI account; actual login remains a product UI action')
