"""Independent read-only committed-export outcome, import and exact Git-tree checks."""
from pathlib import Path
import argparse
import hashlib
import json
import os
import socket
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT))
from scripts.verification.core import read_json, sha
from scripts.verification.results import normalize
from process_creation_readback_01 import verify, observations

parser = argparse.ArgumentParser()
parser.add_argument('--run', required=True)
parser.add_argument('--sealed', action='store_true')
args = parser.parse_args()
BASE = Path(__file__).parent
folder = ROOT / args.run
run = read_json(folder / 'run.json')
spec = read_json(ROOT / run['requirements_path'])
assert all(sha((ROOT / name).read_bytes()) == digest for name, digest in spec['private_input_sha256'].items())
checked = verify(ROOT, args.run, BASE.parent / 'baseline-settings.json', sealed=args.sealed)
artifacts = folder / 'commands/committed-export/attempt-1/artifacts'
receipt = read_json(artifacts / 'committed-export-receipt.json')
isolated_path = artifacts / 'isolated-imports-and-test-lifecycles.json'
isolated = read_json(isolated_path)
assert sha(isolated_path.read_bytes()) == receipt['isolated_report_sha256']
assert receipt['committed_tree_claimed'] is True and receipt['commit'] == spec['candidate_commit']
assert receipt['exit'] == 0 and receipt['port'] == 63223
assert receipt['original_database_operated'] is False
assert [r['mode'] for r in receipt['commands']] == ['start', 'test', 'stop']
assert all(r['exit'] == 0 for r in receipt['commands'])
assert isolated['isolated_interpreter'] and isolated['workspace_import_leak'] is False
assert isolated['exit'] == 0 and all(r['outcome'] == 'passed' for r in isolated['reports'])
assert isolated['collected'] and len(isolated['collected']) == len(set(isolated['collected']))
assert all(r['id'] in isolated['collected'] and r['when'] in {'setup','call','teardown'} for r in isolated['reports'])
for test_id in isolated['collected']:
    phases = [r['when'] for r in isolated['reports'] if r['id'] == test_id]
    assert sorted(phases) == ['call','setup','teardown'], 'ISOLATED_LIFECYCLE_NOT_EXACT'

calls = [r['id'] for r in isolated['reports'] if r['when'] == 'call']
assert calls and len(calls) == len(set(calls)) and sorted(calls) == sorted(isolated['collected'])
raw = read_json(artifacts / 'raw/pytest.json')
tests = normalize('pytest', raw)
assert raw['exitstatus'] == 0 and tests and all(r['status'] == 'passed' for r in tests)
assert sorted(r['test_id'] if 'test_id' in r else r['id'] for r in tests) == sorted(calls)
assert set(spec['expected_candidate_case_ids']) <= set(calls)
assert sorted((r['id'],r['when'],r['outcome']) for r in isolated['reports']) == sorted(
    (r['nodeid'],r['when'],r['outcome']) for r in raw['reports']), 'RAW_ISOLATED_LIFECYCLE_MISMATCH'
assert receipt['operator_configuration_input_sha256'] == spec['private_input_sha256'][spec['operator_configuration_input']]

manifest_path = ROOT / spec['delivery_manifest']
assert sha(manifest_path.read_bytes()) == receipt['tree_manifest_sha256']
manifest = read_json(manifest_path)
environment = {**os.environ, 'GIT_OPTIONAL_LOCKS': '0'}

def git(*argv):
    return subprocess.check_output(['git', *argv], cwd=ROOT, env=environment, timeout=60)

assert git('rev-parse', receipt['commit'] + '^{tree}').decode().strip() == receipt['git_tree']
assert git('rev-parse', receipt['commit'] + '^').decode().strip() == manifest['parent']
export = Path(isolated['root']).resolve()
assert export.is_relative_to(BASE.resolve())
objects = {}
for item in git('ls-tree', '-r', '-z', receipt['commit']).split(b'\0'):
    if item:
        meta, name = item.split(b'\t', 1)
        mode, kind, oid = meta.decode().split()
        name = name.decode('utf8')
        assert kind == 'blob' and mode in {'100644', '100755'}
        path = (export / name).resolve()
        assert path.is_relative_to(export) and not path.is_symlink()
        data = path.read_bytes()
        assert hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest() == oid
        objects[name] = sha(data)
assert len(objects) == receipt['exported_blobs_checked']
assert all(objects[row['path']] == row['sha256'] for row in manifest['files'])
for name, relative in isolated['project_imports'].items():
    assert relative in objects, name + ':IMPORT_NOT_FROM_COMMITTED_SOURCE'
assert isolated['project_imports']
with socket.socket() as probe:
    probe.settimeout(1)
    assert probe.connect_ex(('127.0.0.1', 63223)) != 0, 'EXPORT_DATABASE_LISTENER_REMAINS'
print(json.dumps({'verified': True, 'run': args.run, 'sealed': args.sealed,
    'source_digest': checked['source_digest'], 'commit': receipt['commit'], 'tree': receipt['git_tree'],
    'executed': len(calls), 'skipped': 0, 'candidate_case_ids_verified': len(spec['expected_candidate_case_ids']),
    'project_imports': len(isolated['project_imports']), 'committed_blobs_rehashed': len(objects),
    'database_listener_after_cleanup': False, 'process_creation_readbacks': observations,
    'scope': 'Exact committed-export execution and bounded import/cleanup/readback; private push/final phase gate separate'}))
