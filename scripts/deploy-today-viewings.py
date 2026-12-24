"""Deploy the Studio daily views dialog and verify existing demo settings."""
import json,os,subprocess as sp,sys,time,re,shutil,http.client,shlex
from pathlib import Path
def check(v,m):
    if not v: raise SystemExit(m)
def out(*a): return sp.check_output(a,text=True).strip()
def run(*a): sp.run(a,check=True)
def fetch(path,method='GET'):
    c=http.client.HTTPConnection('127.0.0.1',30065,timeout=6)
    try:
        c.request(method,path)
        r=c.getresponse()
        return r.status,r.read()
    finally:c.close()
def main(rev):
    check(re.fullmatch('[a-f0-9]{40}',rev),'Check release ID')
    os.umask(0o077)
    stack=Path('/mnt/apps/dockge/data/leadwebsites')
    os.chdir(stack)
    service='leadwebsites'
    def inspect():return json.loads(out('docker','inspect',service))[0]
    live=inspect()
    check(out('docker','compose','ps','-q',service)==live['Id'],'Check active Dockge project')
    tag=live['Config']['Image']
    def tag_id():return out('docker','image','inspect','-f','{{.Id}}',tag)
    check('@' not in tag and not tag.startswith('sha256:') and tag_id()==live['Image'],'Current tag differs from running image')
    mounts={m['Destination']:m['Source'] for m in live['Mounts']}
    data=Path('/mnt/photographers_data/leadwebsitedemos')
    cfg=Path('/mnt/apps/leadwebsite/config')
    spec=json.loads(out('docker','compose','config','--format','json'))
    planned={m['target']:m.get('source') for m in spec['services'][service]['volumes']}
    for m in [planned,mounts]:
        check(m.get('/data')==str(data) and m.get('/config')==str(cfg) and not any(k.startswith('/app') for k in m),'Storage paths differ')
    def survey():
        result={}
        for folder in data.iterdir():
            if not re.fullmatch('[a-z0-9]+(-[a-z0-9]+)*',folder.name) or folder.is_symlink() or not (folder/'index.html').is_file():continue
            meta=folder/'.demo.json'
            check(not meta.is_symlink(),'Check settings for '+folder.name)
            st=(folder/'index.html').stat()
            result[folder.name]=(meta.read_bytes() if meta.exists() else b'{}',st.st_size,st.st_mtime_ns)
        return result
    def controls():
        js=fetch('/admin/app.js')[1]
        return all(k in js for k in [b'public-enabled',b'pwa-options',b'Private preview'])
    def price():
        status,html=fetch('/website-calculator/')
        return status==200 and b'ivq-link' in html and b'"monthlySeo":5500' in html
    def verify(snapshot):
        failures=[]; paused=0; apps=0
        for slug,(raw,*_) in snapshot.items():
            meta=json.loads(raw)
            goal=410 if meta.get('publicEnabled') is False else 200
            prefix='/'+slug+'/'
            if goal==410:paused+=1
            if fetch(prefix,'HEAD')[0]!=goal:failures.append(slug)
            if meta.get('pwa') is True:
                if fetch(prefix+'.ivory-pwa/manifest.webmanifest','HEAD')[0]!=goal: failures.append(slug+' app')
                apps+=1
        check(not failures,'Check demo access for '+str(failures))
        check(fetch('/admin/preview/appointmentdemo/')[0]==401,'Check private preview access')
        print('Checked',len(snapshot),'demos,',paused,'paused links and',apps,'PWA settings.',flush=True)
        for slug in ['spaniel-website-demo','spaniel-app-demo','evans-cleaning-website-demo']:
            if slug in snapshot:print(slug,fetch('/'+slug+'/','HEAD')[0])
    check(fetch('/healthz')[0]==200 and price(),'Check current Studio and calculator version')
    def today():
        return b'today-viewings' in fetch('/admin/app.js')[1] and b'#today-dialog' in fetch('/admin/style.css')[1]
    check(controls(),'Expected the restored link and PWA controls. Nothing changed.')
    if today():
        verify(survey())
        print('Today’s viewings already installed.')
        return
    stamp=time.strftime('%Y%m%d-%H%M%S')+'-'+str(os.getpid())
    old='studio-before-today:'+stamp
    new='studio-today:'+stamp
    backup=cfg.parent/('before-today-'+stamp)
    backup.mkdir(mode=0o700)
    run('docker','tag',live['Image'],old)
    print('Building while the current site stays online.',flush=True)
    run('docker','build','-q','-t',new,'https://github.com/valianktni1/leadwebsite.git#'+rev)
    run('docker','run','--rm','--network','none','--no-healthcheck','--read-only',new,'node','-e',
        "const fs=require('fs');for(const [file,k] of [['public/admin.html','today-viewings'],['public/style.css','#today-dialog'],['public/app.js','refreshToday'],['public/app.js','public-enabled'],['public/app.js','pwa-options'],['public/calculator.html','ivq-link'],['server.mjs','await isPublic']])if(!fs.readFileSync(file,'utf8').includes(k))process.exit(1)")
    before=survey()
    check(before,'No demo folders found')
    for slug,(raw,*_) in before.items():
        json.loads(raw)
        (backup/(slug+'.json')).write_bytes(raw)
    shutil.copy2(cfg/'calculator-settings.json',backup/'calculator-settings.backup')
    for f in stack.iterdir():
        if f.is_file() and (f.suffix in ['.yaml','.yml'] or f.name=='.env'):shutil.copy2(f,backup/f.name)
    up=['docker','compose','up','-d','--no-deps','--no-build','--pull','never','--force-recreate',service]
    (backup/'rollback.sh').write_text('set -eu\ncd '+shlex.quote(str(stack))+'\n'+shlex.join(['docker','tag',old,tag])+'\n'+shlex.join(up)+'\n')
    print('Previous image and private settings backed up in',backup,flush=True)
    print('To restore the previous image run: bash',backup/'rollback.sh',flush=True)
    check(inspect()['Id']==live['Id'] and tag_id()==live['Image'] and survey()==before and spec==json.loads(out('docker','compose','config','--format','json')),'Changes detected. Rerun the update.')
    new_id=out('docker','image','inspect','-f','{{.Id}}',new)
    run('docker','tag',new_id,tag)
    try:
        run(*up)
        for _ in range(45):
            try:
                if inspect()['Image']==new_id and fetch('/healthz')[0]==200:break
            except (OSError,http.client.HTTPException,sp.SubprocessError): pass
            time.sleep(1)
        else:raise RuntimeError('Service failed to start')
        check(controls() and price() and today(),'Studio controls, pricing or daily views check failed.')
        after=survey()
        verify(after)
    except (Exception, SystemExit):
        if tag_id()==new_id and spec==json.loads(out('docker','compose','config','--format','json')):
            print('Verification failed. Reverting to the previous Studio image.',flush=True)
            run('bash',backup/'rollback.sh')
        else:
            print('Tag or Compose settings changed during installation. Check the running service.',flush=True)
        raise
    check(before==after,'Demo settings or files changed during deployment. Check the edits in Studio.')
    print('SUCCESS - Today’s viewings installed. Link controls, private preview and £55 calculator verified.')
if __name__=='__main__':main(sys.argv[1])
