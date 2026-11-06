"""Read-only bounded observations; output is published by the owned Child wrapper."""
from pathlib import Path
import json
from scripts.verification.core import contained, fail, read_json, sha, source


def observe(root, spec):
    for name, digest in spec['selected_private_runners'].items():
        fail('ADMISSION_INPUT_CHANGED', sha(contained(root, name).read_bytes()) == digest)
    old = read_json(contained(root, spec['old_source']))
    current = source(root)
    selected = read_json(contained(root, spec['new_source']))
    fail('CURRENT_SOURCE_CHANGED', current == selected)
    fail('SOURCE_PATHS_CHANGED', set(current['files']) == set(old['files']))
    changed = [n for n in current['files'] if current['files'][n] != old['files'][n]]
    fail('UNOWNED_SOURCE_CHANGE', changed == ['infra/verification/write-exceptions.json'])
    old_guard_path = contained(root, spec['old_guard'])
    fail('ORIGINAL_GUARD_BYTES_CHANGED', sha(old_guard_path.read_bytes()) == old['files'][changed[0]])
    old_guard = read_json(old_guard_path)
    new_guard = read_json(contained(root, changed[0]))
    reasons = read_json(contained(root, spec['reason_corrections']))
    fail('REASON_CORRECTION_COUNT', reasons['count'] == len(reasons['reason_only_corrections']) == 32)
    expected = json.loads(json.dumps(old_guard))
    seen = set()
    for row in reasons['reason_only_corrections']:
        i = row['row']
        fail('DUPLICATE_REASON_ROW', type(i) is int and i not in seen)
        seen.add(i)
        fail('ORIGINAL_REASON_MISMATCH', expected['call_sites'][i]['reason'] == row['before'])
        fail('JUSTIFICATION_NOT_RESTORED', 'Phase01–08' in row['after'] and 'Ã' not in row['after'])
        expected['call_sites'][i]['reason'] = row['after']
    fail('GUARD_PERMISSION_OR_OTHER_FIELD_CHANGED', expected == new_guard)
    snap_path = contained(root, spec['original_snapshot'])
    snapshot = read_json(snap_path)
    original = contained(root, snapshot['run'])
    actual = {p.relative_to(original).as_posix(): {'sha256': sha(p.read_bytes()), 'size': p.stat().st_size, 'mtime_ns': p.stat().st_mtime_ns} for p in original.rglob('*') if p.is_file()}
    fail('ORIGINAL_OBSERVATION_CHANGED', actual == snapshot['files'])
    fail('ORIGINAL_SOURCE_UNBOUND', read_json(original/'run.json')['source'] == old and snapshot['source'] == old['digest'])
    main_path = root/'.local/verification/completions'/original.name/'main-checks.json'
    main = read_json(main_path)
    fail('ORIGINAL_MAIN_NOT_VERIFIED', main.get('main_checks_verified') is True and main['source_digest'] == old['digest'])
    original_spec = read_json(contained(root, read_json(original/'run.json')['requirements_path']))
    fail('ORIGINAL_COMMAND_SET_INVALID', len(original_spec['commands']) == 22)
    ends = []
    for command in original_spec['commands']:
        attempt = original/'commands'/command['id']/'attempt-1'
        start, end = read_json(attempt/'start.json'), read_json(attempt/'end.json')
        fail('ORIGINAL_COMMAND_NOT_SUCCESSFUL', end['exit_code'] == 0 and end['status'] == 'completed' and not end['source_drift'])
        fail('ORIGINAL_COMMAND_SOURCE_MISMATCH', start['source'] == old and end['source'] == old)
        ends.append({'command': command['id'], 'end_sha256': sha((attempt/'end.json').read_bytes())})
    return {'schema': 'cv-ui-metadata-admission/v1', 'old_source': old['digest'], 'current_source': current['digest'], 'changed_paths': changed, 'reason_only_corrections': 32, 'all_other_json_semantic_members_unchanged': True, 'all_other_source_bytes_unchanged': True, 'original_run': snapshot['run'], 'original_files_unchanged': len(actual), 'original_snapshot_sha256': sha(snap_path.read_bytes()), 'original_main_receipt_sha256': sha(main_path.read_bytes()), 'original22_command_ends': ends, 'new_product_test_executions': 0, 'scope': 'Original exact app/test/helper/config observations retained; current delta only32 guard-justification strings. Current guard checks are separate. Not new UI executions or final review/seal.'}

