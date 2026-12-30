'use strict';
// Live TV: the phone page that manages what the TV shows (hidden categories and channels, favourites, the order of the categories).
// The service (service.js) serves it on the pairing port once the code is entered, and answers its /m/... requests. This file only
// writes the page: the texts come translated from the service, the script runs in the phone's or computer's browser.

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// the texts of the page, in English; the service passes each one through the phone's language
const TEXTS = [
  'Manage your content',
  'Channels',
  'Movies',
  'Series',
  'Options',
  'Search',
  'All',
  'Shown',
  'Hidden',
  'New',
  'Show what is listed',
  'Hide what is listed',
  'These two buttons act on the list as it is filtered: search for a word, then hide everything that has it.',
  'channels',
  'radio',
  'Move up',
  'Move down',
  'Favourite',
  'Loading...',
  'Nothing here.',
  'Films and series need an Xtream Codes account.',
  'The session closes in',
  'Add 5 minutes',
  'The session is closed. Start a new one from Live TV on the TV.',
  'Open the guide on Favourites',
  'New categories of channels start hidden',
  'New film categories start hidden',
  'New series categories start hidden',
  'Mark the new categories as seen',
  'Changes show on the TV the next time Live TV opens, or when you close the code on the TV.',
  'Saved',
  'Could not save:',
  'min',
  'Parental PIN',
  'Locked categories ask for this PIN on the TV before they open or play.',
  'A PIN is set.',
  'Four digits',
  'Save the PIN',
  'Remove the PIN',
  'Lock',
  'Set a PIN under Options to lock categories.',
  'Favourites',
  'No favourites yet. Press the green button on a channel.',
  'This is the order on the TV. Type a number or use the arrows to move a channel.',
  'Leave out the channels that are only a title between the others',
  'Numbers only for favourites: 1, 2, 3… in the order of the Favourites tab',
  'New categories',
  'Actors and directors',
  'With a TMDB key (free, from themoviedb.org) films and series show the photos and roles of their cast, and the search finds films by actor or director.',
  'A key is set.',
  'TMDB key',
  'Save the key',
  'Remove the key',
  'This is not a TMDB key.',
  'TMDB refuses this key.',
  'This product uses the TMDB API but is not endorsed or certified by TMDB.',
  'Radio',
];

