import hashlib
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

out=Path(__file__).resolve().parent
root=out.parents[3]
sys.path.insert(0,str(root))
os.environ['GIT_OPTIONAL_LOCKS']='0'
from scripts.verification.core import baseline

sha=lambda raw:hashlib.sha256(raw).hexdigest()
load=lambda p:json.loads(p.read_bytes())
main=root/'.local/ui-reference-20261101/main'
incident=main/'index-stat-refresh-incident-03'
original=(incident/'original.index').read_bytes()
observed=(incident/'observed.index').read_bytes()
current=(root/'.git/index').read_bytes()
entries_equal=(incident/'staged_entries.original.bin').read_bytes()==(incident/'staged_entries.observed.bin').read_bytes()
flags_equal=(incident/'entry_flags.original.bin').read_bytes()==(incident/'entry_flags.observed.bin').read_bytes()
left=re.findall(rb'flags: ([0-9a-fA-F]+)',(incident/'original.debug.bin').read_bytes())
right=re.findall(rb'flags: ([0-9a-fA-F]+)',(incident/'observed.debug.bin').read_bytes())
assert entries_equal and flags_equal and left==right and len(left)==1634
assert current==original
preservation=baseline(root,root/'.local/ui-reference-20261031/baseline-settings.json')
m04=load(main/'CANDIDATE_REVIEW_04.json')
m05=load(main/'CANDIDATE_REVIEW_05.json')
d04={r['path']:r for r in m04['files']}
d05={r['path']:r for r in m05['files']}
different=[p for p in sorted(set(d04)|set(d05)) if d04.get(p)!=d05.get(p)]
assert different==['apps/desktop/src-tauri/tauri.conf.json']
result={'auditor_uuid':'3bf71e74-7a65-4fcd-9577-a0de6ab69870','observed_at':datetime.now(timezone.utc).isoformat(),
 'incident03':{'original_index_sha256':sha(original),'observed_index_sha256':sha(observed),
 'current_index_equals_original_bytes':current==original,'staged_entries_equal':entries_equal,
 '-v_flags_equal':flags_equal,'debug_flag_count':len(left),'all_debug_flags_equal':left==right,
 'cause':'UNASSIGNED; no caller attribution made by auditor',
 'main_before_record_sha256':sha((incident/'before-restoration.json').read_bytes()),
 'main_restoration_record_sha256':sha((incident/'restoration.json').read_bytes()),
 'main_before_record':load(incident/'before-restoration.json'),
 'main_restoration_record':load(incident/'restoration.json'),
 'auditor_action':'Read saved index variants and current original bytes only; no restoration/index/Git mutation'},
 'baseline':preservation,'candidate04_to_05_exact_manifest_delta':different,
 'candidate04_to_05_config_only':True,
 'candidate05_required_config':load(root/m05['candidate']/'apps/desktop/src-tauri/tauri.conf.json')['bundle'],
 'no_historical_evidence_refresh':True,
}
for name in ['candidate-checks-03','candidate-quality-check-02','candidate-node-checks-01']:
    path=main/name/'result.json'
    if path.is_file(): result[name]={'record':load(path),'sha256':sha(path.read_bytes())}
with (out/'incident-and-closure-verification.json').open('x',encoding='utf-8') as stream:json.dump(result,stream,indent=2,ensure_ascii=False)
print(json.dumps({k:v for k,v in result.items() if k!='incident03'},ensure_ascii=True))
