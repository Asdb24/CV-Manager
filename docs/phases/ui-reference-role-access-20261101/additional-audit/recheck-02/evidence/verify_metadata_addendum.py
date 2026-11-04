import hashlib
import json
from pathlib import Path

out=Path(__file__).resolve().parent
root=out.parents[3]
folder=root/'docs/phases/ui-reference-role-access-20261101/main/final-review-20261104'
sha=lambda raw:hashlib.sha256(raw).hexdigest()
load=lambda path:json.loads(path.read_bytes())
expected={'MAIN_SELF_REVIEW.md','LIMITS.md','PROVENANCE.json','candidate-closure-readback.json','candidate-tree.json','index-incident03-restoration.json','main-checks-verifier.json','main-checkpoint-outcome.json'}
files={p.name:{'bytes':p.stat().st_size,'sha256':sha(p.read_bytes())} for p in folder.iterdir() if p.is_file()}
assert set(files)==expected,'UNREVIEWED_METADATA_PATH'
provenance=load(folder/'PROVENANCE.json')
for row in provenance:
    assert files[row['path']]['sha256']==row['sha256']
    assert sha((root/row['original_local_context']).read_bytes())==row['original_sha256']
verifier=load(folder/'main-checks-verifier.json')
assert verifier['main_checks_verified'] is True and verifier['source_digest']=='6507049cf272dd99d5db5f804425ff47ccb9d0f33cd1b3aa744b27d1e82eb50c'
assert verifier['accounting']['groups'][0]['unique_final_statuses']=={'failed':0,'passed':398,'skipped':0,'xfailed':0,'xpassed':0}
assert load(folder/'main-checkpoint-outcome.json')['outcome']=='PASS'
run=root/'docs/verification-runs/ui-role-access-20261101/20261104T021930648239Z-de0c1a54d1605df7'
checkpoint=load(run/'main-checkpoint-manifest.json')
bad=[p for p,row in checkpoint['files'].items() if sha((run/p).read_bytes())!=row['sha256'] or (run/p).stat().st_size!=row['size']]
assert not bad
trees=load(folder/'candidate-tree.json')
assert trees['tree']=='b2d05176f5ec7d196faa68d0df7b0f720e2aac79' and trees['candidate_manifest_sha256']=='307702ceca5e80ed1aff48532a3a4c2d29bcb86ab83992641963d0dfcf0f7419'
assert load(folder/'candidate-closure-readback.json')['candidate_manifest_sha256']==trees['candidate_manifest_sha256']
old=root/'.local/ui-reference-20261101/main/index-stat-refresh-incident-02/observed.index'
new=root/'.local/ui-reference-20261101/main/index-stat-refresh-incident-03/observed.index'
assert old.read_bytes()==new.read_bytes()
manifest={str((folder/name).relative_to(root)).replace('\\','/'):row['sha256'] for name,row in sorted(files.items())}
identity=(json.dumps(manifest,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode()
result={'schema':'additional-audit-approved-metadata/v1','auditor_uuid':'3bf71e74-7a65-4fcd-9577-a0de6ab69870',
 'files':files,'folder':folder.relative_to(root).as_posix(),'path_to_sha256':manifest,
 'canonical_manifest_sha256':sha(identity),'canonical_algorithm':'sha256(UTF-8 json.dumps(path_to_sha256, ensure_ascii=False, sort_keys=True, indent=2) + newline)',
 'metadata_count':8,'provenance_rows_verified':len(provenance),'current_main_checkpoint_manifest_files_verified':len(checkpoint['files']),
 'main_checks_verified':True,'actual_main_unit_count':398,'incident03_matches_saved02_raw_bytes':True,
 'review_decision':'APPROVED_EXACT_EIGHT_METADATA_FILES_ONLY','future_bytes_approved':False,
 'scope':'Review supplements and dated main-checkpoint proof; no final seal/phase/delivery claim. Additional final audit outputs are separately dated.'}
with (out/'metadata-addendum-review.json').open('x',encoding='utf-8') as stream:json.dump(result,stream,indent=2,ensure_ascii=False)
print(json.dumps({k:v for k,v in result.items() if k not in ['files','path_to_sha256']},ensure_ascii=True))
