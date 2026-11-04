"""SAME auditor: exact51-file sealed-publication addendum readback, no mutation."""
import hashlib
import json
import os
import posixpath
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote

OUT=Path(__file__).resolve().parent
ROOT=OUT.parents[3]
sys.path.insert(0,str(ROOT))
os.environ['GIT_OPTIONAL_LOCKS']='0'
from scripts.verification.core import source,baseline
sha=lambda raw:hashlib.sha256(raw).hexdigest()
load=lambda p:json.loads(p.read_bytes())
def git(*args):return subprocess.check_output(['git',*args],cwd=ROOT,env={**os.environ,'GIT_OPTIONAL_LOCKS':'0'})
def snapshot():
    return {'source_digest':source(ROOT)['digest'],'head':git('rev-parse','HEAD').decode().strip(),
      'index_sha256':sha((ROOT/'.git/index').read_bytes()),
      'staged_entries_sha256':sha(git('ls-files','--stage','-z')),
      'index_debug_sha256':sha(git('ls-files','--debug'))}
before=snapshot()
main=ROOT/'.local/ui-reference-20261101/main'
manifest_path=main/'DELIVERY_ADDENDUM_01.json'
manifest=load(manifest_path)
assert sha(manifest_path.read_bytes())=='aff637d158b506df3ab9c9744df4f50374e800d73bd5f4fd99f2393cbcc8a282'
assert manifest['source_digest']==before['source_digest']=='6507049cf272dd99d5db5f804425ff47ccb9d0f33cd1b3aa744b27d1e82eb50c'
assert len(manifest['files'])==51 and manifest['no_product_changes'] is True
tree='6a2ccf7a4a1f34a5061fe4dcfeb1f1040033caa2'
base='b2d05176f5ec7d196faa68d0df7b0f720e2aac79'
assert manifest['base_tree']==base
payload=ROOT/manifest['payload_folder']
blobs={}
for entry in git('ls-tree','-r','-z',tree).split(b'\0'):
    if entry:
        head,name=entry.split(b'\t',1)
        blobs[name.decode()]=head.split()[2].decode()
diff=set(git('diff','--name-only','-z',base,tree,'--').decode().rstrip('\0').split('\0'))
expected={row['path'] for row in manifest['files']}
assert diff==expected,{'extra':sorted(diff-expected),'missing':sorted(expected-diff)}
issues=[]
for row in manifest['files']:
    path=row['path']
    assert path.startswith('docs/phases/'),'NON_METADATA_DELTA'
    raw=(payload/path).read_bytes()
    if len(raw)!=row['bytes'] or sha(raw)!=row['sha256']:
        issues.append({'path':path,'issue':'PAYLOAD_HASH_MISMATCH'})
    if raw!=(ROOT/path).read_bytes():issues.append({'path':path,'issue':'WORKSPACE_MISMATCH'})
    blob=hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()
    if blobs.get(path)!=blob:issues.append({'path':path,'issue':'TREE_BLOB_MISMATCH'})
payload_files={p.relative_to(payload).as_posix() for p in payload.rglob('*') if p.is_file()}
assert payload_files==expected
broken=[]
for row in manifest['files']:
    if not row['path'].endswith('.md'):continue
    for value in re.findall(r'\]\(([^)]+)\)',(payload/row['path']).read_text(encoding='utf-8-sig')):
        target=unquote(value.split('#')[0]).strip('<>')
        if not target or re.match(r'[a-zA-Z]+:',target):continue
        resolved=posixpath.normpath(posixpath.join(posixpath.dirname(row['path']),target))
        if resolved not in blobs and not any(p.startswith(resolved.rstrip('/')+'/') for p in blobs):
            broken.append({'path':row['path'],'target':target})

run=ROOT/manifest['seal_run']
sealed_manifest=load(run/'manifest.json')
sealed_file_bad=[]
for name,row in sealed_manifest['files'].items():
    p=run/name
    if not p.is_file() or sha(p.read_bytes())!=row['sha256'] or p.stat().st_size!=row['size']:
        sealed_file_bad.append(name)
