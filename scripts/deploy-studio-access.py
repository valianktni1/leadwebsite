"""Add reversible per-demo public access to the installed PWA Studio image."""
import os,sys,time,re,shlex,json,subprocess as sp,shutil,tempfile,http.client,sqlite3,difflib
from pathlib import Path

src=Path(__file__).resolve().parents[1]
changed=['server.mjs','account.mjs','lib/demo-storage.mjs','public/admin.html','public/app.js','public/outreach.js','public/style.css']
def msg(*a): print(*a,flush=True)
def check(ok,reason):
    if not ok: sys.exit('STOP - '+reason)
def out(*a): return sp.check_output(a,text=True).strip()
def run(*a): sp.run(a,check=True)

def patch(current,base,new,name):
    if current==base: return new
    if current==new: return new
    a=base.splitlines(keepends=True)
    b=new.splitlines(keepends=True)
    c=current.splitlines(keepends=True)
    # Apply each changed block only when unambiguous. Preserve unrelated releases.
    for kind,i,j,k,l in reversed(difflib.SequenceMatcher(None,a,b,autojunk=False).get_opcodes()):
        if kind=='equal': continue
        if i==j==len(a) and c[-1:]==a[-1:]:
            c.extend(b[k:l])
            continue
        if i==j==0 and c[:1]==a[:1]:
            c[0:0]=b[k:l]
            continue
        found=[]
        for n in range(1 if i==j else 0,6):
            for left in range(n+1):
                right=n-left
                if i<left or j+right>len(a): continue
                block=a[i-left:j+right]
                offsets=[pos+left for pos in range(len(c)-len(block)+1) if c[pos:pos+len(block)]==block]
                if len(offsets)==1: found.append(offsets[0])
            if found: break
        check(len(set(found))==1,'Cannot safely match '+name+' near line '+str(i+1)+'. Current Studio unchanged.')
        start=found[0]
        c[start:start+j-i]=b[k:l]
    return ''.join(c)

