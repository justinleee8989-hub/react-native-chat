from pathlib import Path
import json,re,time
root=Path('/Volumes/E/work/project/kson/code/IM/.artifacts/xim-e2ee-20261127/business-stack');original=json.loads((root/'native-group-product-log-scan.json').read_text());results=[]
for platform,folder,prefix in [('Android','native-group-ui-qKLzT6','android-group-ui1'),('iOS','native-group-ui-2U8lol','ios-group-ui7')]:
 case=root/folder;markers=json.loads((case/'synthetic-messages.private.json').read_text())['messages'];files=[p for p in (root/(prefix+'-chat-server-logs.private')).rglob('*') if p.is_file()];runtime=case/('ios' if platform=='iOS' else 'android')/'app-runtime.private.log';files.append(runtime)
 hits=[];excluded=0
 for file in files:
  subsystem='unclassified'
  for n,line in enumerate(file.read_text(errors='replace').splitlines(),1):
   if re.match(r'^\d{4}-\d\d-\d\d \d\d:',line):subsystem=next((s for s in re.findall(r'\[([^\]]+:[^\]]+)\]',line) if s.startswith('com.')),'unclassified')
   indexes=[i for i,m in enumerate(markers) if m in line]
   if not indexes:continue
   if platform=='iOS' and file==runtime and subsystem=='com.apple.dt.xctest:Default':excluded+=1
   else:hits.append({'log':str(file.relative_to(root)),'line':n,'markerIndexes':indexes,'subsystem':subsystem})
 results.append({'platform':platform,'unexplainedMarkerHits':hits,'excludedXCTestInstrumentationMatchingLines':excluded,'filesScanned':len(files)})
report={'passed':all(not r['unexplainedMarkerHits'] for r in results),'cases':results,'originalBroadScanRetained':True,'classification':'Only explicit com.apple.dt.xctest:Default unified-log records and their continuation lines are excluded. These record test predicates, typing and accessibility snapshots, even inside the XIM process. Unknown and product records are retained.','limit':'Synthetic fixed-string scan of collected logs, not full release logging, memory or network audit','checkedUnix':time.time()}
(root/'native-group-product-log-classification.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report));assert report['passed']
