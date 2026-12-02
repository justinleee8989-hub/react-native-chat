from pathlib import Path
import hashlib, json, os, socket, subprocess, sys, time, urllib.error, urllib.request

os.umask(0o077)
root = Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127/business-stack')
settings = json.loads((root / 'endpoints.json').read_text())
project = settings['project']
assert project == 'xim-e2ee-qa-20261127'
assert Path(settings['ownedRoot']) == root
assert (root / 'build-provenance.json').is_file()
assert (root / 'browser-modules/manifest.json').is_file()
previous = json.loads((root / 'stack-run.json').read_text())
assert previous['success'] and previous['ownedServicesStopped'], 'Review and stop the earlier owned integration run first'
assert (root.parent / 'protected-ui-build-3.json').exists()
assert not (root / 'attachment-loss4-stack-run.json').exists(), 'Preserve earlier UI run evidence'
compose = ['docker', 'compose', '-p', project, '--env-file', str(root / 'qa.env'), '-f', str(root / 'compose.json'), '-f', str(root / 'attachment-override.json')]
configuration = json.loads((root / 'compose.json').read_text())
report = {'project': project, 'startedUnix': time.time(), 'success': False, 'ownedServicesStopped': False}

def ids(all_containers=False):
    return subprocess.check_output(['docker', 'ps', '-aq' if all_containers else '-q', '--filter', 'label=com.docker.compose.project=' + project], text=True).split()

def inspect_owned():
    selected = ids(True)
    if not selected:
        return []
    values = json.loads(subprocess.check_output(['docker', 'inspect', *selected], text=True))
    for container in values:
        labels = container['Config']['Labels']
        assert labels.get('xim.qa.owner') == 'e2ee-20261127'
        assert labels.get('xim.qa.scope') == 'isolated-business-validation'
        assert labels['com.docker.compose.service'] in configuration['services']
        for mount in container['Mounts']:
            if mount['Type'] == 'bind':
                assert Path(mount['Source']).resolve().is_relative_to(root.resolve())
    return values

def run_private(name, command):
    # Compose and SDK service logs may contain synthetic secrets. Keep raw output private.
    with (root / ('attachment-loss4-' + name + '.private.log')).open('x') as stream:
        result = subprocess.run(command, stdout=stream, stderr=subprocess.STDOUT)
    if result.returncode:
        raise RuntimeError('Owned QA command failed: ' + name + ' exit=' + str(result.returncode))

def ready(port, endpoint, body=None, authenticated=False):
    request = urllib.request.Request('http://127.0.0.1:' + str(port) + endpoint,
        data=json.dumps(body).encode() if body is not None else None,
        headers={'Content-Type': 'application/json', 'operationID': 'xim-e2ee-owned-readiness'})
    try:
        with urllib.request.urlopen(request, timeout=3) as response:
            if body is None:
                return response.status == 200
            value = json.load(response)
            return value.get('errCode') == 0 if authenticated else isinstance(value.get('errCode'), int)
    except urllib.error.HTTPError as error:
        if not authenticated and error.code in (400, 401, 403) and body is not None:
            try:
                return isinstance(json.load(error).get('errCode'), int)
            except (ValueError, AttributeError):
                pass
        return False
    except (OSError, ValueError):
        return False

assert not ids(True), 'Refusing to adopt or restart an existing project'
for name, service in configuration['services'].items():
    assert service['labels']['xim.qa.owner'] == 'e2ee-20261127'
    for mount in service.get('volumes', []):
        assert mount['type'] == 'bind' and Path(mount['source']).resolve().is_relative_to(root.resolve())
    for port in service.get('ports', []):
        assert port['host_ip'] == '127.0.0.1'
        kind = socket.SOCK_DGRAM if port.get('protocol') == 'udp' else socket.SOCK_STREAM
        with socket.socket(socket.AF_INET, kind) as probe:
            probe.bind(('127.0.0.1', int(port['published'])))

try:
    print('Starting only owned isolated QA services', flush=True)
    run_private('compose-up', compose + ['up', '-d', '--no-build', '--pull', 'never'])
    inspect_owned()
    credentials = json.loads((root / 'credentials.json').read_text())
    waiting = {
        'minio': (settings['ports']['minio'], '/minio/health/ready', None),
        'chat': (settings['ports']['chat'], '/e2ee/device/find', {}),
        'admin': (settings['ports']['admin'], '/account/login', {'account': credentials['admin'], 'password': hashlib.md5(credentials['admin'].encode()).hexdigest(), 'version': '1.0.0-e2ee.qa'}, True),
        'im': (settings['ports']['im_api'], '/auth/get_admin_token', {'secret': credentials['openim'], 'userID': 'imAdmin'}, True),
    }
    deadline = time.monotonic() + 300
    while waiting and time.monotonic() < deadline:
        for name, probe in list(waiting.items()):
            if ready(*probe):
                del waiting[name]
                print('Owned QA service responded:', name, flush=True)
        if waiting:
            time.sleep(2)
    assert not waiting, 'Owned QA readiness timed out: ' + ','.join(waiting)
    running = inspect_owned()
    report['serviceStates'] = {value['Config']['Labels']['com.docker.compose.service']: value['State']['Status'] for value in running}
    assert set(report['serviceStates']) == set(configuration['services']), 'Owned QA service inventory is incomplete'
    assert all(value == 'running' for value in report['serviceStates'].values()), 'An owned QA service exited during startup'
    # Reuse the earlier owned private bucket and retained database state.
    run_private('seed', ['python3','/private/tmp/xim-e2ee-seed-attachment-loss4.py'])
    run_private('browser-business', ['/Volumes/E/forge/tools/node/bin/node', '/private/tmp/xim-e2ee-business-attachment-loss4.mjs'])
    report['success'] = True
except Exception as error:
    report['failure'] = str(error)[:300]
    print('Owned QA failed:', report['failure'], flush=True)
finally:
    owned = inspect_owned()
    if owned:
        try:
            chat=[c for c in owned if c['Config']['Labels']['com.docker.compose.service']=='openim-chat'][0]
            subprocess.run(['docker','cp',chat['Id']+':/openim-chat/_output/logs',str(root/'attachment-loss4-service-logs.private')],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        except Exception:
            report['serviceFileLogCollectionFailed']=True
        try:
            run_private('compose-logs', compose + ['logs', '--no-color', '--tail', '250'])
        except Exception:
            report['logCollectionFailed'] = True
        try:
            # A log error must never skip cleanup. Preserve all bind data.
            run_private('compose-down', compose + ['down', '--timeout', '25'])
        except Exception:
            report['cleanupFailed'] = True
            report['success'] = False
    report['ownedServicesStopped'] = not ids(True)
    report['finishedUnix'] = time.time()
    (root / 'attachment-loss4-stack-run.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report), flush=True)
    assert report['ownedServicesStopped'], 'Owned QA services remain; do not start another build'
sys.exit(0 if report['success'] else 1)
