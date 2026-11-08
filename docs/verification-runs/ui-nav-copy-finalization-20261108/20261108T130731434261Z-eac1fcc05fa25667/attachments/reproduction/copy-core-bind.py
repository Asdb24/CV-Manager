from pathlib import Path
import json,sys,hashlib
root=Path.cwd();sys.path.insert(0,str(root))
from scripts.verification.storage import Child
from scripts.verification.core import read_json,source,sha
child=Child.from_environment();s=read_json(root/'.local/nav-overview-20261107/copy-core-snapshot.json');folder=root/s['run'];run=read_json(folder/'run.json');assert source(root)==run['source'];assert not(folder/'seal.json').exists()
actual={p.relative_to(folder).as_posix():{'sha256':sha(p.read_bytes()),'size':p.stat().st_size,'mtime_ns':p.stat().st_mtime_ns} for p in folder.rglob('*') if p.is_file()};assert actual==s['files']
spec=read_json(root/run['requirements_path']);ids=[c['id'] for c in spec['commands'] if c['id']!='copy-runtime'];assert len(ids)==13
for name in ids:
 p=folder/'commands'/name/'attempt-1';end=read_json(p/'end.json');assert end['exit_code']==0 and end['status']=='completed' and not end['source_drift'] and end['source']==run['source'];child.publish('core-readbacks/'+name+'-end.json',(p/'end.json').read_bytes())
failed=read_json(folder/'commands/copy-runtime/attempt-1/end.json');assert failed['exit_code']!=0
child.json('core-binding.json',{'source':s['source'],'original_run':s['run'],'files':s['files'],'admitted_commands':ids,'new_core_executions':0,'original_copy_failure_preserved':True})