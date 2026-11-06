from pathlib import Path
import os, sys, json
root = Path.cwd()
sys.path[:0] = [str(root), str(root/'.local/ui-audit-native-20261104')]
os.environ['GIT_OPTIONAL_LOCKS'] = '0'
from scripts.verification.storage import Child
from scripts.verification.core import read_json, contained
from admission9_observe import observe
child = Child.from_environment()
run = read_json(child.folder/'run.json')
spec = read_json(contained(root, run['requirements_path']))
result = observe(root, spec)
child.json('metadata-admission.json', result)
print(json.dumps(result))

