from pathlib import Path
import os,json,sys,socket,subprocess,time,urllib.request
root=Path.cwd();sys.path.insert(0,str(root))
from scripts.verification.storage import Child
child=Child.from_environment();priv=root/'.local/button-border-20261108/current';rt=json.loads((root/'.local/nav-overview-20261107/runtime.json').read_text());mode=sys.argv[1];env={**os.environ};logs=[]
def ready(url,process):
 for _ in range(100):
  if process.poll() is not None:raise RuntimeError('OWNED_PROBE_PROCESS_EXITED')
  try:
   with urllib.request.urlopen(url,timeout=1) as response:
    if response.status==200:return
  except OSError:pass
  time.sleep(.2)
 raise RuntimeError('OWNED_PROBE_READY_TIMEOUT')
if mode=='web':
 config=json.loads(Path(rt['config']).read_text());url=config['network']['web_origin'];port=int(url.rsplit(':',1)[1])
 with socket.socket() as s:s.bind(('127.0.0.1',port))
 argv=['node',str(root/'node_modules/next/dist/bin/next'),'start','apps/web','--hostname','127.0.0.1','--port',str(port)];env['BORDER_WEB_URL']=url
else:
 with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
 url=f'http://127.0.0.1:{port}';profile=priv/('profile-'+mode);assert not profile.exists()
 argv=[str(root/'apps/desktop/src-tauri/target/debug/agency-cv-shell.exe')]+(['--inspection-small-window'] if mode=='small' else [])
 env.update(WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f'--remote-debugging-port={port} --remote-debugging-address=127.0.0.1',WEBVIEW2_USER_DATA_FOLDER=str(profile),BORDER_CDP=url,BORDER_EXPECT_WIDTH='1024' if mode=='small' else '1280')
out=priv/(mode+'.stdout.log');err=priv/(mode+'.stderr.log')
with out.open('xb') as stdout,err.open('xb') as stderr:
 process=subprocess.Popen(argv,cwd=root,env=env,stdin=subprocess.DEVNULL,stdout=stdout,stderr=stderr,creationflags=subprocess.CREATE_NO_WINDOW)
try:
 ready(url if mode=='web' else url+'/json/version',process)
 result=subprocess.run(['node',str(priv/'inspect.mjs')],cwd=root,env=env,timeout=120)
 if result.returncode:raise RuntimeError('RUNTIME_INSPECTION_FAILED')
finally:
 if process.poll() is None:subprocess.run(['taskkill','/PID',str(process.pid),'/T','/F'],capture_output=True)
 for f in [out,err]:child.publish(f.name,f.read_bytes())
