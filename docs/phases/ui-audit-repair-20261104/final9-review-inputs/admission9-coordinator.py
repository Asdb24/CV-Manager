from pathlib import Path
import os,json,sys,time,hashlib
root=Path.cwd();sys.path.insert(0,str(root));os.environ['GIT_OPTIONAL_LOCKS']='0'
from scripts.verification.storage import Coordinator,new_run_id
from scripts.verification.runner import execute,main_checkpoint,close
priv=root/'.local/ui-audit-native-20261104';runtime=json.loads((priv/'runtime.json').read_text());os.environ.update(APP_CONFIG_FILE=runtime['config'],APP_PROFILE='test')
spec=json.loads((priv/'admission9-requirements.json').read_text())
for path,digest in spec['selected_private_runners'].items():assert hashlib.sha256((root/path).read_bytes()).hexdigest()==digest,'PRIVATE_FINALIZATION_PIN_CHANGED'
assert hashlib.sha256((root/spec['original_snapshot']).read_bytes()).hexdigest()==spec['original_snapshot_sha256']
run=Coordinator(root,'ui-audit-repair-metadata-finalization-20261106',new_run_id(),'docs/verification-runs',root/'.local/ui-reference-20261031/baseline-settings.json','ui-repair','.local/ui-audit-native-20261104/admission9-requirements.json')
with (priv/'admission9-current.json').open('x',encoding='utf-8') as f:json.dump({'run':run.folder.relative_to(root).as_posix(),'source':run.source['digest']},f)
print(json.dumps({'run':run.folder.relative_to(root).as_posix(),'source':run.source['digest'],'new_product_tests':0}),flush=True)
for command in spec['commands']:
 end=execute(run,command);print(command['id'],end['exit_code'],end['status'],flush=True);assert end['exit_code']==0 and end['status']=='completed'
print(main_checkpoint(run),flush=True)
while not (priv/'admission9-close.json').exists():time.sleep(.5)
value=json.loads((priv/'admission9-close.json').read_text());assert value['run']==run.folder.relative_to(root).as_posix()
print(close(run,(root/value['report']).read_bytes(),attachments={'review.json':(root/value['review']).read_bytes()}),flush=True)
