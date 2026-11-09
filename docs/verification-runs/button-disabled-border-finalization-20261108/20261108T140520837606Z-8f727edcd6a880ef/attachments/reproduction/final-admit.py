from pathlib import Path
import json,sys,hashlib,subprocess
root=Path.cwd();sys.path.insert(0,str(root))
from scripts.verification.storage import Child
from scripts.verification.core import source
child=Child.from_environment();snap=json.loads((root/'.local/button-border-20261108/final/snapshot.json').read_text());old=root/snap['run'];assert source(root)['digest']==snap['source_digest'];assert not(old/'seal.json').exists();actual={v.relative_to(old).as_posix():{'sha256':hashlib.sha256(v.read_bytes()).hexdigest(),'size':v.stat().st_size,'mtime_ns':v.stat().st_mtime_ns} for v in old.rglob('*') if v.is_file()};assert actual==snap['files']
result=subprocess.run([sys.executable,'-B','.local/button-border-20261108/current/verify.py',snap['run']],cwd=root,capture_output=True,check=True);verified=json.loads(result.stdout);assert verified['verified'] and verified['source']==snap['source_digest'];child.publish('semantic-readback.json',result.stdout);child.json('admission.json',snap)