def main():
    os.umask(0o077)
    check(len(sys.argv)==6,'Expected stack, config, demo data, service and port.')
    stack,config,data=map(Path,sys.argv[1:4])
    service=sys.argv[4]
    port=int(sys.argv[5])
    stamp=time.strftime('%Y%m%d-%H%M%S')
    backup=config.parent/('before-studio-access-'+stamp)
    old='ivory-demo:previous-'+stamp
    new='ivory-demo:studio-access-'+stamp
    def live(): return json.loads(out('docker','inspect',service))[0]
    def web(route,method='GET'):
        conn=http.client.HTTPConnection('127.0.0.1',port,timeout=10)
        try:
            conn.request(method,route)
            r=conn.getresponse()
            return r.status,r.read()
        finally: conn.close()
    def ready(image):
        for attempt in range(25):
            try:
                if (live()['Image']==image and web('/healthz')[0]==200 and
                    web('/api/demos')[0]==401 and web('/api/crm')[0]==401):
                    status,js=web('/admin/app.js')
                    if status==200 and b'showDemoHistory' in js:
                        return True
            except (OSError,sp.SubprocessError,http.client.HTTPException,IndexError): pass
            time.sleep(1)
        return False
    check(os.geteuid()==0,'Run this in the TrueNAS shell with sudo.')
    os.chdir(stack)
    before=live()
    tag=before['Config']['Image']
    mounts={v['Destination']:v['Source'] for v in before['Mounts']}
    check(before['State']['Running'] and before['Id']==out('docker','compose','ps','-q',service),'Unexpected running stack.')
    check(mounts.get('/data')==str(data) and mounts.get('/config')==str(config),'Storage paths differ.')
    check(not any(k=='/app' or k.startswith('/app/') for k in mounts),'Code mount differs.')
    spec=json.loads(out('docker','compose','config','--format','json'))
    svc=spec['services'][service]
    paths={v['target']:v.get('source') for v in svc.get('volumes',[])}
    check(paths.get('/data')==str(data) and paths.get('/config')==str(config),'Dockge storage differs.')
    expected=svc.get('image') or spec['name']+'-'+service
    check(tag.removesuffix(':latest')==expected.removesuffix(':latest') and '@' not in tag and
          not tag.startswith('sha256:') and not tag.endswith(':backup'),'Unexpected image tag.')
    check(web('/healthz')[0]==200 and b'showDemoHistory' in web('/admin/app.js')[1],'Current app is not ready.')

    def installed():
        return b'public-enabled' in web('/admin/app.js')[1] and b'#access-state' in web('/admin/style.css')[1]
    if installed():
        msg('Already installed. Open Demo collection, choose Edit and use Public link.')
        return
    check(b'PWA ENABLED' in web('/admin/app.js')[1] and b'pwa-settings' in web('/admin/style.css')[1],
          'This update requires the existing Studio PWA release.')
    def demo_links():
        return sorted('/'+d.name+'/' for d in data.iterdir() if re.fullmatch('[a-z0-9]+(-[a-z0-9]+)*',d.name)
                      and not d.is_symlink() and (d/'index.html').is_file())
    def snapshot(links):
        result={}
        for link in links:
            folder=data/link.strip('/')
            meta=folder/'.demo.json'
            check(not meta.is_symlink(),'Unexpected settings file for '+link)
            stat=(folder/'index.html').stat()
            result[link]=(stat.st_ino,stat.st_mtime_ns,stat.st_size,meta.read_bytes() if meta.exists() else None)
        return result
    links=demo_links()
    original=snapshot(links)
    apps=[link for link,(_,__,___,meta) in original.items() if meta and json.loads(meta).get('pwa') is True]
    def verify_apps():
        for link in apps:
            prefix=link+'.ivory-pwa/'
            check(json.loads(web(prefix+'manifest.webmanifest')[1]).get('scope')==link and
                  web(prefix+'sw.js','HEAD')[0]==200 and web(prefix+'offline.html','HEAD')[0]==200,
                  'Check PWA at '+link)
    verify_apps()
    check(links and all(web(link,'HEAD')[0]==200 for link in links),'Check existing demo links before updating.')
    msg('Checked',len(links),'demo links. Building the new image while the current site stays online.')
    with tempfile.TemporaryDirectory(prefix='ivory-studio-access-') as tmp:

        ctx=Path(tmp)/'context'
        ctx.mkdir()
        dockerfile=['FROM '+old]
        for name in changed:
            file=ctx/name
            file.parent.mkdir(exist_ok=True)
            run('docker','cp',service+':/app/'+name,file)
            base=sp.check_output(['git','-C',src,'show','HEAD^:'+name]).decode()
            revised=patch(file.read_text(),base,(src/name).read_text(),name)
            file.write_text(revised)
            file.chmod(0o644)
            dockerfile.append('COPY '+name+' /app/'+name)
        (ctx/'Dockerfile').write_text('\n'.join(dockerfile)+'\n')
        run('docker','tag',before['Image'],old)
        run('docker','build','--network=none','-q','-t',new,ctx)
        msg('Running isolated server tests on temporary storage.')
        isolated=['docker','run','--rm','--network=none','--no-healthcheck','--read-only','--cap-drop=ALL',
          '--tmpfs','/tmp:mode=1777,size=192m','-e','DATA_DIR=/tmp/demos','-e','CONFIG_DIR=/tmp/private',
          '-e','PUBLIC_URL=http://127.0.0.1:3000',
          '--mount','type=bind,src='+str(src/'test')+',dst=/app/test,readonly',new,'node']
        run(*isolated,'--test','--test-concurrency=1','/app/test/demo-pwa.test.mjs','/app/test/demo-edit.test.mjs','/app/test/view-history.test.mjs')
        for name in ['public/app.js','public/outreach.js']:
            run(*isolated,'--check','/app/'+name)
    new_id=out('docker','image','inspect','-f','{{.Id}}',new)
    msg('Tests passed. Backing up demos and private settings to',backup)
    backup.mkdir(mode=0o700)
    run('docker','tag',before['Image'],old)
    for folder,name in [(data,'demos'),(config,'config')]:
        run('cp','-a','--reflink=auto',folder,backup/name)
    for f in stack.iterdir():
        if f.is_file() and (f.suffix in ('.yaml','.yml') or f.name=='.env'): shutil.copy2(f,backup/f.name)
    db=config/'ivory-crm.sqlite'
    if db.is_file():
        with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as source, sqlite3.connect(backup/'crm-backup.sqlite') as dest:
            source.backup(dest)
            check(dest.execute('PRAGMA quick_check').fetchone()==('ok',),'CRM backup failed.')
    up=['docker','compose','up','-d','--no-build','--pull','never','--no-deps','--force-recreate',service]
    def switch(image):
        run('docker','tag',image,tag)
        run(*up)
    undo=backup/'rollback.sh'
    undo.write_text('set -eu\ncd '+shlex.quote(str(stack))+'\n'+shlex.join(['docker','tag',old,tag])+'\n'+shlex.join(up)+'\n')
    msg('Manual rollback if needed: sudo bash',undo)
    check(live()['Id']==before['Id'] and links==demo_links() and snapshot(links)==original and
          json.loads(out('docker','compose','config','--format','json'))==spec,'The stack or demo list changed. Run again.')
    msg('Switching only the demo service. Keep the shell open.')
    try:
        switch(new_id)
        check(ready(new_id),'New service failed its checks.')
        check(installed(),'Studio public link switch missing.')
        check(web('/admin/preview/'+links[0].strip('/')+'/')[0]==401,'Private preview requires authentication.')
        check(links==demo_links() and snapshot(links)==original,'Demo content or settings changed during deployment.')
        check(all(web(link,'HEAD')[0]==200 for link in links),'Demo link check failed.')
        verify_apps()
    except BaseException as error:
        msg('Update failed:',error,'Restoring the previous image.')
        switch(old)
        check(ready(before['Image']),'Could not verify rollback. Check Dockge and the saved rollback command.')
        sys.exit('Previous version restored. Copy the error above for troubleshooting.')
    msg('SUCCESS - Public link switch installed. Checked',len(links),'demo links and',len(apps),'PWAs. No demos paused.')
    msg('Open https://websites.ivorydigital.uk/admin and use Demo collection > Edit > Public link.')
    msg('Backup and rollback command saved in',backup)

if __name__=='__main__': main()
