"""Read-only recomputation of bounded native observations, not final phase review."""
from pathlib import Path
import argparse
import json
import sys

ROOT=Path(__file__).resolve().parents[4]
sys.path.insert(0,str(ROOT))
from scripts.verification.core import contained, read_json, sha
from scripts.phase10_native import capture_extension

parser=argparse.ArgumentParser()
parser.add_argument('--run',required=True)
parser.add_argument('--command',required=True,choices=['native-1280','native-1024'])
args=parser.parse_args()
folder=contained(ROOT,args.run)
run=read_json(folder/'run.json')
assert run['owner']=='phase-11'
base=folder/'commands'/args.command/'attempt-1'
end=read_json(base/'end.json')
assert end['exit_code']==0 and end['status']=='completed' and end['source_drift'] is False
a=base/'artifacts'
ready=read_json(a/'native-process-ready.json')
authority=read_json(a/'native-authority.json')
assert sha(Path(ready['binary_copy']).read_bytes())==ready['binary_sha256']
assert sha(Path(ready['configuration']).read_bytes())==ready['configuration_sha256']
assert ready['shell']['in_owned_job'] is True
controls=sorted([read_json(p) for p in (a/'native-controls').glob('*.json')],key=lambda r:r['at'])
geometries=[r['geometry'] for r in controls if r['op']=='geometry']
expected=[1280,800] if args.command=='native-1280' else [1024,768]
assert geometries
for geometry in geometries:
 assert geometry['pid']==ready['shell']['pid'] and geometry['client_logical_pixels']==expected
 assert geometry['dpi']>0 and geometry['display_scale']==geometry['dpi']/96
 assert geometry['client_physical_pixels']==[v*geometry['display_scale'] for v in expected]
captures=[read_json(p) for p in (a/'native-captures').glob('*.json')]
for capture in captures:
 assert capture['window']['id'] in {g['hwnd'] for g in geometries}
 assert any(s['pid']==ready['shell']['pid'] for s in capture['owned_shell'])
 p=contained(a/'native-captures',capture['image_file'])
 assert sha(p.read_bytes())==capture['image_sha256'] and p.suffix==capture_extension(p.read_bytes())
assert captures
assert {'formatted-phone-search','canonical-phone-search','other-row-expiry-selected-detail'} <= {r['action'] for r in captures}
reads=[r for r in controls if r['op']=='readback']
assert reads
candidate=authority['seed_candidate_ids']['first']
histories=[[row for row in r['sql_history'] if row['candidate_id']==candidate] for r in reads]
latest=histories[-1]
assert [row['revision'] for row in latest]==[1,2,3]
assert latest[0]['action']=='create' and latest[0]['actor_id']==authority['seed_actor_id']
assert latest[1]['action']=='edit' and latest[1]['actor_id']==authority['recruiter_id']
assert latest[2]['action']=='edit' and latest[2]['actor_id']==authority['seed_actor_id']
for previous in histories:
 assert previous==latest[:len(previous)],'IMMUTABLE_NATIVE_HISTORY_CHANGED'
assert all(r['records']['first']['score'] is None for r in reads)
assert all(r['records']['expiring']['consent_status']=='expired' for r in reads)
assert latest[0]['record']['display_name']!=latest[1]['record']['display_name']
assert any(r['op']=='pause-api' and r['actual_api_stopped'] is True for r in controls)
assert any(r['op']=='resume-api' and r['actual_api_resumed'] is True for r in controls)
life=read_json(a/'ui-service-lifetime.json')
assert life['api_thread_stopped'] and life['operator_thread_stopped']
assert life['observations'][-1]['members']==[] and life['observations'][-1]['active'] is False
native=read_json(a/'native-process-lifetime.json')
assert native['observations'][-1]['members']==[] and native['observations'][-1]['active'] is False
database=read_json(a/'database-cleanup.json')
assert database['owned'] and database['stopped'] and database['port']==63223
print(json.dumps({'verified':True,'run':args.run,'source_digest':run['source']['digest'],
 'logical_pixels':expected,'dpi':geometries[-1]['dpi'],'display_scale':geometries[-1]['display_scale'],
 'captures':len(captures),'capture_actions':sorted(r['action'] for r in captures),
 'readbacks':len(reads),'revisions':[1,2,3],'exact_recruiter_revision':2,
 'unchanged_prior_history':True,'unavailable_score':None,'owned_cleanup':True,
 'scope':'Normal native edit/history/conflict/outage plus declared phone search and visible-row expiry captures, byte/readback consistency only; visual contents require actual inspection; not universal accessibility, full Phase11 review, denied SQL verification or Git delivery'}))
