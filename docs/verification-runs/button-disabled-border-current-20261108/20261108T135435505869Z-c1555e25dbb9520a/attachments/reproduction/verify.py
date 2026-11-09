from pathlib import Path
import json,sys,os,hashlib,subprocess
root=Path.cwd();sys.path.insert(0,str(root));os.environ['GIT_OPTIONAL_LOCKS']='0'
from scripts.verification.core import source
args=[a for a in sys.argv[1:] if a!='--sealed'];assert len(args)==1;folder=root/args[0];run=json.loads((folder/'run.json').read_text());spec=json.loads((root/run['requirements_path']).read_text());assert source(root)==run['source']
for name,digest in spec['selected_private_runners'].items():assert hashlib.sha256((root/name).read_bytes()).hexdigest()==digest
for command in spec['commands']:
 end=json.loads((folder/'commands'/command['id']/'attempt-1/end.json').read_text());assert end['exit_code']==0 and end['status']=='completed' and not end['source_drift']
admit=folder/'commands/admit/attempt-1/artifacts';binding=json.loads((admit/'admission.json').read_text());old=root/binding['run'];assert not(old/'seal.json').exists();assert binding['source']==run['source']['digest'];actual={f.relative_to(old).as_posix():{'sha256':hashlib.sha256(f.read_bytes()).hexdigest(),'size':f.stat().st_size,'mtime_ns':f.stat().st_mtime_ns} for f in old.rglob('*') if f.is_file()};assert actual==binding['snapshot']['files']
for name in ['build-desktop','build-native','build-web','public-web']:assert (admit/(name+'-end.json')).read_bytes()==(old/'commands'/name/'attempt-1/end.json').read_bytes()
for name in ['native-large','native-small']:
 result=json.loads((folder/'commands'/name/'attempt-1/artifacts/results.json').read_text());assert len(result['checks'])==4 and not result['errors'] and result['postRequests']==0;assert len({r['id'] for r in result['checks']})==4
 row=result['checks'][0];assert row['before']['borderStyle']=='dashed' and row['after']['borderStyle']=='solid' and row['after']['borderColor']=='rgba(0, 0, 0, 0)'
 for prop in ['width','height','x','y','background','color','cursor','opacity','disabled','ariaDisabled','borderWidth']:assert row['before'][prop]==row['after'][prop]
 assert result['checks'][2]['style']['outlineStyle']=='solid' and float(result['checks'][2]['style']['outlineWidth'].replace('px',''))>=2
web=json.loads((admit/'web-results.json').read_text());assert len(web['checks'])==6 and not web['errors'] and web['postRequests']==0;assert (admit/'web-results.json').read_bytes()==(old/'commands/public-web/attempt-1/artifacts/results.json').read_bytes()
for row in web['checks']:
 assert row['styles']
 for s in row['styles']:assert s['disabled'] and s['borderStyle']=='solid' and s['borderColor']=='rgba(0, 0, 0, 0)'
entry=json.loads((root/'.local/button-border-20261108/entry.json').read_text());assert hashlib.sha256((root/'.git/index').read_bytes()).hexdigest()==entry['root_index_sha256'];assert subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()==entry['root_head'];assert all(hashlib.sha256((root/name).read_bytes()).hexdigest()==digest for name,digest in entry['migration_files'].items());diff={k for k in set(entry['previous_source']['files'])|set(run['source']['files']) if entry['previous_source']['files'].get(k)!=run['source']['files'].get(k)};assert diff=={'packages/ui/src/reference/refinement.css'}
print(json.dumps({'verified':True,'source':run['source']['digest'],'fresh_native_observations_each':4,'admitted_website_observations':6,'admitted_builds':3,'root_preservation':True,'scope':'Settled disabled-border/geometry and actual keyboard focus; no auth/model/release qualification.'}))
