from pathlib import Path
import json,sys,os,subprocess
root=Path.cwd();sys.path.insert(0,str(root));os.environ['GIT_OPTIONAL_LOCKS']='0'
from scripts.verification.core import read_json,contained,fail,sha,source
args=sys.argv[1:];sealed='--sealed' in args;args=[a for a in args if a!='--sealed'];fail('FINALIZATION_RUN_REQUIRED',len(args)==1)
folder=contained(root,args[0]);run=read_json(folder/'run.json');spec=read_json(contained(root,run['requirements_path']))
fail('WRONG_FINALIZATION_OWNER',run['owner']=='ui-nav-copy-finalization-20261108')
for path,digest in spec['selected_private_runners'].items():fail('PRIVATE_FINALIZATION_CODE_CHANGED',sha(contained(root,path).read_bytes())==digest)
snapshot_path=contained(root,spec['original_snapshot']);fail('ORIGINAL_SNAPSHOT_PIN_CHANGED',sha(snapshot_path.read_bytes())==spec['original_snapshot_sha256']);snapshot=read_json(snapshot_path);original=contained(root,snapshot['run'])
fail('FINALIZATION_SOURCE_CHANGED',source(root)['digest']==snapshot['source']==run['source']['digest'])
fail('ORIGINAL_SEAL_WAS_NOT_CREATED',not(original/'seal.json').exists())
actual={p.relative_to(original).as_posix():{'sha256':sha(p.read_bytes()),'size':p.stat().st_size,'mtime_ns':p.stat().st_mtime_ns} for p in original.rglob('*') if p.is_file()}
fail('ORIGINAL_READBACK_CHANGED',actual==snapshot['files'])
for name in ['generic-original','owner-original','bind-original']:
 attempt=folder/'commands'/name/'attempt-1';end=read_json(attempt/'end.json');fail('FINALIZATION_COMMAND_FAILED',end['exit_code']==0 and end['status']=='completed' and not end['source_drift'])
generic=read_json(folder/'commands/generic-original/attempt-1/stdout.log');owner=read_json(folder/'commands/owner-original/attempt-1/stdout.log');binding=read_json(folder/'commands/bind-original/attempt-1/artifacts/original-binding.json')
expected_generic = next(c for c in spec['commands'] if c['id']=='generic-original')
start_generic=read_json(folder/'commands/generic-original/attempt-1/start.json')
from scripts.verification.core import command_argv, safe_argv
fail('GENERIC_ORIGINAL_COMMAND_UNBOUND', start_generic['argv']==safe_argv(command_argv(expected_generic),root))
fail('GENERIC_ORIGINAL_RUN_UNBOUND', expected_generic['argv'][expected_generic['argv'].index('--run')+1]==snapshot['run'] and '--checkpoint' in expected_generic['argv'])
fail('GENERIC_ORIGINAL_NOT_VERIFIED',generic.get('main_checks_verified') is True and generic['source_digest']==snapshot['source'])
fail('OWNER_ORIGINAL_NOT_VERIFIED',owner.get('verified') is True and owner['source_digest']==snapshot['source'])
fail('ORIGINAL_BINDING_MISMATCH',binding['files']==snapshot['files'] and binding['source']==snapshot['source'] and binding['original_run']==snapshot['run'] and binding['new_product_test_executions']==0)
for name in ['run.json','main-checkpoint-manifest.json','outcome.json','writers-closed.json']:
 fail('ORIGINAL_COPY_CHANGED',(folder/'commands/bind-original/attempt-1/artifacts/original-readbacks'/name).read_bytes()==(original/name).read_bytes())
receipt=root/'.local/verification/completions'/original.name/'main-checks.json';fail('ORIGINAL_MAIN_RECEIPT_CHANGED',sha(receipt.read_bytes())==binding['original_main_receipt_sha256'] and receipt.read_bytes()==(folder/'commands/bind-original/attempt-1/artifacts/original-main-checks.json').read_bytes())
print(json.dumps({'verified':True,'source_digest':snapshot['source'],'run':args[0],'sealed':sealed,'original_run':snapshot['run'],'original_files_unchanged':len(actual),'new_product_test_executions':0,'scope':'Consistency/admission of exactsame-source completedobservations; no newUI/model/releasequalification or historicalPASSrewrite.'}))
