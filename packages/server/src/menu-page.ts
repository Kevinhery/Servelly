/**
 * E11 (F5.2) — page du menu QR, très légère (< 300 Ko, ici quelques Ko) :
 * HTML, CSS et JavaScript simples, sans React ni ressource externe, pour un
 * téléphone d'entrée de gamme sur le Wi-Fi de l'établissement.
 * Les noms de produits sont insérés en texte (jamais en HTML).
 */
import type { FastifyInstance } from 'fastify';
import { APP_NAME, MENU_PAGE_TEXT, type MenuPageText } from '@restokasa/shared';

export function menuPageLang(acceptLanguage: string | undefined): 'fr' | 'en' {
  const first = (acceptLanguage ?? '').split(',')[0]?.trim().toLowerCase() ?? '';
  return first.startsWith('en') ? 'en' : 'fr';
}

const CSS = `
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f7f4ee;color:#1f2a2e}
header{position:sticky;top:0;background:#1f2a2e;color:#fff;padding:12px 16px;z-index:2}
header h1{margin:0;font-size:20px}header p{margin:2px 0 0;opacity:.8;font-size:14px}
nav{display:flex;gap:8px;overflow-x:auto;padding:10px 12px;background:#fff;border-bottom:1px solid #e3ddd2;position:sticky;top:58px;z-index:1}
nav button{flex:none;min-height:40px;padding:0 14px;border-radius:20px;border:2px solid #c9c1b3;background:#fff;font-size:15px;font-weight:600}
nav button[aria-pressed=true]{background:#1f2a2e;border-color:#1f2a2e;color:#fff}
main{padding:12px 12px 140px}.p{display:flex;align-items:center;gap:10px;background:#fff;border-radius:14px;padding:10px 12px;margin-bottom:8px;border-left:6px solid var(--c,#c2410c)}
.p .n{flex:1;font-size:16px;font-weight:600}.p .pr{font-size:14px;color:#5b6b70;font-weight:500}
.q{display:flex;align-items:center;gap:6px}.q button{width:42px;height:42px;border-radius:21px;border:0;background:#c2410c;color:#fff;font-size:22px;font-weight:700}
.q button.m{background:#e3ddd2;color:#1f2a2e}.q span{min-width:22px;text-align:center;font-weight:700;font-size:17px}
footer{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid #e3ddd2;padding:10px 12px}
footer input{width:100%;min-height:42px;border:1px solid #c9c1b3;border-radius:10px;padding:0 10px;font-size:15px;margin-bottom:8px}
footer .send{width:100%;min-height:50px;border:0;border-radius:14px;background:#15803d;color:#fff;font-size:17px;font-weight:700}
footer .send:disabled{background:#9aa5a8}.t{display:flex;justify-content:space-between;font-weight:700;margin-bottom:6px}
.msg{margin:24px 12px;padding:16px;border-radius:14px;background:#fff;font-size:17px;line-height:1.4}.small{font-size:12px;color:#5b6b70;margin:6px 0 0}
`;

