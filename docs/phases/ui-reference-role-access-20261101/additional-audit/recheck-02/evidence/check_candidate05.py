"""Read-only candidate review. Run only with main-supplied exact manifest and tree."""
import hashlib
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote

out = Path(__file__).resolve().parent
root = out.parents[3]
sys.path.insert(0,str(root))
os.environ['GIT_OPTIONAL_LOCKS']='0'
from scripts.verification.core import source

manifest_path = root / sys.argv[1]
expected_manifest_sha256 = sys.argv[2]
tree = sys.argv[3]
sha = lambda raw: hashlib.sha256(raw).hexdigest()
assert sha(manifest_path.read_bytes()) == expected_manifest_sha256, 'EXACT_CANDIDATE_MANIFEST_MISMATCH'
assert re.fullmatch('[a-f0-9]{40}',tree), 'TREE_REQUIRED'
manifest = json.loads(manifest_path.read_bytes())
candidate = root / manifest['candidate']
def git(*args):
    return subprocess.check_output(['git',*args],cwd=root,env={**os.environ,'GIT_OPTIONAL_LOCKS':'0'})
blobs={}
for entry in git('ls-tree','-r','-z',tree).split(b'\0'):
    if entry:
        header,name=entry.split(b'\t',1)
        blobs[name.decode()] = header.split()[2].decode()
diff_paths=set(git('diff','--name-only','-z',manifest['base_parent'],tree,'--').decode().rstrip('\0').split('\0'))-{''}
expected_paths={r['path'] for r in manifest['files']}
issues=[]
for row in manifest['files']:
    path=candidate/row['path']
    if row['kind']=='delete':
        if path.exists() or row['path'] in blobs:issues.append({'path':row['path'],'issue':'DELETE_STILL_PRESENT'})
        continue
    if not path.is_file():
        issues.append({'path':row['path'],'issue':'EXPORT_MISSING'});continue
    raw=path.read_bytes()
    if len(raw)!=row['bytes'] or sha(raw)!=row['sha256']:
        issues.append({'path':row['path'],'issue':'EXPORT_MANIFEST_MISMATCH'})
    blob=hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()
    if blobs.get(row['path'])!=blob:issues.append({'path':row['path'],'issue':'TREE_BLOB_MISMATCH'})
    original=root/row['path']
    if not row['projection'] and (not original.is_file() or original.read_bytes()!=raw):
        issues.append({'path':row['path'],'issue':'CURRENT_SOURCE_MISMATCH'})
packet=candidate/'docs/phases/ui-reference-role-access-20261101'
broken=[]
for path in packet.rglob('*.md'):
    for value in re.findall(r'\]\(([^)]+)\)',path.read_text(encoding='utf-8-sig')):
        target=unquote(value.split('#')[0]).strip('<>')
        if target and not re.match(r'[a-zA-Z]+:',target) and not (path.parent/target).exists():
            broken.append({'path':path.relative_to(candidate).as_posix(),'target':target})
required=[
 'apps/desktop/src/candidates/workspace.tsx','apps/desktop/src/accounts/workspace.tsx',
 'packages/foundation/src/cv_foundation/database.py','tests/python/test_readiness_authority.py',
 'tests/ui/candidate-duplicate-refresh.fixture.tsx','tests/ui/candidate-duplicate-refresh.spec.ts',
 'tests/ui/staff-accounts.spec.ts',
 'docs/phases/ui-reference-role-access-20261101/corrections/worker-a/README.md',
 'docs/phases/ui-reference-role-access-20261101/corrections/worker-b/README.md',
 'docs/phases/ui-reference-role-access-20261101/corrections/main/README.md',
 'docs/phases/ui-reference-role-access-20261101/main/public-mobile360/README.md',
]
current=source(root)
result={
 'auditor_uuid':'3bf71e74-7a65-4fcd-9577-a0de6ab69870','observed_at':datetime.now(timezone.utc).isoformat(),
 'source_digest':current['digest'],'manifest_source_digest':manifest.get('source_stable_digest'),
 'manifest_sha256':sha(manifest_path.read_bytes()),'manifest_path':manifest_path.relative_to(root).as_posix(),
 'diff_sha256':sha(manifest_path.with_suffix('.diff').read_bytes()),
 'candidate_tree':tree,'parent':manifest['base_parent'],'manifest_file_count':len(manifest['files']),
 'tree_diff_count':len(diff_paths),'extra_diff_paths':sorted(diff_paths-expected_paths),
 'missing_diff_paths':sorted(expected_paths-diff_paths),'file_integrity_issues':issues,
 'internal_markdown_broken_links':broken,'required_correction_paths_missing':[p for p in required if p not in blobs],
 'current_native_ico_sha256':sha((root/'apps/desktop/src-tauri/icons/icon.ico').read_bytes()),
 'candidate_native_ico_sha256':sha((candidate/'apps/desktop/src-tauri/icons/icon.ico').read_bytes()),
 'head':git('rev-parse','HEAD').decode().strip(),'index_sha256':sha((root/'.git/index').read_bytes()),
 'no_delivery_or_phase_pass':True,
}
target=out/'candidate05-review.json'
with target.open('x',encoding='utf-8') as stream:json.dump(result,stream,indent=2,ensure_ascii=False)
print(json.dumps(result,ensure_ascii=True))
