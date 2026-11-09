from pathlib import Path
import json,sys,hashlib
root=Path.cwd();sys.path.insert(0,str(root))
from scripts.verification.storage import Child
from scripts.verification.core import source
child=Child.from_environment();snap=json.loads((root/'.local/button-border-20261108/current/original-snapshot.json').read_text());old=root/snap['run'];assert source(root)['digest']==snap['source'];assert not(old/'seal.json').exists()
actual={f.relative_to(old).as_posix():{'sha256':hashlib.sha256(f.read_bytes()).hexdigest(),'size':f.stat().st_size,'mtime_ns':f.stat().st_mtime_ns} for f in old.rglob('*') if f.is_file()};assert actual==snap['files']
for name in ['build-desktop','build-native','build-web','public-web']:
 end=old/'commands'/name/'attempt-1/end.json';data=json.loads(end.read_text());assert data['exit_code']==0 and data['status']=='completed' and not data['source_drift'];assert data['source']['digest']==snap['source'];child.publish(name+'-end.json',end.read_bytes())
web=old/'commands/public-web/attempt-1/artifacts/results.json';data=json.loads(web.read_text());assert len(data['checks'])==6 and not data['errors'] and data['postRequests']==0
child.publish('web-results.json',web.read_bytes());child.json('admission.json',{'source':snap['source'],'run':snap['run'],'snapshot':snap,'new_build_or_web_executions':0,'scope':'Only unchanged builds and actual web route observations admitted; old native transition samples are not accepted.'})
