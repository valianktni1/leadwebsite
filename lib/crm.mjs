import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

export const stages=['New','Contacted','Interested','Demo created','Demo sent','Quote sent','Won','Lost'];
function fail(message,status=400){throw Object.assign(new Error(message),{status})}
function str(v,max=160){
  if(v==null)return '';
  if(typeof v!=='string'||v.length>max)fail('Check the length of your entries.');
  return v.trim();
}
function date(v){
  v=str(v,10);
  if(v&&(!/^\d{4}-\d\d-\d\d$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v))fail('Choose a valid date.');
  return v;
}
function amount(v){
  if(!/^\d{1,8}(\.\d{1,2})?$/.test(String(v??0)))fail('Enter a positive amount in pounds and pence or zero.');
  return Number(v??0);
}
export function openCRM(dir){
  const db=new DatabaseSync(join(dir,'ivory-crm.sqlite'));
  db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, rev INTEGER, body TEXT); CREATE TABLE IF NOT EXISTS history(seq INTEGER PRIMARY KEY, id TEXT, at TEXT, detail TEXT); CREATE INDEX IF NOT EXISTS by_contact ON history(id,seq)');
  const read=db.prepare('SELECT body FROM records WHERE id=?');
  const all=()=>db.prepare('SELECT body FROM records').all().map(r=>JSON.parse(r.body));
  function save(b){
    if(!b||typeof b!=='object')fail('Invalid contact.');
    const id=b.id||randomUUID();
    if(typeof id!=='string'||!/^([a-f0-9]{24}|[a-f0-9-]{36})$/.test(id))fail('Invalid contact ID.');
    db.exec('BEGIN IMMEDIATE');
    try{
      const old=JSON.parse(read.get(id)?.body||'null');
      if((old?.rev||0)!==b.rev)fail('This record has changed. Refresh before saving again.',409);
      const c={id,rev:b.rev+1,updated:new Date().toISOString(),created:old?.created||new Date().toISOString()};
      for(const key of ['name','person','phone','source','service','tags','stage','demo','next','email','website','scope','notes']){
        c[key]=str(b[key],({next:400,email:320,website:2000,scope:5000,notes:10000})[key]||200);
      }
      if(!c.name||!stages.includes(c.stage))fail('Enter a name and select a sales stage.');
      if(c.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email))fail('Check the email address.');
      if(c.website&&!/^https?:\/\/[^\s]+$/i.test(c.website))fail('Start the website address with https://');
      if(c.demo&&!/^[a-z0-9-]+$/.test(c.demo))fail('Invalid demo.');
      c.value=amount(b.value);c.monthly=amount(b.monthly);c.due=date(b.due);c.valid=date(b.valid);
      c.archived=b.archived===true;c.blocked=b.blocked===true;
      if(c.email&&c.email.toLowerCase()!==old?.email?.toLowerCase()){
        const duplicate=db.prepare("SELECT id FROM records WHERE lower(json_extract(body,'$.email'))=lower(?) AND id<>?").get(c.email,id);
        if(duplicate&&!b.allowDuplicate)fail('This email already exists. Search for the contact first.',409);
      }
      if(!Array.isArray(b.tasks)||b.tasks.length>100)fail('Each contact can have up to 100 tasks.');
      c.tasks=b.tasks.map(t=>{
        const label=str(t?.label,300);
        if(!label)fail('Give each task a name.');
        return {label,due:date(t.due),done:t.done===true};
      });
      const changes=[];
      if(!old)changes.push('Added to CRM · '+c.stage);
      else{
        if(old.stage!==c.stage)changes.push(old.stage+' → '+c.stage);
        if(old.value!==c.value||old.monthly!==c.monthly)changes.push('Value £'+c.value+' + £'+c.monthly+'/month');
        if(old.archived!==c.archived)changes.push(c.archived?'Archived':'Restored');
        if(old.blocked!==c.blocked)changes.push(c.blocked?'Do not contact':'Contact restriction removed');
        if(old.due!==c.due||old.next!==c.next)changes.push([c.next,c.due].filter(Boolean).join(' ')||'Follow-up cleared');
        if(JSON.stringify(old.tasks)!==JSON.stringify(c.tasks))changes.push('Tasks updated');
      }
      const note=str(b.activity,3000);
      if(note)changes.push(note);
      db.prepare('INSERT OR REPLACE INTO records VALUES(?,?,?)').run(id,c.rev,JSON.stringify(c));
      db.prepare('INSERT INTO history(id,at,detail) VALUES(?,?,?)').run(id,c.updated,changes.join('\n')||'Contact updated');
      db.exec('COMMIT');return c;
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  function blocked(email,id){
    return !!db.prepare("SELECT 1 FROM records WHERE json_extract(body,'$.blocked')=1 AND (id=? OR (length(?)>0 AND lower(json_extract(body,'$.email'))=lower(?)))").get(id||'',email||'',email||'');
  }
  async function handle(req,res,url,json){
    try{
      if(req.method==='GET'){
        const id=url.searchParams.get('id');
        return json(res,200,id?{history:db.prepare('SELECT at,detail FROM history WHERE id=? ORDER BY seq DESC').all(id)}:{records:all(),stages});
      }
      if(req.method!=='POST'||req.headers['content-type']!=='application/json')fail('Use a JSON request.',405);
      const chunks=[];let size=0;
      for await(const chunk of req){if((size+=chunk.length)>128*1024)fail('Record too large.',413);chunks.push(chunk)}
      let b;try{b=JSON.parse(Buffer.concat(chunks).toString())}catch{fail('Invalid JSON.')}
      return json(res,200,save(b));
    }catch(e){if(!e.status)throw e;return json(res,e.status,{error:e.message})}
  }
  function logMail(id,to,subject,text){
    if(!read.get(id))fail('Missing contact.');
    db.prepare('INSERT INTO history(id,at,detail) VALUES(?,?,?)').run(id,new Date().toISOString(),'Email sent to '+to+' · '+subject+'\n'+text);
  }
  return {handle,save,all,blocked,logMail,close:()=>db.close()};
}