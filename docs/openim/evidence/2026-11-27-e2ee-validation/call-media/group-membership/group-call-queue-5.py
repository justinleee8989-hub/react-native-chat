from pathlib import Path
import os,subprocess,json,shutil
repo=Path('/Users/benjiamin/Documents/Codex/2026-11-24/xim-e2ee/work/react-native-chat')
root=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127/business-stack')
env=dict(os.environ);env['PATH']='/Volumes/E/forge/tools/node/bin:'+env['PATH']
def run(label,cwd,args):subprocess.run(['python3','/private/tmp/xim-e2ee-wait-serial.py',label,*args],cwd=cwd,env=env,check=True)
assert json.loads((root/'android-recovery-stack-run.json').read_text())['ownedServicesStopped']
run('group-call-device-ownership-green-2',repo,['node','--test',*[str(p) for p in sorted((repo/'example/features/im/calls').glob('server-controller*.test.mjs'))]])
run('group-call-device-ownership-root-lint-1',repo,['yarn','lint'])
run('group-call-device-ownership-types-1',repo/'example',['yarn','typecheck'])
s=Path('/private/tmp/xim-e2ee-prepare-protected-app-6.py').read_text()
for prefix in ['web-protected-business-ui-','desktop-protected-business-ui-','web-protected-ui-export-','desktop-protected-ui-stage-','protected-ui-build-']:s=s.replace(prefix+'6',prefix+'7')
p=Path('/private/tmp/xim-e2ee-prepare-protected-app-7.py');p.write_text(s)
subprocess.run(['python3',str(p)],env=env,check=True)
a=root/'group-call-attempt-4-before-device-ownership-fix';a.mkdir()
for p in root.glob('group-call-*'):
 if p.is_file():shutil.move(p,a/p.name)
for name in ['group-call-main-ui.mjs','call-desktop-entry.cjs']:shutil.copy2('/private/tmp/xim-e2ee-'+name,a/name)
p=Path('/private/tmp/xim-e2ee-group-call-main-ui.mjs');p.write_text(p.read_text().replace('protected-ui-build-6.json','protected-ui-build-7.json'))
p=Path('/private/tmp/xim-e2ee-call-desktop-entry.cjs');p.write_text(p.read_text().replace('desktop-protected-business-ui-6','desktop-protected-business-ui-7'))
run('business-group-call-stack-5',repo,['python3','/private/tmp/xim-e2ee-run-group-call-stack.py'])
