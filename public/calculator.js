const { calculateQuote } = await import('/calculator/math.mjs' + new URL(import.meta.url).search);
const $ = id => document.getElementById(id);
const { settings, preview, token } = JSON.parse($('calculator-data').textContent);
const money = pence => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: pence % 100 ? 2 : 0 }).format(pence / 100);
const sent = new Set();
async function track(event) {
  if (preview || sent.has(event)) return;
  sent.add(event);
  try {
    const response = await fetch('/calculator/event', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, event }), keepalive: true });
    if (!response.ok) sent.delete(event);
  } catch { sent.delete(event); }
}
if(settings){
const rates=settings;
const labels={"bridal":"Bridal boutiques","cleaning":"Cleaning companies","nursery":"Day nurseries","parks":"Holiday parks","estate":"Estate agents","cars":"Independent car dealers"};
const params=new URLSearchParams(location.search);
const sector=Object.prototype.hasOwnProperty.call(labels,params.get('sector'))?params.get('sector'):'';

const names=['hosting','seo','selling','app'];
function parseQuote(){
 const p=Number(params.get('pages')),w=Number(params.get('sites'));
 if(params.get('estimate')!=='1'||!Number.isInteger(p)||p<1||p>50||!Number.isInteger(w)||w<1||w>10)return null;
 return [p,w,...names.map(n=>params.get(n)==='1')];
}
const el=k=>document.getElementById('ivq').querySelector('#'+k);
let pages=rates.includedPages,sites=1;
const initial=parseQuote();
if(initial){
 [pages,sites]=initial;
 names.forEach((k,i)=>el(k).checked=initial[i+2]);
 el('extras').open=initial.slice(2).some(Boolean);
 el('more').open=sites>1;
}
el('hostwrap').hidden=rates.monthlyHosting===null;
if(el('hostwrap').hidden)el('hosting').checked=false;

function paint(){
const a=[pages,sites,...names.map(n=>el(n).checked)],q=calculateQuote(rates,...a),all=calculateQuote(rates,pages,sites,true,true);
el('pages').value=pages;el('sites').value=sites;
el('pm').disabled=pages===1;el('pp').disabled=pages===50;el('wm').disabled=sites===1;el('wp').disabled=sites===10;
el('pagesLabel').textContent=sites>1?'Pages per site':'Pages';
el('example').textContent=pages===3&&rates.includedPages===3?'A typical starting point is Home, Services and Contact.':pages<=rates.includedPages?'The same base price covers up to '+rates.includedPages+' pages.':money(q.extraPages*rates.extraPagePrice)+' for extra pages'+(sites>1?' per site':'')+' included in the build total.';
el('price').textContent=money(q.total);
el('desc').textContent=sites+(sites===1?' website':' websites')+' · '+pages+(pages===1?' page':' pages')+(sites>1?' each':'')+(q.saving?' · '+money(q.saving)+' saved':'');
el('hostRate').textContent=money(all.hostingMonthly)+'/month';el('seoRate').textContent=(all.seoMonthly===rates.monthlySeo&&!a[3]?'From ':'')+money(all.seoMonthly)+'/month';
el('monthly').hidden=!q.monthly;el('month').textContent=money(q.monthly)+'/mo';
el('monthlyDesc').textContent=[a[2]?'Hosting':'',a[3]?'SEO and AI search':''].filter(Boolean).join(' and ');
el('extraDesc').textContent=[a[4]?'Online shop':'',a[5]?'Booking system or app':''].filter(Boolean).map(t=>t+' quoted separately.').join(' ');
const link=document.getElementById('ivq-link');
 const expected=[19900,3,7500,1000,5500,3,675,10,15];
 if(![rates.basePrice,rates.includedPages,rates.extraPagePrice,rates.monthlyHosting,rates.monthlySeo,rates.seoIncludedPages,rates.seoExtraPagePrice,rates.twoDiscount,rates.threePlusDiscount].every((v,i)=>v===expected[i])||rates.contactEmail!=='sales@ivorydigital.uk'){
  link.href='mailto:'+rates.contactEmail+'?subject=My%20website%20estimate&body='+encodeURIComponent(describe(a));
  return;
 }
 const u=new URL('https://ivorydigital.uk/contact/');
 u.searchParams.set('topic','website');u.searchParams.set('estimate','1');
 if(sector)u.searchParams.set('sector',sector);
 u.searchParams.set('pages',pages);u.searchParams.set('sites',sites);
 names.forEach((k,i)=>{if(a[i+2])u.searchParams.set(k,'1')});
 u.hash='enquiry';document.getElementById('ivq-link').href=u.href;
}
for(let [k,n] of [['pm',-1],['pp',1],['wm',-1],['wp',1]])el(k).onclick=()=>{if(k[0]==='p')pages+=n;else sites+=n;paint();changed()};
names.forEach(n=>el(n).onchange=()=>{paint();changed(true)});
paint();window.addEventListener('pageshow',paint);
function describe(a){
 const [p,w,h,s,sell,app]=a,q=calculateQuote(rates,p,w,h,s);
 const lines=['Website estimate for '+w+(w===1?' website':' websites')+' with '+p+(p===1?' page':' pages')+(w>1?' each':'')+'.',
 q.saving?'Build before discount '+money(q.subtotal)+' less '+q.discountPercent+'% ('+money(q.saving)+').':'',
 'One-off build '+money(q.total)+'.',h?'Hosting '+money(q.hostingMonthly)+' per month.':'',s?'SEO '+money(q.seoMonthly)+' per month.':'',s||h?'Monthly total '+money(q.monthly)+'.':'No monthly services selected.',sell?'Please quote separately for online selling.':'',app?'Please quote separately for a custom or booking app.':''];
 return lines.filter(Boolean).join('\n');
}


function changed(){track('use')}
el('starting').textContent='Start with '+rates.includedPages+(rates.includedPages===1?' page':' pages')+' for '+money(rates.basePrice)+'.';
el('discount').textContent='Each site has the same number of pages. Save '+rates.twoDiscount+'% on two builds or '+rates.threePlusDiscount+'% on three or more.';
el('explain').textContent='Each site costs '+money(rates.basePrice)+' for up to '+rates.includedPages+' pages, then '+money(rates.extraPagePrice)+' per extra page. '+(rates.monthlyHosting===null?'':'Hosting is '+money(rates.monthlyHosting)+' a month per site. ')+'Ongoing SEO starts at '+money(rates.monthlySeo)+' a month per site for up to '+rates.seoIncludedPages+' pages, then '+money(rates.seoExtraPagePrice)+' a month per extra page. Multi-site discounts apply to the build only.';
el('pricing-note').hidden=!rates.priceNote;el('pricing-note').textContent=rates.priceNote;
$('ivq-link').addEventListener('click',()=>track('enquire'));
$('ivq-link').hidden=!rates.contactEmail;
$('preview-note').hidden=!preview;
$('unavailable').hidden=true;
$('ivq').hidden=false;
track('open');

}
