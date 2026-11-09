from pathlib import Path
import json,sys,os,hashlib,subprocess
root=Path.cwd();sys.path.insert(0,str(root));os.environ['GIT_OPTIONAL_LOCKS']='0'
from scripts.verification.core import source
args=[a for a in sys.argv[1:] if a!='--sealed'];assert len(args)==1;folder=root/args[0];run=json.loads((folder/'run.json').read_text());spec=json.loads((root/run['requirements_path']).read_text());assert source(root)==run['source']
for path,digest in spec['selected_private_runners'].items():assert hashlib.sha256((root/path).read_bytes()).hexdigest()==digest
end=json.loads((folder/'commands/admit/attempt-1/end.json').read_text());assert end['exit_code']==0 and end['status']=='completed' and not end['source_drift']
snap=json.loads((folder/'commands/admit/attempt-1/artifacts/admission.json').read_text());original=root/snap['run'];assert not(original/'seal.json').exists();actual={v.relative_to(original).as_posix():{'sha256':hashlib.sha256(v.read_bytes()).hexdigest(),'size':v.stat().st_size,'mtime_ns':v.stat().st_mtime_ns} for v in original.rglob('*') if v.is_file()};assert actual==snap['files'];assert snap['source_digest']==run['source']['digest']
result=subprocess.run([sys.executable,'-B','.local/button-border-20261108/current/verify.py',snap['run']],cwd=root,capture_output=True,check=True);semantic=json.loads(result.stdout);assert semantic['verified'] is True and semantic['source']==run['source']['digest']
print(json.dumps({'verified':True,'source_digest':run['source']['digest'],'run':args[0],'sealed':'--sealed' in sys.argv[1:],'original_run':snap['run'],'original_files_preserved':len(actual),'new_product_tests':0,'scope':'Independent raw-semantic readback and corrected verifier envelope only; no new UI/model/release qualification.'}))
