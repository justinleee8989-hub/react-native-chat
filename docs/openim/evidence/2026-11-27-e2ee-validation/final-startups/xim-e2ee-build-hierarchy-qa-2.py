from pathlib import Path
import hashlib, json, os, subprocess, tempfile, zipfile
os.umask(0o077)
base = Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127')
source = base / 'android-hierarchy-source-2'
output = base / 'android-hierarchy-apk-2'
assert not output.exists(), 'Preserve previous QA APK build evidence'
output.mkdir()
sdk = Path('/Volumes/E/forge/tools/android-sdk')
build = sdk / 'build-tools/36.0.0'
jdk = Path('/Volumes/E/forge/tools/jdk/Contents/Home/bin')
android = sdk / 'platforms/android-36/android.jar'
classes = output / 'classes'; classes.mkdir()
dex = output / 'dex'; dex.mkdir()
def run(args):
    subprocess.run([str(value) for value in args], check=True)
run([jdk/'javac', '-encoding', 'UTF-8', '-source', '8', '-target', '8', '-classpath', android, '-d', classes, source/'Snapshot.java'])
env = dict(os.environ, JAVA_HOME=str(jdk.parent))
subprocess.run([str(build/'d8'), '--lib', str(android), '--min-api', '26', '--output', str(dex), *map(str, classes.rglob('*.class'))], env=env, check=True)
unsigned = output / 'unsigned.apk'
run([build/'aapt2', 'link', '-I', android, '--manifest', source/'AndroidManifest.xml', '-o', unsigned])
with zipfile.ZipFile(unsigned, 'a') as archive:
    archive.write(dex/'classes.dex', 'classes.dex')
aligned = output / 'aligned.apk'
run([build/'zipalign', '-p', '4', unsigned, aligned])
key = output / 'owned-qa.keystore'
import shutil
shutil.copy2(base/'android-hierarchy-apk/owned-qa.keystore',key)
apk = output / 'XIM-owned-hierarchy-QA.apk'
subprocess.run([str(build/'apksigner'), 'sign', '--ks', str(key), '--ks-pass', 'pass:owned-synthetic-qa', '--key-pass', 'pass:owned-synthetic-qa', '--out', str(apk), str(aligned)], env=env, check=True)
subprocess.run([str(build/'apksigner'), 'verify', str(apk)], env=env, check=True)
report = {'purpose': 'Owned emulator hierarchy capture only; never distribution', 'package': 'ac.xim.qa.snapshot', 'apk': str(apk), 'sha256': hashlib.sha256(apk.read_bytes()).hexdigest(), 'sources': {p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in source.iterdir() if p.is_file()}}
(output/'artifact.json').write_text(json.dumps(report, indent=2)+'\n')
print('Built isolated read-only hierarchy QA APK; actual emulator acceptance remains required')
