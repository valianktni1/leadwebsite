(()=>{
'use strict';
const root=$('crm-panel'), dialog=document.createElement('dialog');
dialog.id='crm-editor';document.body.append(dialog);
const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;'}[ch]));
const gbp=v=>Number(v||0).toLocaleString('en-GB',{style:'currency',currency:'GBP',minimumFractionDigits:0,maximumFractionDigits:2});
const iso=v=>new Date(v).toLocaleDateString('sv-SE',{timeZone:'Europe/London'});
const date=v=>v?new Date(v).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Europe/London'}):'';
const options=(list,val)=>list.map(i=>'<option '+(i===val?'selected':'')+'>'+esc(i)+'</option>').join('');
const services=['Website design','Bridal booking','Photography software','Wedding planner','SEO','Hosting','Custom app','Other'];
let stages=[],rows=[],leads=[],sites=[],view='Today',query='',filter='',service='',version=0;
const active=c=>!c.archived&&!['Won','Lost'].includes(c.stage);
const sum=(a,k='value')=>gbp(a.reduce((n,c)=>n+Number(c[k]||0),0));
const btn=(label,cmd,cls='')=>'<button type="button" class="cr-btn '+cls+'" data-cmd="'+esc(cmd)+'">'+esc(label)+'</button>';
const empty=t=>'<p class="cr-empty">'+esc(t)+'</p>';
function fromLead(l){
 return {id:l.id,rev:0,name:l.name,person:'',email:l.email||'',phone:l.phone||'',website:l.website||'',source:l.area||'Lead finder',service:services[0],notes:l.notes||'',stage:({'contacted':'Contacted','demo-created':'Demo created','not-suitable':'Lost'})[l.status]||'New',demo:l.demoSlugs?.[0]||'',tasks:[],value:0,monthly:0,due:l.followupAt?iso(l.followupAt):'',next:l.followupAt?'Follow up by email':'',updated:l.savedAt};
}
async function refresh(){
 const n=++version;
 try{
  const [data,saved,list]=await Promise.all([request('/api/crm'),request('/api/leads/saved'),request('/api/demos')]);
  if(n!==version)return;
  stages=data.stages;leads=saved.leads;sites=list.demos;
  const records=new Map(leads.map(l=>[l.id,fromLead(l)]));
  for(const c of data.records){
    const lead=records.get(c.id);
    const latest=leads.find(l=>l.id===c.id)?.mail?.[0];
    if(latest?.at>c.updated&&active(c)){
      if(c.stage==='New')c.stage='Contacted';
      if(!c.due&&lead?.due){c.due=lead.due;c.next=c.next||'Follow up by email'}
    }
    records.set(c.id,c);
  }
  rows=[...records.values()].sort((a,b)=>String(b.updated).localeCompare(String(a.updated)));
  layout();
 }catch(e){if(n===version)root.innerHTML=empty(e.message)+btn('Try again','refresh')}
}
function layout(){
 root.innerHTML='<div class="cr-head"><div><small>IVORY DIGITAL &nbsp; / &nbsp; SALES</small><h1>'+view+'</h1></div><div>'+btn('Refresh','refresh')+btn('Export CSV','csv')+btn('New contact','add','solid')+'</div></div>'+
 '<div class="cr-nav">'+['Today','Contacts','Pipeline','Tasks','Quotes','Archive'].map(t=>btn(t,'view:'+t,t===view?'current':'')).join('')+'</div>'+
 '<div class="cr-tools"><input type="search" aria-label="Search contacts" placeholder="Search business, person, tag or email" value="'+esc(query)+'"><select aria-label="Filter by service"><option value="">All services</option>'+options(services,service)+'</select><select aria-label="Filter by stage"><option value="">All stages</option>'+options(stages,filter)+'</select></div><div id="cr-body"></div>';
 const [q,a,b]=root.querySelectorAll('input,select');
 q.oninput=()=>{query=q.value;paint()};a.onchange=()=>{service=a.value;paint()};b.onchange=()=>{filter=b.value;paint()};paint();
}
function matches(){
 return rows.filter(c=>!!c.archived===(view==='Archive')&&(!service||service===c.service)&&(!filter||filter===c.stage)&&[c.name,c.person,c.tags,c.phone,c.email,c.source,c.notes].join(' ').toLowerCase().includes(query.trim().toLowerCase())&&(view!=='Quotes'||c.stage==='Quote sent'||c.scope));
}
function line(c,label,when){
 return '<button class="cr-row" data-cmd="edit:'+c.id+'"><span><strong>'+esc(c.name)+'</strong><em>'+esc(label||c.person||c.email||c.service)+'</em></span><span class="'+(when&&when<iso(Date.now())?'late':'')+'">'+esc(when?date(when):c.stage)+'</span><span>'+gbp(c.value)+'</span></button>';
}
function box(title,html){return '<section class="cr-box"><h2>'+esc(title)+'</h2>'+html+'</section>'}
function paint(){
 const data=matches(),open=data.filter(active),won=data.filter(c=>c.stage==='Won'),today=iso(Date.now());
 const tasks=data.flatMap(c=>[...c.tasks.filter(t=>!t.done).map(t=>({c,...t})),...(active(c)&&!c.blocked&&(c.due||c.next)?[{c,label:c.next||'Follow up',due:c.due}]:[])]).sort((a,b)=>(a.due||'z').localeCompare(b.due||'z'));
 const due=tasks.filter(t=>t.due&&t.due<=today);
 const taskList=a=>a.map(t=>line(t.c,t.label,t.due)).join('')||empty('Nothing due here.');
 let html='';
 if(view==='Today'){
  const kpis=[['Open deals',open.length],['Pipeline value',sum(open)],['Won value',sum(won)],['Won monthly',sum(won,'monthly')]];
  html='<div class="cr-kpis">'+kpis.map(([t,n])=>'<div>'+t+'<strong>'+n+'</strong></div>').join('')+'</div><div class="cr-columns"><div>'+box('Due today or overdue · '+due.length,taskList(due))+box('Open quotes',open.filter(c=>c.stage==='Quote sent').map(c=>line(c,c.scope?.slice(0,68)||'Quote sent',c.valid)).join('')||empty('No outstanding quotes.'))+'</div><div>'+box('Latest contacts',data.slice(0,6).map(c=>line(c)).join('')||empty('Add a contact or save a lead to begin.'))+
  box('Demo activity · last 7 days',sites.filter(s=>s.stats?.last7Days).sort((a,b)=>b.stats.last7Days-a.stats.last7Days).slice(0,5).map(s=>'<a class="cr-row" target="_blank" rel="noopener" href="/'+esc(s.slug)+'/"><strong>'+esc(s.name)+'</strong><span>'+s.stats.last7Days+' page views</span></a>').join('')||empty('No recorded page views this week.'))+'</div></div>';
 }else if(view==='Tasks'){
  html=box('Due now',taskList(due))+box('Upcoming and undated',taskList(tasks.filter(t=>!t.due||t.due>today)));
 }else if(view==='Pipeline'){
  html='<div class="cr-board">'+stages.map(s=>{
   const a=data.filter(c=>c.stage===s);
   return '<section data-stage="'+s+'"><h2>'+s+' · '+a.length+'</h2><p>'+sum(a)+'</p>'+a.map(c=>'<button draggable="true" data-cmd="edit:'+c.id+'" class="cr-ticket"><strong>'+esc(c.name)+'</strong><em>'+esc(c.service)+'</em>'+gbp(c.value)+'<em>'+esc(c.blocked?'Do not contact':c.next||date(c.due))+'</em></button>').join('')+'</section>';
  }).join('')+'</div>';
 }else html=box(data.length+' records',data.map(c=>line(c,[c.blocked?'Do not contact':'',c.service,c.email].filter(Boolean).join(' · '))).join('')||empty('No matching contacts.'));
 $('cr-body').innerHTML=html;
}
let drag;
root.ondragstart=e=>{drag=e.target.closest('.cr-ticket')?.dataset.cmd.slice(5);if(drag)e.dataTransfer.setData('text/plain',drag)};
root.ondragend=()=>drag=null;
root.ondragover=e=>{if(drag&&e.target.closest('[data-stage]'))e.preventDefault()};
root.ondrop=async e=>{
 const stage=e.target.closest('[data-stage]')?.dataset.stage,c=rows.find(r=>r.id===drag);drag=null;
 if(!stage||!c||stage===c.stage)return;e.preventDefault();
 try{await request('/api/crm',{...c,stage});await refresh()}catch(err){alert(err.message)}
};
function csv(){
 const keys=['name','person','email','phone','website','stage','service','source','tags','value','monthly','next','due','blocked','archived','scope','valid','notes'];
 const cell=v=>'"'+String(v??'').replace(/^([\s]*[=+@-])/,"'$1").replaceAll('"','""')+'"';
 const url=URL.createObjectURL(new Blob(['\ufeff'+[keys.join(','),...matches().map(c=>keys.map(k=>cell(c[k])).join(','))].join('\r\n')],{type:'text/csv'}));
 const a=document.createElement('a');a.href=url;a.download='Ivory-contacts-'+iso(Date.now())+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
root.onclick=e=>{
 const cmd=e.target.closest('[data-cmd]')?.dataset.cmd;if(!cmd)return;
 const [action,id]=cmd.split(':');
 if(action==='view'){view=id;layout()}
 if(action==='add')edit({name:'',rev:0,stage:'New',service:service||services[0],tasks:[]});
 if(action==='edit')edit(rows.find(c=>c.id===id));
 if(action==='refresh')refresh();
 if(action==='csv')csv();
};
window.addEventListener('crm-open',async e=>{
 $('tab-crm').click();await refresh();
 const match=rows.find(c=>c.id===e.detail);
 if(match)edit(match);
});
function edit(c){
 const lead=leads.find(l=>l.id===c.id);
 const field=(name,label,type='text',max=200)=>'<label>'+label+'<input name="'+name+'" type="'+type+'" maxlength="'+max+'" value="'+esc(c[name])+'" '+(name==='name'?'required':'')+(type==='number'?' min="0" step="0.01"':'')+'></label>';
 const area=(name,label,max)=>'<label class="wide">'+label+'<textarea name="'+name+'" maxlength="'+max+'" rows="3">'+esc(c[name])+'</textarea></label>';
 const tick=(name,label)=>'<label class="cr-check"><input type="checkbox" name="'+name+'" '+(c[name]?'checked':'')+'>'+label+'</label>';
 const select=(name,label,values)=>'<label>'+label+'<select name="'+name+'">'+options(values,c[name])+'</select></label>';
 const task=t=>'<div class="cr-task"><input type="checkbox" aria-label="Task complete" '+(t.done?'checked':'')+'><input required maxlength="300" aria-label="Task description" placeholder="Task" value="'+esc(t.label)+'"><input aria-label="Task due date" type="date" value="'+esc(t.due)+'">'+btn('Remove','remove')+'</div>';
 const demos=[...new Set([...sites.map(s=>s.slug),c.demo].filter(Boolean))];
 dialog.innerHTML='<form><div class="cr-head"><h2>'+esc(c.name||'New contact')+'</h2>'+btn('Close','close')+'</div>'+
 '<div class="cr-fields">'+field('name','Business or name')+field('person','Contact person')+field('email','Email','email',254)+field('phone','Phone','tel')+field('website','Website','url',2000)+field('source','Source / area')+select('stage','Stage',stages)+select('service','Service',services)+field('tags','Tags')+
 '<label>Linked demo<select name="demo"><option value="">None</option>'+options(demos,c.demo)+'</select></label>'+tick('blocked','Do not contact')+tick('archived','Archive contact')+'</div>'+
 '<h3>Next steps</h3><div class="cr-fields">'+field('next','Follow-up action','text',400)+field('due','Due date','date')+'</div><div id="cr-tasks">'+c.tasks.map(task).join('')+'</div>'+btn('Add task','task')+
 '<h3>Quotation</h3><div class="cr-fields">'+field('value','One-off (£)','number')+field('monthly','Monthly (£)','number')+field('valid','Valid until','date')+area('scope','What’s included',5000)+'</div>'+
 '<h3>Activity</h3>'+area('notes','Private notes',10000)+area('activity','Log a call, reply or meeting',3000)+
 '<details><summary>History and sent messages</summary><div id="cr-history">Loading…</div></details>'+
 '<p id="cr-error" role="alert"></p><div class="cr-bar">'+btn('Design brief','brief')+btn('Draft email','email')+btn('Draft quote','quote')+'<button class="cr-btn solid" type="submit">Save contact</button></div></form>';
 const form=dialog.querySelector('form'),history=$('cr-history'),error=$('cr-error');
 const mail=(lead?.mail||[]).map(m=>({at:m.at,detail:'Sent · '+m.subject+'\n'+m.text}));
 (c.rev?request('/api/crm?id='+c.id):Promise.resolve({history:[]})).then(data=>{
  history.innerHTML=[...mail,...data.history].sort((a,b)=>b.at.localeCompare(a.at)).map(h=>'<p>'+esc(new Date(h.at).toLocaleString('en-GB'))+'<br>'+esc(h.detail)+'</p>').join('')||empty('No activity yet.');
 }).catch(e=>history.textContent=e.message);
 let dirty=false,busy=false;
 form.oninput=()=>dirty=true;
 const dismiss=()=>{if(!busy&&(!dirty||confirm('Discard unsaved changes?')))dialog.close()};
 dialog.oncancel=e=>{e.preventDefault();dismiss()};
 form.onclick=e=>{
  const cmd=e.target.dataset.cmd;
  if(cmd==='close')dismiss();
  if(cmd==='task'){dirty=true;$('cr-tasks').insertAdjacentHTML('beforeend',task({}));$('cr-tasks').lastElementChild.children[1].focus()}
  if(cmd==='remove'){dirty=true;e.target.parentElement.remove()}
  if(['email','quote','brief'].includes(cmd))save(cmd);
 };
 form.onsubmit=e=>{e.preventDefault();save('save')};
 async function save(action){
  if(busy||!form.reportValidity())return;
  const data={id:c.id,rev:c.rev,...Object.fromEntries(new FormData(form)),blocked:form.elements.blocked.checked,archived:form.elements.archived.checked};
  data.tasks=[...form.querySelectorAll('.cr-task')].map(el=>({label:el.children[1].value,due:el.children[2].value,done:el.children[0].checked}));
  data.value=data.value||'0';data.monthly=data.monthly||'0';
  if(['email','quote'].includes(action)&&data.blocked){error.textContent='This contact is marked Do not contact.';return}
  if(action==='quote'&&!data.scope.trim()){error.textContent='Add the scope of work before drafting a quote.';return}
  if(data.email&&rows.some(r=>r.id!==data.id&&r.email?.toLowerCase()===data.email.toLowerCase())){
    if(!confirm('Another record uses this email. Keep a separate record?'))return;
    data.allowDuplicate=true;
  }
  busy=true;error.textContent='Saving…';
  try{
   const saved=await request('/api/crm',data);
   dialog.close();refresh();
   if(action==='brief'){
    openDesignBrief({name:saved.name,id:lead?.id,website:saved.website,area:lead?.area||'',sector:lead?.sector||'',campaignDemos:saved.demo?[saved.demo]:[]});
    $('design-brief').value=['Design a responsive website for '+saved.name,saved.website,'Service: '+saved.service,saved.scope,...(lead?.assessment?.reasons||[])].filter(Boolean).join('\n');
    updateDesignBriefCount();
   }
   if(action==='email'||action==='quote'){
    const draft={name:saved.name,email:saved.email,id:lead?.id,crmId:saved.id,demoSlugs:saved.demo?[saved.demo]:[]};
    openEmailComposer({lead:draft});
    const greeting='Hi '+(saved.person||saved.name+' team')+',\n\n';
    $('email-subject').value=(action==='quote'?'Your quotation for ':saved.service+' for ')+saved.name;
    $('email-message').value=greeting+(action==='quote'?['Here’s my quotation for '+saved.service+'.',saved.scope,'One-off cost: '+gbp(saved.value)+(saved.monthly?'\nMonthly cost: '+gbp(saved.monthly):''),saved.valid?'Valid until '+date(saved.valid):'','Please reply if you’d like to go ahead or have any questions.'].filter(Boolean).join('\n\n'):'I wanted to get in touch about '+saved.service.toLowerCase()+' for '+saved.name+'. Would you be happy to have a quick chat about what you need?')+'\n\nBest wishes,\nMark\nIvory Digital';
   }
  }catch(e){error.textContent=e.message}finally{busy=false}
 }
 dialog.showModal();
}
new MutationObserver(()=>{if(!root.hidden)refresh()}).observe(root,{attributes:true,attributeFilter:['hidden']});
window.addEventListener('lead-updated',()=>{if(!root.hidden)refresh()});
refresh();
})();