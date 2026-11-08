from pathlib import Path
import json,hashlib,sys,os
root=Path.cwd();sys.path.insert(0,str(root));os.environ['GIT_OPTIONAL_LOCKS']='0'
from scripts.verification.storage import Child
from scripts.verification.core import source,sha,read_json,contained,fail,SECRET
child=Child.from_environment();snapshot=read_json(root/'.local/nav-overview-20261107/copy-final-original-snapshot.json');original=contained(root,snapshot['run'])
fail('SOURCE_DIFFERENT_FROM_ORIGINAL',source(root)['digest']==snapshot['source'])
fail('ORIGINAL_WAS_NOT_SEALED',not(original/'seal.json').exists())
def inventory():
 return {p.relative_to(original).as_posix():{'sha256':sha(p.read_bytes()),'size':p.stat().st_size,'mtime_ns':p.stat().st_mtime_ns} for p in original.rglob('*') if p.is_file()}
fail('ORIGINAL_SNAPSHOT_CHANGED',inventory()==snapshot['files'])
receipt=root/'.local/verification/completions'/original.name/'main-checks.json';main=read_json(receipt)
fail('ORIGINAL_MAIN_NOT_VERIFIED',main.get('main_checks_verified') is True and main['source_digest']==snapshot['source'])
for name in ['run.json','main-checkpoint-manifest.json','outcome.json','writers-closed.json']:
 child.publish('original-readbacks/'+name,(original/name).read_bytes())
child.publish('original-main-checks.json',receipt.read_bytes())
child.json('original-binding.json',{'schema':'cv-ui-original-admission/v1','original_run':snapshot['run'],'source':snapshot['source'],'snapshot_sha256':sha((root/'.local/nav-overview-20261107/copy-final-original-snapshot.json').read_bytes()),'files':snapshot['files'],'original_main_receipt_sha256':sha(receipt.read_bytes()),'original_main_verified':True,'new_product_test_executions':0,'scope':'New recovery record admits unchanged actual observations after originalcreatorlost; nooldreceipt/review/seal rewritten.'})