function page(T, lang) {
  const L = {};
  TEXTS.forEach(k => (L[k] = T(k)));
  return `<!doctype html><html lang=${esc(lang)}><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>${esc(L['Manage your content'])}</title>
<style>
body{font:16px system-ui,sans-serif;background:#111;color:#eee;margin:0}
header{position:sticky;top:0;background:#111;z-index:2;padding:12px 16px 0;border-bottom:1px solid #333}
h1{font-size:21px;margin:0 0 10px;display:flex;justify-content:space-between;align-items:center}
#left{font-size:14px;font-weight:400;color:#aaa}
#warn{display:none;background:#5a3b00;padding:10px 16px;align-items:center;justify-content:space-between}
#warn.on{display:flex}
nav button{background:none;border:0;color:#aaa;font:inherit;padding:10px 12px;border-bottom:3px solid transparent}
nav button.on{color:#fff;border-color:#f5f6f8}
main{max-width:860px;margin:0 auto;padding:12px 16px 80px}
.tools{display:flex;flex-wrap:wrap;margin-bottom:6px}
.tools>*{margin:0 8px 8px 0}
input[type=search],select{font:inherit;padding:9px 10px;border-radius:9px;border:1px solid #444;background:#1b1b1b;color:#eee}
input[type=search]{flex:1;min-width:180px}
button{font:inherit;padding:9px 12px;border-radius:9px;border:1px solid #444;background:#222;color:#eee;cursor:pointer}
button.p{background:#f5f6f8;color:#111;border:0;font-weight:600}
.hint{color:#999;font-size:13px;margin:0 0 10px}
.row{display:flex;align-items:center;padding:8px 4px;border-bottom:1px solid #262626}
.row label{flex:1;display:flex;align-items:center;min-width:0}
.row label span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row input{width:20px;height:20px;margin:0 10px 0 0;flex:none}
.row .n{color:#999;font-size:13px;margin:0 8px}
.row.off label span{color:#777;text-decoration:line-through}
.b{font-size:12px;border-radius:6px;padding:2px 6px;margin-left:6px;background:#2d4f86;flex:none}
.b.r{background:#4a3a6a}
.mini{padding:4px 9px;margin-left:4px}
.mini.lk{background:#5a3b00;border-color:#8a5a00}
.pin{display:flex;align-items:center;flex-wrap:wrap;padding:12px 0;border-bottom:1px solid #262626}
.pin input{font:inherit;width:110px;padding:9px 10px;border-radius:9px;border:1px solid #444;background:#1b1b1b;color:#eee;margin-right:8px;letter-spacing:.3em}
.pin button{margin:4px 8px 4px 0}
.ch{margin-left:28px;border-left:2px solid #333;padding-left:8px}
.ch .row img{width:28px;height:28px;object-fit:contain;margin-right:8px}
.star{color:#666;font-size:20px;background:none;border:0;padding:2px 6px}
.star.on{color:#f3c623}
.row .no{width:62px;height:auto;font:inherit;padding:6px;border-radius:8px;border:1px solid #444;background:#1b1b1b;color:#eee;text-align:center}
.row img{width:34px;height:28px;object-fit:contain;margin-right:8px}
.row .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
details{color:#999;font-size:13px;margin:4px 0 8px 34px}
.opt{display:flex;align-items:center;padding:12px 0;border-bottom:1px solid #262626}
.opt input{width:22px;height:22px;margin-right:12px}
#toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:#f5f6f8;color:#111;padding:10px 16px;border-radius:10px;opacity:0;transition:opacity .2s}
#toast.on{opacity:1}
#closed{display:none;position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:5;align-items:center;justify-content:center;text-align:center;padding:24px}
#closed.on{display:flex}
</style>
<header><h1><span>${esc(L['Manage your content'])}</span><span id=left></span></h1>
<nav><button data-k=live class=on>${esc(L.Channels)}</button><button data-k=movie>${esc(L.Movies)}</button><button data-k=series>${esc(
    L.Series
  )}</button><button data-k=fav>${esc(L.Favourites)}</button><button data-k=opt>${esc(L.Options)}</button></nav></header>
<div id=warn><span id=warnt></span><button class=p id=ext>${esc(L['Add 5 minutes'])}</button></div>
<main>
<div id=lists><div class=tools><input type=search id=q placeholder="${esc(L.Search)}"><select id=flt><option value=all>${esc(L.All)}</option><option value=shown>${esc(
    L.Shown
  )}</option><option value=hidden>${esc(L.Hidden)}</option><option value=new>${esc(L.New)}</option></select>
<button id=showall>${esc(L['Show what is listed'])}</button><button id=hideall>${esc(L['Hide what is listed'])}</button></div>
<p class=hint>${esc(L['These two buttons act on the list as it is filtered: search for a word, then hide everything that has it.'])}</p>
<p class=hint id=lockhint></p>
<div id=list></div></div>
<div id=favs hidden></div><div id=opts hidden></div>
<p class=hint>${esc(L['Changes show on the TV the next time Live TV opens, or when you close the code on the TV.'])}</p>
</main>
<div id=toast></div><div id=closed><p>${esc(L['The session is closed. Start a new one from Live TV on the TV.'])}</p></div>
<script>
var L=${JSON.stringify(L).replace(/</g, '\\u003c')};
var D=null,K='live',left=0,tick=0,open={};
function $(i){return document.getElementById(i)}
function h(s){return String(s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function toast(s){var t=$('toast');t.textContent=s;t.className='on';clearTimeout(toast.t);toast.t=setTimeout(function(){t.className=''},1500)}
function req(m,u,b){return fetch(u,{method:m,headers:b?{'content-type':'application/json'}:{},body:b?JSON.stringify(b):undefined,credentials:'same-origin'}).then(function(r){if(r.status===401){closed();throw new Error('closed')}return r.json()})}
function set(b){return req('POST','/m/set',b).then(function(r){if(r.error)throw new Error(r.error);toast(L.Saved);return r}).catch(function(e){if(e.message!=='closed')toast(L['Could not save:']+' '+(L[e.message]||e.message))})}
function closed(){$('closed').className='on';left=0}
function clock(ms){var s=Math.max(0,Math.round(ms/1000));return Math.floor(s/60)+':'+('0'+s%60).slice(-2)}
function timer(){left-=1000;if(left<=0){closed();return}$('left').textContent=clock(left);var w=left<=180000;$('warn').className=w?'on':'';if(w)$('warnt').textContent=L['The session closes in']+' '+clock(left)}
$('ext').onclick=function(){req('POST','/m/extend',{}).then(function(r){if(r.left)left=r.left;timer()})};
function load(){req('GET','/m/data').then(function(d){D=d;left=d.left;clearInterval(tick);tick=setInterval(timer,1000);timer();draw()})}
function items(){var x=D&&D[K];if(!x||!x.items)return[];var q=$('q').value.trim().toLowerCase(),f=$('flt').value;return x.items.filter(function(i){if(q&&i[0].toLowerCase().indexOf(q)<0)return false;if(f==='shown')return!i[3];if(f==='hidden')return i[3];if(f==='new')return i[4];return true})}
function draw(){
 [].forEach.call(document.querySelectorAll('nav button'),function(b){b.className=b.getAttribute('data-k')===K?'on':''});
 $('lists').hidden=K==='opt'||K==='fav';$('opts').hidden=K!=='opt';$('favs').hidden=K!=='fav';
 if(K==='opt'){drawOpts();return}
 if(K==='fav'){drawFavs();return}
 var x=D[K],l=$('list');
 if(x.error){l.innerHTML='<p class=hint>'+h(x.error)+'</p>';return}
 $('lockhint').textContent=D.pin?'':L['Set a PIN under Options to lock categories.'];
 var it=items();
 if(!it.length){l.innerHTML='<p class=hint>'+h(L['Nothing here.'])+'</p>';return}
 l.innerHTML=it.slice(0,3000).map(function(i,j){
  var n=i[0];
  return '<div class="row'+(i[3]?' off':'')+'" data-n="'+h(n)+'"><label><input type=checkbox data-a=vis'+(i[3]?'':' checked')+'><span>'+h(n)+'</span></label>'+
   (i[4]?'<span class=b>'+h(L.New)+'</span>':'')+(i[2]?'<span class="b r">'+h(L.radio)+'</span>':'')+
   (D.pin?'<button class="mini'+(i[5]?' lk':'')+'" data-a=lock title="'+h(L.Lock)+'">'+(i[5]?'🔒':'🔓')+'</button>':'')+
   (K==='live'?'<span class=n>'+i[1]+'</span><button class=mini data-a=up title="'+h(L['Move up'])+'">↑</button><button class=mini data-a=down title="'+h(L['Move down'])+'">↓</button><button class=mini data-a=open>'+(open[n]?'▾':'▸')+'</button>':'')+
   '</div>'+(K==='live'&&open[n]?'<div class=ch data-g="'+h(n)+'">'+h(L['Loading...'])+'</div>':'');
 }).join('');
 if(K==='live')Object.keys(open).forEach(function(n){if(open[n])loadGroup(n)});
}
function find(n){var a=D[K].items;for(var i=0;i<a.length;i++)if(a[i][0]===n)return i;return-1}
function loadGroup(n){req('GET','/m/group?name='+encodeURIComponent(n)).then(function(r){var box=document.querySelector('.ch[data-g="'+CSS.escape(n)+'"]');if(!box)return;
 box.innerHTML=(r.channels||[]).map(function(c){return '<div class="row'+(c[3]?' off':'')+'" data-k="'+h(c[0])+'"><label><input type=checkbox data-a=chvis'+(c[3]?'':' checked')+'>'+(c[2]?'<img src="'+h(c[2])+'" alt="" loading=lazy>':'')+'<span>'+h(c[1])+'</span></label>'+(c[5]?'<span class="b r">'+h(L.radio)+'</span>':'')+'<button class="star'+(c[4]?' on':'')+'" data-a=fav title="'+h(L.Favourite)+'">★</button></div>'}).join('')||h(L['Nothing here.'])})}
$('list').addEventListener('click',function(e){
 var t=e.target,a=t.getAttribute('data-a');if(!a)return;
 var row=t.closest('.row'),n=row&&row.getAttribute('data-n'),key=row&&row.getAttribute('data-k');
 if(a==='lock'){var li=find(n);D[K].items[li][5]=!D[K].items[li][5];draw();set({kind:K,names:[n],locked:D[K].items[li][5]})}
 else if(a==='vis'){var i=find(n);D[K].items[i][3]=!t.checked;row.className='row'+(t.checked?'':' off');set({kind:K,names:[n],hidden:!t.checked})}
 else if(a==='open'){open[n]=!open[n];draw()}
 else if(a==='up'||a==='down'){var A=D.live.items,i2=find(n),j=a==='up'?i2-1:i2+1;if(j<0||j>=A.length)return;var tmp=A[i2];A[i2]=A[j];A[j]=tmp;draw();set({order:A.map(function(x){return x[0]})})}
 else if(a==='chvis'){row.className='row'+(t.checked?'':' off');set({ch:key,hidden:!t.checked})}
 else if(a==='fav'){var on=t.className.indexOf(' on')<0;t.className='star'+(on?' on':'');set({fav:key,on:on})}
});
function bulk(hide){var it=items();if(!it.length)return;var names=it.map(function(i){i[3]=hide;return i[0]});draw();set({kind:K,names:names,hidden:hide})}
$('showall').onclick=function(){bulk(false)};$('hideall').onclick=function(){bulk(true)};
$('q').oninput=draw;$('flt').onchange=draw;
[].forEach.call(document.querySelectorAll('nav button'),function(b){b.onclick=function(){K=b.getAttribute('data-k');if(K==='fav')load();else draw()}});
// the favourites, TV channels and radio stations each counted from 1 like on the TV
function favsOf(r){return D.favs.filter(function(f){return f[3]===r})}
function drawFavs(){
 $('favs').innerHTML=D.favs.length?'<p class=hint>'+h(L['This is the order on the TV. Type a number or use the arrows to move a channel.'])+'</p>'+[false,true].map(function(r){
  var a=favsOf(r);
  return (r&&a.length?'<h3>'+h(L.radio)+'</h3>':'')+a.map(function(f,i){return '<div class=row data-k="'+h(f[0])+'"><input class=no type=number min=1 max='+a.length+' value='+(i+1)+' aria-label="'+h(f[1])+'">'+(f[2]?'<img src="'+h(f[2])+'" alt="" loading=lazy>':'')+'<span class=nm>'+h(f[1])+'</span><button class=mini data-a=up title="'+h(L['Move up'])+'">↑</button><button class=mini data-a=down title="'+h(L['Move down'])+'">↓</button><button class="star on" data-a=fav title="'+h(L.Favourite)+'">★</button></div>'}).join('');
 }).join(''):'<p class=hint>'+h(L['No favourites yet. Press the green button on a channel.'])+'</p>';
}
function moveFav(key,to){
 var f=D.favs.filter(function(x){return x[0]===key})[0],a=favsOf(f[3]),from=a.indexOf(f);
 to=Math.max(0,Math.min(a.length-1,to));
 if(to!==from){a.splice(from,1);a.splice(to,0,f);D.favs=(f[3]?favsOf(false).concat(a):a.concat(favsOf(true)));set({favOrder:D.favs.map(function(x){return x[0]})})}
 drawFavs();
}
$('favs').addEventListener('click',function(e){
 var a=e.target.getAttribute('data-a');if(!a)return;
 var row=e.target.closest('.row'),key=row.getAttribute('data-k');
 if(a==='fav'){D.favs=D.favs.filter(function(x){return x[0]!==key});drawFavs();set({fav:key,on:false})}
 else moveFav(key,+row.querySelector('.no').defaultValue-1+(a==='up'?-1:1));
});
$('favs').addEventListener('change',function(e){var v=parseInt(e.target.value,10);if(v)moveFav(e.target.closest('.row').getAttribute('data-k'),v-1);else drawFavs()});
function drawOpts(){
 var o=[['clean',L['Leave out the channels that are only a title between the others'],D.clean],['favNum',L['Numbers only for favourites: 1, 2, 3… in the order of the Favourites tab'],D.favNum],['startFav',L['Open the guide on Favourites'],D.startFav],['live',L['New categories of channels start hidden'],D.live.autoHideNew]];
 if(!D.movie.error)o.push(['movie',L['New film categories start hidden'],D.movie.autoHideNew],['series',L['New series categories start hidden'],D.series.autoHideNew]);
 $('opts').innerHTML=o.map(function(x){return '<label class=opt><input type=checkbox data-o="'+x[0]+'"'+(x[2]?' checked':'')+'>'+h(x[1])+'</label>'+(x[0]==='clean'&&D.titles.length?'<details><summary>'+D.titles.length+' '+h(L.channels)+'</summary>'+D.titles.slice(0,500).map(h).join('<br>')+'</details>':'')}).join('')+'<p><button id=seen>'+h(L['Mark the new categories as seen'])+'</button></p>'+
  '<h3>'+h(L['Parental PIN'])+'</h3><p class=hint>'+h(L['Locked categories ask for this PIN on the TV before they open or play.'])+(D.pin?' '+h(L['A PIN is set.']):'')+'</p>'+
  '<div class=pin><input id=pinv type=password inputmode=numeric maxlength=4 autocomplete=off placeholder="'+h(L['Four digits'])+'"><button class=p id=pinsave>'+h(L['Save the PIN'])+'</button>'+(D.pin?'<button id=pinoff>'+h(L['Remove the PIN'])+'</button>':'')+'</div>'+
  (D.lib?'<h3>'+h(L['Actors and directors'])+'</h3><p class=hint>'+h(L['With a TMDB key (free, from themoviedb.org) films and series show the photos and roles of their cast, and the search finds films by actor or director.'])+(D.tmdb?' '+h(L['A key is set.']):'')+'</p>'+'<div class=pin><input id=tmv type=password autocomplete=off placeholder="'+h(L['TMDB key'])+'"><button class=p id=tmsave>'+h(L['Save the key'])+'</button>'+(D.tmdb?'<button id=tmoff>'+h(L['Remove the key'])+'</button>':'')+'</div>'+'<p class=hint>'+h(L['This product uses the TMDB API but is not endorsed or certified by TMDB.'])+'</p>':'');
 if($('tmsave'))$('tmsave').onclick=function(){var v=$('tmv').value.trim();if(v)set({tmdb:v}).then(function(r){if(r){D.tmdb=true;drawOpts()}})};
 if($('tmoff'))$('tmoff').onclick=function(){set({tmdb:''}).then(function(r){if(r){D.tmdb=false;drawOpts()}})};
 [].forEach.call(document.querySelectorAll('[data-o]'),function(c){c.onchange=function(){var k=c.getAttribute('data-o');if(k==='startFav'||k==='clean'||k==='favNum'){var b={};b[k]=D[k]=c.checked;set(b)}else{D[k].autoHideNew=c.checked;set({kind:k,autoHideNew:c.checked})}}});
 $('seen').onclick=function(){set({seen:true}).then(load)};
 $('pinsave').onclick=function(){var v=$('pinv').value;if(!/^\\d{4}$/.test(v)){toast(L['Four digits']);return}set({pin:v}).then(function(r){if(r){D.pin=true;drawOpts()}})};
 if($('pinoff'))$('pinoff').onclick=function(){set({pin:''}).then(function(r){if(r){D.pin=false;drawOpts()}})};
}
load();
</script>`;
}

// before the code: a short form, then the page
function login(T, lang, msg) {
  return `<!doctype html><html lang=${esc(lang)}><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${esc(
    T('Manage your content')
  )}</title>
<style>body{font:18px system-ui,sans-serif;background:#111;color:#eee;max-width:560px;margin:40px auto;padding:0 18px}input,button{font:inherit;width:100%;box-sizing:border-box;padding:12px;margin:6px 0 14px;border-radius:10px;border:1px solid #444;background:#1b1b1b;color:#eee}button{background:#f5f6f8;color:#111;font-weight:600;border:0}.m{padding:12px;border-radius:10px;background:#3a1717}</style>
<h2>${esc(T('Manage your content'))}</h2>${msg ? `<p class=m>${esc(T(msg))}</p>` : ''}
<form method=post action=/login><label>${esc(T('Code shown on the TV'))}</label><input name=code inputmode=numeric autocomplete=off required autofocus>
<button>${esc(T('Continue'))}</button></form>`;
}

module.exports = { page, login, TEXTS };
