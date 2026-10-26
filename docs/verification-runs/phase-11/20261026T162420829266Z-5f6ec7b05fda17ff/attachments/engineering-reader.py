"""Read-only recomputation of the actual source09 engineering observations."""
from pathlib import Path
import json
import os
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT))
from scripts.phase11_tooling import preserved
from scripts.verification.core import read_json, sha, source
from scripts.verification.results import normalize
from process_creation_readback_01 import verify, observations as process_observations

BASE = Path(__file__).parent
SETTINGS = BASE.parent / 'baseline-settings.json'
CURRENT = 'd8318d4404b0e223df7c951531722489d142e21b499207c462de11b66d5f1c81'
assert source(ROOT)['digest'] == CURRENT
before = preserved(ROOT, 'infra/verification/phase11-inputs.json')
observations = []
runs = [
    ('phase-11-worker-a', '20261025T120914187725Z-6cb15e367c4d8b87', 'candidate-search-first', 'pytest', 66),
    ('phase-11-worker-b', '20261025T121013833362Z-740d2487d8db106e', 'candidate-browser-seventh', 'playwright', 16),
    ('phase-11', '20261026T153816540012Z-6d32b39233e0a1e6', 'native-1280', None, None),
    ('phase-11', '20261026T154709890622Z-c61b24f5c7158d20', 'native-1024', None, None),
    ('phase-11', '20261025T120850823156Z-9f827a8ad6761156', 'current-generated-clients', None, None),
]
for owner, runid, command, framework, count in runs:
    name = f'docs/verification-runs/{owner}/{runid}'
    folder = ROOT / name
    assert verify(ROOT, name, SETTINGS, sealed=True)['source_digest'] == CURRENT
    row = {'run': name, 'manifest_sha256': sha((folder / 'manifest.json').read_bytes()), 'source': CURRENT}
    artifacts = folder / f'commands/{command}/attempt-1/artifacts'
    if framework:
        raw = read_json(artifacts / f'raw/{framework}.json')
        tests = normalize(framework, raw)
        assert len(tests) == count and all(t['status'] == 'passed' for t in tests)
        if framework == 'pytest':
            assert raw['exitstatus'] == 0
        row.update(unique_executed=count, skipped=0)
    elif command.startswith('native-'):
        result = subprocess.run(
            [sys.executable, '-X', 'utf8', '-B', str(BASE / 'read_native_observations_source09_01.py'),
             '--run', name, '--command', command], cwd=ROOT,
            capture_output=True, check=False, timeout=60)
        assert result.returncode == 0, result.stderr.decode('utf8', 'replace')
        row['native'] = json.loads(result.stdout)
    else:
        result = read_json(artifacts / 'client-check-results.json')
        assert result['drift'] == [] and result['scratchRegeneration'] == 'PASS'
        assert len(result['negative']) == 8
        assert all(r['deliberately_stale_result'] == 'REJECTED' for r in result['negative'])
        row['actual_client_regeneration_and_stale_controls'] = 8
    observations.append(row)

nonui = BASE / 'probes/nonui-current-09'
receipt = read_json(nonui / 'receipt.json')
assert receipt['exit'] == 0 and receipt['source'] == CURRENT and receipt['preservation_after']
for name in ['stdout', 'stderr']:
    assert sha((nonui / name).read_bytes()) == receipt[name + '_sha256']
assert receipt['stdout_sha256'] == '4b6593314ac9e22dbdbd52097c989322e913ef83a041a698d72945eaa2d4583e'
output = (nonui / 'stdout').read_text('utf8')
assert '411 passed' in output and 'pass 7' in output and 'skipped 0' in output
rows = [json.loads(line) for line in output.splitlines() if line.startswith('{')]
checks = [r for r in rows if 'check' in r]
assert len(checks) == 8 and all(r['exit'] == 0 for r in checks)
guard = next(r['write_guard'] for r in rows if 'write_guard' in r)
assert guard['guard'] == 'PASS' and guard['syntax_call_sites'] == 376 and guard['exceptions'] == 342
assert next(r['migration_head'] for r in rows if 'migration_head' in r) == '0038_candidate_search'
assert next(r['frozen_files'] for r in rows if 'frozen_files' in r) == 107

recovery = ROOT / 'docs/verification/phase-11/recovery-07/20261024T182246623993Z-481ed4d0685bb5e5'
record = read_json(recovery / 'recovery.json')
original = (recovery / record['recovered_artifact']).read_bytes()
blob = subprocess.check_output(['git', 'cat-file', 'blob', record['git_blob_oid']], cwd=ROOT,
    env={**os.environ, 'GIT_OPTIONAL_LOCKS': '0'}, timeout=30)
assert blob == original and len(original) == 12116
assert sha(original) == record['original_sha256'] == 'aa417233194ee41b108f5c0356a4dba865a8acae1a9fa4977d9aa258f2b3a220'
assert all(sha((ROOT / n).read_bytes()) == h for n, h in record['preserved_historical_inputs'].items())
assert sha((ROOT / 'docs/phases/PHASE_11_REVIEW_SOURCE08_FINDINGS.json').read_bytes()) == '723c9cad38291eb97ad5b937c63b3dc8f6c6f00daa432811059202c2c9db6f05'
after = preserved(ROOT, 'infra/verification/phase11-inputs.json')
assert after['current_source'] == CURRENT
print(json.dumps({
    'schema': 'cv-phase11-main-engineering-readback/v1', 'verified': True,
    'reader_sha256': sha(Path(__file__).read_bytes()), 'source_digest': CURRENT,
    'main_engineering_observations_verified': True, 'observations': observations,
    'process_observer': 'Private explicit CIM creation-time adapter; generic observer failure retained',
    'process_creation_readbacks': process_observations,
    'nonui_receipt_sha256': sha((nonui / 'receipt.json').read_bytes()),
    'foundation_tests': 411, 'node_command_tests': 7,
    'protected_files': 657, 'entry_files': 13208, 'frozen_migrations': 107,
    'recovery_bytes': 12116, 'original_database_operated': False,
    'reviewer_invoked_for_source09': False, 'final_seal_or_delivery_verified': False,
    'scope': 'Read-only current engineering evidence; review and final owner seal not verified in this mode',
    'limits': 'Native expiry captures show an already redacted other row, not a native timed transition; actual transition and held-response coverage belongs to the separate browser16 run. No universal accessibility, original populated-data upgrade, AI or release claim.'
}))
