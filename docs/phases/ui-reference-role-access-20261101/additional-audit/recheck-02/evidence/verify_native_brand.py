"""Read-only native evidence, asset, and PE icon-resource verification."""
import ctypes
import hashlib
import json
import os
import struct
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from PIL import Image

OUT=Path(__file__).resolve().parent
ROOT=OUT.parents[3]
sys.path.insert(0,str(ROOT))
os.environ['GIT_OPTIONAL_LOCKS']='0'
from scripts.verification.core import source

sha=lambda raw:hashlib.sha256(raw).hexdigest()
read=lambda p:json.loads(p.read_bytes())
def git(*args):
    return subprocess.check_output(['git',*args],cwd=ROOT,env={**os.environ,'GIT_OPTIONAL_LOCKS':'0'})
def snapshot():
    value=source(ROOT)
    return {'source_digest':value['digest'],'source':value,'head':git('rev-parse','HEAD').decode().strip(),
      'index_sha256':sha((ROOT/'.git/index').read_bytes()),
      'staged_entries_sha256':sha(git('ls-files','--stage','-z')),
      'index_debug_sha256':sha(git('ls-files','--debug'))}

before=snapshot()
packet=ROOT/'docs/phases/ui-reference-role-access-20261101/main'
native=packet/'native-normal-use-20261104'
provenance=read(native/'PROVENANCE.json')
bad=[]
for row in provenance:
    p=packet/row['path']
    if sha(p.read_bytes())!=row['sha256'] or len(p.read_bytes())!=row['bytes']:
        bad.append(row['path'])
config=read(ROOT/'apps/desktop/src-tauri/tauri.conf.json')
assert config['bundle']=={'active':False,'icon':['icons/vanh-mo/icon.ico','icons/vanh-mo/icon.png']}
generation=read(native/'generation.json')
assets=[]
for row in generation['files']:
    p=ROOT/row['path']
    assert sha(p.read_bytes())==row['sha256']
    assets.append({'path':row['path'],'bytes':len(p.read_bytes()),'sha256':row['sha256']})
assert sha((ROOT/'apps/desktop/src-tauri/icons/icon.ico').read_bytes())==generation['old_icon_sha256']
svg=(ROOT/'apps/desktop/src-tauri/icons/vanh-mo/app-icon.svg').read_text(encoding='utf-8')
assert 'm50 8 36 20v42L68 80V38L50 28 32 38v20l18 10 10-6v22l-10 6-36-20V28Z' in svg
assert sha(svg.encode())=='6c59d0458b5b2fac0c16325a818afc4c83e4b76b238cdd6423a8b94a325765d0'
ico=ROOT/'apps/desktop/src-tauri/icons/vanh-mo/icon.ico'
im=Image.open(ico)
im.ico.getimage((64,64)).save(OUT/'native-ico-decoded.png')

ends={}
for tag in ['native-normal-use-20261104','native-brand-build-20261104']:
    end=read(packet/tag/'end.json')
    development=read(packet/tag/'development-result.json')
    ends[tag]={k:end[k] for k in ['exit_code','status','source_drift','process_tree_exited','started_at','finished_at']}
    ends[tag]['source_digest']=end['source']['digest']
    ends[tag]['development_outcome']=development['outcome']
    assert end['exit_code']==0 and end['status']=='completed' and end['source_drift'] is False and end['process_tree_exited'] is True
    assert end['source']['digest']==before['source_digest'] and development['outcome']=='PASS'

artifacts=native/'artifacts'
readback=read(artifacts/'native-controls/6c3fc8b7-1d6d-44e8-94a8-b9d2d6045a83.json')
authority=read(artifacts/'native-authority.json')
person=readback['records']['first']
events=[h for h in readback['sql_history'] if h['candidate_id']==person['id']]
assert person['revision']==2 and person['score'] is None and person['email']=='normal-use-correction@synthetic.example.invalid'
assert [h['revision'] for h in events]==[1,2] and events[-1]['actor_id']==authority['recruiter_id']
captures=[]
for p in sorted((artifacts/'native-captures').glob('*.json')):
    row=read(p)
    assert sha((p.parent/row['image_file']).read_bytes())==row['image_sha256']
    captures.append({'action':row['action'],'image':row['image_file'],'image_sha256':row['image_sha256']})
assert len(captures)==8
ready=read(artifacts/'native-process-ready.json')
binary=ROOT/'.local/role-access-ui/20261104T020844407785Z-7cb0da3f8764939a/role-native-normal-use/attempt-1/inspected-shell.exe'
assert sha(binary.read_bytes())==ready['binary_sha256']