seal=load(run/'seal.json')
manifest_sha=sha((run/'manifest.json').read_bytes())
assert seal['manifest_sha256']==manifest_sha and seal['outcome']=='PASS'
completion=ROOT/'.local/verification/completions'/run.name
pre=load(completion/'preseal.json');post=load(completion/'sealed.json')
assert pre['verified'] and not pre['sealed'] and post['verified'] and post['sealed']
assert pre['outcome']==post['outcome']=='PASS'
assert pre['source_digest']==post['source_digest']==before['source_digest']
assert pre['manifest_sha256']==post['manifest_sha256']==manifest_sha
assert seal['preseal_verifier_output_sha256']==sha((completion/'preseal.json').read_bytes())
assert pre['accounting']['groups'][0]['unique_tests']==398
assert pre['accounting']['groups'][0]['unique_final_statuses']=={'failed':0,'passed':398,'skipped':0,'xfailed':0,'xpassed':0}
published=ROOT/'docs/phases/ui-reference-role-access-20261101/main/final-seal-20261104'
provenance=load(published/'PROVENANCE.json')
provenance_bad=[]
for row in provenance:
    name=row['path']
    # Publication writer records destination relative to its own folder.
    destination=published/name
    if not destination.is_file():destination=ROOT/name
    original=ROOT/row['original_local_context']
    if not destination.is_file() or sha(destination.read_bytes())!=row['sha256']:
        provenance_bad.append({'path':name,'issue':'COPY'})
    if not original.is_file() or sha(original.read_bytes())!=row['original_sha256']:
        provenance_bad.append({'path':name,'issue':'ORIGINAL'})
commands={}
for folder in (run/'commands').iterdir():
    end=load(folder/'attempt-1/end.json')
    commands[folder.name]={k:end[k] for k in ['exit_code','status','source_drift','process_tree_exited']}
    assert end['exit_code']==0 and not end['source_drift'] and end['process_tree_exited']
assert load(run/'outcome.json')['outcome']=='PASS'
original_own=ROOT/'.local/ui-reference-20261101/additional-audit/recheck-02/audit.json'
attached_own=run/'attachments/additional-user-requested-audit.json'
assert attached_own.read_bytes()==original_own.read_bytes()
assert sha(attached_own.read_bytes())=='10578e01f1a1b4b0b340329e72dc0ae5f06a6c4950d1c13a25749b6faae3486e'
publication=load(published/'PUBLICATION.json')
assert publication['original_manifest_sha256']==manifest_sha and publication['engineering_seal']=='PASS'
assert publication['private_delivery']=='PENDING_SEPARATE_EXACT_TREE_REVIEW_AND_REMOTE_READBACK'
preservation=baseline(ROOT,ROOT/'.local/ui-reference-20261031/baseline-settings.json')
after=snapshot()
assert before==after,'SOURCE_OR_GIT_DRIFT'
result={'auditor_uuid':'3bf71e74-7a65-4fcd-9577-a0de6ab69870','observed_at':datetime.now(timezone.utc).isoformat(),
 'source_digest':before['source_digest'],'addendum_manifest_sha256':sha(manifest_path.read_bytes()),
 'addendum_files':51,'addendum_tree':tree,'base_tree':base,'base_candidate_manifest_sha256':manifest['base_candidate_manifest_sha256'],
 'file_integrity_issues':issues,'internal_markdown_broken_links':broken,'exact_tree_delta':True,
 'seal_run':manifest['seal_run'],'sealed_manifest_sha256':manifest_sha,
 'sealed_manifest_file_count':len(sealed_manifest['files']),'sealed_file_mismatches':sealed_file_bad,
 'separate_preseal':pre,'separate_postseal':post,'commands':commands,
 'copy_provenance_count':len(provenance),'copy_provenance_issues':provenance_bad,
 'own_actual_review_attached_unchanged':True,'publication':publication,
 'baseline':preservation,'before':before,'after':after,'metadata_paths':sorted(expected),
 'approval_scope':'Exact51-file addendum SHA/tree only; unchanged previously approved candidate05 content remains approved. No future bytes or actual Git delivery status approved.',
 'pending_delivery':'NOT_COMMITTED_NOT_PUSHED as of supplied C1 manifest; this auditor does not commit or push.'}
with (OUT/'sealed-addendum-verification.json').open('x',encoding='utf-8') as stream:json.dump(result,stream,indent=2,ensure_ascii=False)
print(json.dumps({k:v for k,v in result.items() if k not in ['separate_preseal','separate_postseal','publication','metadata_paths']},ensure_ascii=True))