/** Script du client : lit le menu, tient le panier, envoie, puis suit la réponse du serveur */
const SCRIPT = `
(function(){
var T=window.__T,L=window.__L,TOKEN=window.__TOKEN,API='/api/public/menu/'+encodeURIComponent(TOKEN);
var menu=null,fam=null,cart={},orderId=null,timer=null;
var $=function(id){return document.getElementById(id)};
function el(tag,attrs,text){var e=document.createElement(tag);for(var k in attrs||{})e.setAttribute(k,attrs[k]);if(text!=null)e.textContent=text;return e}
function grp(n){return String(n).replace(/\\B(?=(\\d{3})+(?!\\d))/g,L==='en'?',':'\\u202f')}
function money(a,c){if(c==='CDF')return grp(a)+' FC';var m=Math.trunc(a/100),cents=String(a%100).padStart(2,'0');return L==='en'?'$'+grp(m)+'.'+cents:grp(m)+','+cents+' $'}
function fill(s,v){return s.replace(/\\{(\\w+)\\}/g,function(_,k){return v[k]!=null?v[k]:''})}
function key(p,v){return p+'|'+(v||'')}
function items(){var out=[];menu.products.forEach(function(p){var opts=p.variants.length?p.variants:[null];opts.forEach(function(v){out.push({p:p,v:v,price:v?v.price:p.price,name:v?p.name+' ('+v.name+')':p.name})})});return out}
function message(text,again){var m=$('main');m.textContent='';var d=el('div',{'class':'msg'},text);m.appendChild(d);if(again){var b=el('button',{'class':'send',type:'button'},T.again);b.style.marginTop='12px';b.onclick=function(){orderId=null;cart={};render()};d.appendChild(el('br'));d.appendChild(b)}$('foot').style.display='none';$('nav').style.display='none'}
function render(){
  var nav=$('nav');nav.textContent='';nav.style.display='';$('foot').style.display='';
  [{id:null,name:T.all}].concat(menu.families).forEach(function(f){var b=el('button',{type:'button','aria-pressed':String(fam===f.id)},f.name);b.onclick=function(){fam=f.id;render()};nav.appendChild(b)});
  var m=$('main');m.textContent='';
  items().filter(function(it){return fam===null||it.p.familyId===fam}).forEach(function(it){
    var k=key(it.p.id,it.v&&it.v.id),f=menu.families.filter(function(x){return x.id===it.p.familyId})[0];
    var row=el('div',{'class':'p'});if(f)row.style.setProperty('--c',f.color);
    var info=el('div',{'class':'n'},it.name);info.appendChild(el('div',{'class':'pr'},money(it.price,it.p.currency)));row.appendChild(info);
    var q=el('div',{'class':'q'});var n=cart[k]?cart[k].q:0;
    if(n>0){var minus=el('button',{type:'button','class':'m','aria-label':'-'},'−');minus.onclick=function(){cart[k].q--;if(!cart[k].q)delete cart[k];render()};q.appendChild(minus);q.appendChild(el('span',{},String(n)))}
    var plus=el('button',{type:'button','aria-label':T.add},'+');plus.onclick=function(){if(!cart[k])cart[k]={it:it,q:0};if(cart[k].q<20)cart[k].q++;render()};q.appendChild(plus);
    row.appendChild(q);m.appendChild(row)});
  var tot={CDF:0,USD:0},count=0;for(var k in cart){tot[cart[k].it.p.currency]+=cart[k].it.price*cart[k].q;count+=cart[k].q}
  var parts=[];if(tot.USD)parts.push(money(tot.USD,'USD'));if(tot.CDF)parts.push(money(tot.CDF,'CDF'));
  $('total').textContent=count?parts.join(' + '):T.empty;$('send').disabled=!count;
}
function poll(n){fetch(API+'/orders/'+orderId).then(function(r){return r.json()}).then(function(o){
  if(o.status==='accepted')return message(fill(T.accepted,{n:o.number}),true);
  if(o.status==='refused')return message(fill(T.refused,{n:o.number,reason:o.reason||''}),true);
  timer=setTimeout(function(){poll(n)},5000)}).catch(function(){timer=setTimeout(function(){poll(n)},8000)})}
function send(){
  var list=[];for(var k in cart)list.push({productId:cart[k].it.p.id,variantId:cart[k].it.v?cart[k].it.v.id:null,quantity:cart[k].q});
  var b=$('send');b.disabled=true;b.textContent=T.sending;
  fetch(API+'/orders',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({items:list,note:$('note').value.trim()||null})})
  .then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})}).then(function(res){
    b.textContent=T.send;
    if(!res.ok){alert(res.j&&res.j.error&&(res.j.error.code==='TOO_MANY_PENDING'||res.j.error.code==='TOO_MANY_ORDERS')?T.tooMany:T.error);b.disabled=false;return}
    orderId=res.j.id;$('note').value='';message(fill(T.pending,{n:res.j.number}),false);poll(res.j.number)})
  .catch(function(){b.textContent=T.send;b.disabled=false;alert(T.error)})}
$('send').onclick=send;
if(!TOKEN){message(T.unknown);return}
fetch(API).then(function(r){if(r.status===404){message(T.unknown);return null}if(!r.ok)throw new Error('http');return r.json()}).then(function(j){
  if(!j)return;menu=j;document.title=j.establishment+' — '+T.title;$('est').textContent=j.establishment;$('tbl').textContent=fill(T.table,{table:j.table||''});render()})
.catch(function(){message(T.offline)});
})();
`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function renderMenuPage(token: string, lang: 'fr' | 'en'): string {
  const text: MenuPageText = MENU_PAGE_TEXT[lang];
  // Données injectées en JSON, avec « < » échappé (pas de fermeture de balise possible)
  const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(text.title)} · ${APP_NAME}</title><style>${CSS}</style></head>
<body><header><h1 id="est">${esc(text.title)}</h1><p id="tbl"></p></header>
<nav id="nav"></nav><main id="main"><div class="msg">${esc(text.loading)}</div></main>
<footer id="foot" style="display:none"><div class="t"><span>${esc(text.cart)}</span><span id="total"></span></div>
<input id="note" maxlength="200" placeholder="${esc(text.note)}">
<button id="send" class="send" type="button" disabled>${esc(text.send)}</button><p class="small">${esc(text.priceNote)}</p></footer>
<script>window.__T=${json(text)};window.__L=${json(lang)};window.__TOKEN=${json(token)};</script>
<script>${SCRIPT}</script></body></html>`;
}

export function registerMenuPage(app: FastifyInstance): void {
  app.get('/m/:token', async (request, reply) => {
    const { token } = request.params as { token: string };
    const safe = /^[A-Za-z0-9_-]{8,64}$/.test(token) ? token : '';
    reply
      .header('content-type', 'text/html; charset=utf-8')
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff');
    return renderMenuPage(safe, menuPageLang(request.headers['accept-language']));
  });
}