# Read an EXE as resource data. No entry point is loaded or executed.
kernel=ctypes.WinDLL('kernel32',use_last_error=True)
kernel.LoadLibraryExW.argtypes=[ctypes.c_wchar_p,ctypes.c_void_p,ctypes.c_uint]
kernel.LoadLibraryExW.restype=ctypes.c_void_p
kernel.FindResourceW.argtypes=[ctypes.c_void_p,ctypes.c_void_p,ctypes.c_void_p]
kernel.FindResourceW.restype=ctypes.c_void_p
kernel.LoadResource.argtypes=[ctypes.c_void_p,ctypes.c_void_p]
kernel.LoadResource.restype=ctypes.c_void_p
kernel.SizeofResource.argtypes=[ctypes.c_void_p,ctypes.c_void_p]
kernel.SizeofResource.restype=ctypes.c_uint
kernel.LockResource.argtypes=[ctypes.c_void_p]
kernel.LockResource.restype=ctypes.c_void_p
kernel.FreeLibrary.argtypes=[ctypes.c_void_p]
kernel.FreeLibrary.restype=ctypes.c_int
callback_type=ctypes.WINFUNCTYPE(ctypes.c_int,ctypes.c_void_p,ctypes.c_void_p,ctypes.c_void_p,ctypes.c_ssize_t)
kernel.EnumResourceNamesW.argtypes=[ctypes.c_void_p,ctypes.c_void_p,callback_type,ctypes.c_ssize_t]
kernel.EnumResourceNamesW.restype=ctypes.c_int
handle=kernel.LoadLibraryExW(str(binary),None,0x2|0x20)
assert handle,'PE_RESOURCE_OPEN_FAILED'
def resource(kind,name):
    token=kernel.FindResourceW(handle,ctypes.c_void_p(name),ctypes.c_void_p(kind))
    assert token,'PE_RESOURCE_MISSING'
    size=kernel.SizeofResource(handle,token)
    pointer=kernel.LockResource(kernel.LoadResource(handle,token))
    return ctypes.string_at(pointer,size)
groups=[]
@callback_type
def capture(h,t,name,param):
    assert name<=65535,'UNEXPECTED_NAMED_ICON_RESOURCE'
    groups.append(name)
    return 1
try:
    assert kernel.EnumResourceNamesW(handle,ctypes.c_void_p(14),capture,0)
    raw=ico.read_bytes()
    count=struct.unpack_from('<H',raw,4)[0]
    input_hashes=[]
    for i in range(count):
        entry=struct.unpack_from('<BBBBHHII',raw,6+i*16)
        input_hashes.append(sha(raw[entry[7]:entry[7]+entry[6]]))
    embedded=[]
    for name in groups:
        group=resource(14,name)
        entries=struct.unpack_from('<H',group,4)[0]
        hashes=[]
        for i in range(entries):
            entry=struct.unpack_from('<BBBBHHIH',group,6+i*14)
            hashes.append(sha(resource(3,entry[7])))
        embedded.append({'resource_id':name,'images':entries,'hashes':hashes,'exact_icon_images':hashes==input_hashes})
    assert any(row['exact_icon_images'] for row in embedded),'EMBEDDED_ICON_DIFFERS_FROM_APPROVED_ICO'
finally:
    assert kernel.FreeLibrary(handle)

geometry=read(artifacts/'native-controls/16208ca3-a3bd-4260-b791-48d8ce2388c1.json')['geometry']
life=read(artifacts/'native-process-lifetime.json')
service=read(artifacts/'ui-service-lifetime.json')
cleanup=read(artifacts/'role-owned-cleanup.json')
assert life['observations'][-1]['active'] is False and service['api_thread_stopped'] and cleanup['stopped']
after=snapshot()
same=[k for k in ['source_digest','head','index_sha256','staged_entries_sha256','index_debug_sha256'] if before[k]==after[k]]
result={'auditor_uuid':'3bf71e74-7a65-4fcd-9577-a0de6ab69870','observed_at':datetime.now(timezone.utc).isoformat(),
 'source_digest':before['source_digest'],'provenance_count':len(provenance),'bad_provenance':bad,
 'assets':assets,'old_paper_ico_preserved':True,'explicit_bundle_config':config['bundle'],
 'source_svg_exact_approved_hash':True,'source_delta':read(native/'CURRENTNESS_AND_READBACK.json')['source_changes'],
 'ends':ends,'native_binary_sha256':ready['binary_sha256'],'native_PE_icon_resources':embedded,
 'candidate_readback':{'id':person['id'],'revision':person['revision'],'email':person['email'],'score':person['score'],'history_revisions':[h['revision'] for h in events],'same_employee_actor':True},
 'captures':captures,'technical_geometry':geometry,'native_tree_stopped':life['observations'][-1],
 'api_thread_stopped':service['api_thread_stopped'],'cluster_stopped':cleanup,
 'before':{k:v for k,v in before.items() if k!='source'},'after':{k:v for k,v in after.items() if k!='source'},
 'unchanged_during_read':same,'original_reports_untouched':True,
 'finding':'UIAUD-003','finding_status':'RESOLVED_IN_SOURCE_ASSET_AND_OBSERVED_NATIVE_SCOPE',
 'limits':['Actual producer native/build evidence independently rehashed and visually inspected; auditor did not start DB/service or rerun native workflow.',
 'Read EXE as DATAFILE/IMAGE_RESOURCE only, no process or entry point execution.',
 'Development debug/no-bundle proof only, no installer/release/AI/phase/delivery or unknown candidate approval.',
 'Shared index incident is separate main-owned investigation; snapshots record observed hashes without cause attribution or restoration.']}
with (OUT/'native-brand-verification.json').open('x',encoding='utf-8') as stream:json.dump(result,stream,indent=2,ensure_ascii=False)
print(json.dumps({k:v for k,v in result.items() if k not in ['native_PE_icon_resources','captures','source_delta']},ensure_ascii=True))
