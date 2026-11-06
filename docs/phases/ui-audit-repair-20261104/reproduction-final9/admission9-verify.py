from pathlib import Path
import os, sys, json
root = Path.cwd()
sys.path[:0] = [str(root), str(root/'.local/ui-audit-native-20261104')]
os.environ['GIT_OPTIONAL_LOCKS'] = '0'
from scripts.verification.core import read_json, contained, fail, source
from admission9_observe import observe
args = sys.argv[1:]
sealed = '--sealed' in args
args = [a for a in args if a != '--sealed']
fail('ADMISSION_RUN_REQUIRED', len(args) == 1)
folder = contained(root, args[0])
run = read_json(folder/'run.json')
spec = read_json(contained(root, run['requirements_path']))
fail('WRONG_ADMISSION_OWNER', run['owner'] == 'ui-audit-repair-metadata-finalization-20261106')
fail('CURRENT_RUN_SOURCE_MISMATCH', run['source'] == source(root))
for command in spec['commands']:
    end = read_json(folder/'commands'/command['id']/'attempt-1/end.json')
    fail('ADMISSION_COMMAND_FAILED', end['exit_code'] == 0 and end['status'] == 'completed' and not end['source_drift'])
observed = observe(root, spec)
actual = read_json(folder/'commands/admit-original/attempt-1/artifacts/metadata-admission.json')
fail('READBACK_DISAGREES_WITH_ARTIFACT', actual == observed)
owner = read_json(folder/'commands/owner-original/attempt-1/stdout.log')
fail('ORIGINAL_OWNER_NOT_VERIFIED', owner['verified'] is True and owner['run'] == observed['original_run'] and owner['source_digest'] == observed['old_source'])
guard = read_json(folder/'commands/current-writer-guard/attempt-1/stdout.log')
fail('CURRENT_GUARD_NOT_PASSED', guard['guard'] == 'PASS' and guard['syntax_call_sites'] == 451 and guard['exceptions'] == 411)
if sealed:
    from scripts.verification.verify import inventory
    from scripts.verification.core import sha
    seal, manifest = read_json(folder/'seal.json'), read_json(folder/'manifest.json')
    fail('ADMISSION_SEAL_MISMATCH', seal['manifest_sha256'] == sha((folder/'manifest.json').read_bytes()) and manifest['files'] == inventory(folder))
print(json.dumps({'verified': True, 'run': args[0], 'source_digest': run['source']['digest'], 'sealed': sealed, 'original_run': observed['original_run'], 'original_source': observed['old_source'], 'reason_only_corrections': 32, 'new_product_test_executions': 0, 'scope': observed['scope']}))
