const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {loadAppContext}=require('./helpers/app-context');

const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const source=fs.readFileSync(path.join(root,'js/share-app.js'),'utf8');
const URL='https://nimbrethil81.github.io/garage-fit/';
const EXPECTED=`Check out PickSetGo – a workout app that creates varied workouts around your time, equipment and fitness goals.

https://nimbrethil81.github.io/garage-fit/

Add PickSetGo to your phone:

iPhone: Open the link in Safari, tap Share, then Add to Home Screen. If you see Open as Web App, leave it switched on and tap Add.

Android: Open the link in Chrome, tap the three-dot menu, then Add to Home screen or Install app.

You can then open PickSetGo just like any other app.`;

// A development origin must never leak into the invitation.
function load(navigator={},extra={}){
  const elements={};
  const element=id=>elements[id]||(elements[id]={id,hidden:id==='shareFallback',textContent:'',attributes:{},setAttribute(k,v){this.attributes[k]=String(v)}});
  const storage=[];
  const context={navigator,isSecureContext:true,location:{href:'http://127.0.0.1:8000/?debug=1#more',origin:'http://127.0.0.1:8000'},document:{getElementById:element},
    localStorage:{setItem:(...a)=>storage.push(a),getItem:()=>null},fetch:()=>{throw new Error('no network')},...extra};
  context.window=context;vm.createContext(context);
  vm.runInContext(source,context,{filename:'js/share-app.js'});
  return {share:context.picksetgoShare,el:element,storage};
}
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};

test('one central invitation matches the approved text with the production URL exactly once',()=>{
  const {share}=load();
  assert.equal(share.INVITATION,EXPECTED);
  assert.equal(share.URL,URL);
  assert.equal(share.INVITATION.split(URL).length-1,1);
  assert.doesNotMatch(share.INVITATION,/127\.0\.0\.1|localhost|[*_#`]|free|£|\$/i);
  assert.match(fs.readFileSync(path.join(root,'README.md'),'utf8'),new RegExp('\\('+URL.replaceAll('.','\\.')+'\\)'));
  assert.doesNotMatch(source,/location|localStorage|sessionStorage|indexedDB|fetch\(|XMLHttpRequest|sendBeacon/);
});

test('tap invokes native share once with a text-only payload and returns cleanly',async()=>{
  const calls=[],checked=[];
  const {share,el,storage}=load({canShare:data=>{checked.push(data);return true},share:async data=>{calls.push(data)}});
  assert.equal(await share.share(),'shared');
  assert.equal(calls.length,1);
  assert.deepEqual(Object.keys(calls[0]),['text']);
  assert.equal(calls[0].text,EXPECTED);
  assert.deepEqual(JSON.parse(JSON.stringify(checked[0])),{text:EXPECTED});
  assert.equal(el('shareFallback').hidden,true);
  assert.equal(storage.length,0);
});

test('cancellation is a normal outcome without fallback, message or clipboard write',async()=>{
  let writes=0;
  const {share,el}=load({share:async()=>{throw Object.assign(new Error('cancel'),{name:'AbortError'})},clipboard:{writeText:async()=>{writes++}}});
  assert.equal(await share.share(),'cancelled');
  assert.equal(el('shareFallback').hidden,true);
  assert.equal(el('shareCopyStatus').textContent,'');
  assert.equal(writes,0);
});

test('unsupported API, insecure context, unsupported payload and real failures reveal the fallback without copying',async()=>{
  for(const [nav,extra] of [[{}],[{share:async()=>{}},{isSecureContext:false}],[{share:async()=>{throw new Error('called')},canShare:()=>false}],[{share:async()=>{throw Object.assign(new Error('x'),{name:'NotAllowedError'})}}]]){
    let writes=0;nav.clipboard={writeText:async()=>{writes++}};
    const {share,el}=load(nav,extra);
    assert.equal(await share.share(),'fallback');
    assert.equal(el('shareFallback').hidden,false);
    assert.equal(el('shareEntry').attributes['aria-expanded'],'true');
    assert.equal(el('shareInvitation').textContent,EXPECTED);
    assert.equal(el('shareCopyStatus').textContent,'');
    assert.equal(writes,0);
  }
});

test('repeated taps are ignored while sharing and retry is allowed after settlement',async()=>{
  const pending=[];
  const {share}=load({share:()=>{const d=deferred();pending.push(d);return d.promise}});
  const first=share.share();
  assert.equal(await share.share(),'busy');
  assert.equal(pending.length,1);
  pending[0].reject(Object.assign(new Error('cancel'),{name:'AbortError'}));
  assert.equal(await first,'cancelled');
  const second=share.share();
  assert.equal(pending.length,2);
  pending[1].resolve();
  assert.equal(await second,'shared');
});

test('copy reports success only after a confirmed write and otherwise leaves manual guidance',async()=>{
  const write=deferred();let copied;
  const ok=load({clipboard:{writeText:text=>{copied=text;return write.promise}}});
  await ok.share.share();
  const copying=ok.share.copy();
  assert.equal(ok.el('shareCopyStatus').textContent,'');
  write.resolve();
  assert.equal(await copying,true);
  assert.equal(copied,EXPECTED);
  assert.equal(ok.el('shareCopyStatus').textContent,'Invitation copied.');
  for(const nav of [{},{clipboard:{writeText:async()=>{throw new Error('denied')}}}]){
    const {share,el}=load(nav);
    await share.share();
    assert.equal(await share.copy(),false);
    assert.match(el('shareCopyStatus').textContent,/Copy is unavailable\. Select the invitation above and copy it manually\./);
    assert.equal(el('shareInvitation').textContent,EXPECTED);
  }
});

test('retrying share clears stale status; a later successful share closes the fallback',async()=>{
  let mode='fail';
  const {share,el}=load({share:async()=>{if(mode==='fail')throw new Error('boom')},clipboard:{writeText:async()=>{}}});
  await share.share();await share.copy();
  assert.equal(el('shareCopyStatus').textContent,'Invitation copied.');
  mode='ok';
  assert.equal(await share.share(),'shared');
  assert.equal(el('shareCopyStatus').textContent,'');
  assert.equal(el('shareFallback').hidden,true);
});

test('More lists six entries in approved order with Share last, reusing library-entry and an aria-hidden icon',()=>{
  const more=html.match(/<main id="more"[^>]*>([\s\S]*?)<\/main>/)[1];
  const entries=[...more.matchAll(/<button class="library-entry[^"]*"[^>]*>([\s\S]*?)<\/button>/g)].map(m=>m[1].replace(/<svg[\s\S]*?<\/svg>/g,'').replace(/<[^>]+>/g,'').trim());
  assert.deepEqual(entries,['Your progress →','Exercise Library →','Workout Patterns →','My Equipment →','Settings →','Share PickSetGo','Copy invitation']);
  const button=more.match(/<button class="library-entry share-entry"[\s\S]*?<\/button>/)[0];
  assert.match(button,/onclick="picksetgoShare\.share\(\)"/);
  assert.match(button,/<svg[^>]*aria-hidden="true"/);
  assert.doesNotMatch(button,/→|--work|orange/);
  const fallback=more.match(/<section id="shareFallback"[\s\S]*?<\/section>/)[0];
  assert.match(fallback,/ hidden>/);
  assert.match(fallback,/id="shareCopyStatus"[^>]*role="status"/);
  assert.match(html,/\.share-invitation\{[^}]*user-select:text;-webkit-user-select:text/);
  assert.ok(html.indexOf('js/share-app.js')>0);
});

test('leaving More dismisses the fallback without touching saved state',async()=>{
  const storage=new Map();
  const app=loadAppContext(storage),el=id=>app.document.getElementById(id);
  app.showScreen('more');
  await new Promise(resolve=>setImmediate(resolve)); // existing first-use explore persistence settles
  const before=JSON.stringify([...storage]);
  await app.picksetgoShare.share();
  await app.picksetgoShare.copy();
  assert.equal(JSON.stringify([...storage]),before);
  assert.equal(el('shareFallback').hidden,false);
  app.showScreen('settings');
  assert.equal(el('shareFallback').hidden,true);
  assert.equal(el('shareCopyStatus').textContent,'');
  assert.equal(JSON.stringify([...storage]),before);
});

test('static Open Graph metadata uses absolute public URLs and keeps front matter and manifest identity',()=>{
  assert.ok(html.startsWith('---\nlayout: null\n---\n'));
  const head=html.slice(0,html.indexOf('</head>'));
  const og=Object.fromEntries([...head.matchAll(/<meta property="(og:[a-z]+)" content="([^"]+)">/g)].map(m=>[m[1],m[2]]));
  assert.deepEqual(og,{'og:title':'PickSetGo – Workouts on your terms','og:description':'Varied workouts tailored to your time, equipment and fitness goals.','og:type':'website','og:url':URL,'og:image':URL+'icons/icon-512.png'});
  assert.ok(fs.statSync(path.join(root,'icons/icon-512.png')).size>0);
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.webmanifest'),'utf8'));
  assert.equal(manifest.id,'./');assert.equal(manifest.start_url,'./');
  assert.ok(manifest.icons.some(icon=>icon.src==='icons/icon-512.png'));
});

test('late share or copy results after leaving More do not reopen the fallback or set stale status',async()=>{
  const app=loadAppContext(),el=id=>app.document.getElementById(id);
  el('shareFallback').hidden=true;
  let reject,calls=0;
  app.navigator.share=()=>{calls++;return new Promise((_,fail)=>{reject=fail})};
  app.showScreen('more');
  const sharing=app.picksetgoShare.share();
  app.showScreen('settings');
  app.showScreen('more');
  assert.equal(await app.picksetgoShare.share(),'busy'); // in-flight guard survives leaving More
  reject(new Error('failed'));
  assert.equal(await sharing,'stale');
  assert.equal(el('shareFallback').hidden,true);
  assert.equal(el('shareEntry').getAttribute('aria-expanded'),'false');
  assert.equal(calls,1);

  for(const outcome of ['resolve','reject']){
    let settle;
    app.navigator.share=undefined;
    app.navigator.clipboard={writeText:()=>new Promise((ok,fail)=>{settle=outcome==='resolve'?ok:()=>fail(new Error('denied'))})};
    app.showScreen('more');
    assert.equal(await app.picksetgoShare.share(),'fallback');
    const copying=app.picksetgoShare.copy();
    app.showScreen('settings');
    settle();
    await copying;
    assert.equal(el('shareCopyStatus').textContent,'',outcome);
    assert.equal(el('shareFallback').hidden,true,outcome);
  }
});
