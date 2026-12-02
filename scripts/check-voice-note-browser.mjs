const { chromium } = await import(process.env.VOICE_NOTE_PLAYWRIGHT_MODULE || 'playwright');
import assert from 'node:assert/strict';
const binary = process.env.VOICE_NOTE_CHROMIUM_MODULE ? (await import(process.env.VOICE_NOTE_CHROMIUM_MODULE)).default : null;
const { spawn } = await import('node:child_process');
const { fileURLToPath } = await import('node:url');
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4175','--strictPort'], { cwd:projectRoot, stdio:['ignore','pipe','pipe'] });
await new Promise((resolve,reject)=>{server.stdout.on('data',d=>{if(String(d).includes('Local:'))resolve();});server.on('exit',c=>reject(new Error('Vite exited '+c)));setTimeout(()=>reject(new Error('Vite startup timeout')),10000).unref();});
process.on('exit',()=>server.kill());
const browser=await chromium.launch({executablePath:binary ? await binary.executablePath() : process.env.PLAYWRIGHT_EXECUTABLE_PATH,headless:true,args:binary?.args || ['--no-sandbox']});
const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
let uploads=0,translations=0;const errors=[];
context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
await context.route('**/api/transcribe-audio',async route=>{uploads++;await route.fulfill({json:{text:'الموعد يوم الجمعة الساعة 10:30'}});});
await context.route('**/api/translate',async route=>{translations++;await route.fulfill({json:{translation:'The appointment is on Friday at 10:30.',targetLanguage:'en-US',needsReview:false}});});
const page=await context.newPage();
await page.addInitScript(()=>{
  if (navigator.mediaDevices && !navigator.mediaDevices.getDisplayMedia) {
    navigator.mediaDevices.getDisplayMedia=()=>Promise.reject(new Error('Capture is outside this test'));
  }
});
const origin='http://127.0.0.1:4175';
for (const width of [320,375,390,414]) {
  await page.setViewportSize({width,height:844});
  await page.goto(origin);
  const modes=await page.locator('.sourceBtn').evaluateAll(buttons=>buttons.map(button=>{
    const rect=button.getBoundingClientRect();
    const text=document.createRange();
    text.selectNodeContents(button);
    const label=text.getBoundingClientRect();
    return {width:rect.width,height:rect.height,top:rect.top,size:getComputedStyle(button).fontSize,lines:text.getClientRects().length,labelFits:label.left>=rect.left&&label.right<=rect.right};
  }));
  assert.equal(modes.length,3);
  assert.ok(modes.every(mode=>Math.abs(mode.width-modes[0].width)<1&&mode.height===modes[0].height&&mode.top===modes[0].top&&mode.size===modes[0].size&&mode.lines===1&&mode.labelFits),JSON.stringify({width,modes}));
  const importButton=await page.getByRole('link',{name:'Import audio'}).boundingBox();
  const selector=await page.locator('.sourceMode').boundingBox();
  assert.ok(importButton.y>=selector.y+selector.height);
}
assert.equal(await page.locator('#meetingSourceBtn').innerText(),'Meeting audio');
const modes=page.getByRole('group',{name:'Translation mode'});
const menuTop=(await modes.boundingBox()).y;
const microphone=modes.getByRole('button',{name:'Microphone'});
const conversation=modes.getByRole('button',{name:'Conversation'});
const meeting=modes.getByRole('button',{name:'Meeting audio'});
const style=button=>button.evaluate(element=>{
  const css=getComputedStyle(element);
  return [css.appearance,css.backgroundColor,css.borderRadius,css.fontSize,css.borderColor,css.boxShadow];
});
const selectedStyle=await style(microphone);
assert.deepEqual(selectedStyle.slice(0,4),(await style(conversation)).slice(0,4));
await meeting.click();
assert.equal(await meeting.getAttribute('aria-pressed'),'true');
assert.deepEqual(await style(meeting),selectedStyle);
assert.equal((await modes.boundingBox()).y,menuTop);
await conversation.click();
assert.equal(await conversation.getAttribute('aria-pressed'),'true');
assert.equal(await microphone.getAttribute('aria-pressed'),'false');
assert.deepEqual(await style(conversation),selectedStyle);
assert.equal((await modes.boundingBox()).y,menuTop);
await microphone.click();
assert.equal(await microphone.getAttribute('aria-pressed'),'true');
await page.getByRole('link',{name:'Import audio'}).click();
await page.waitForURL(origin+'/voice-note.html');
const b=Buffer.alloc(100);b.write('OggS');b.write('OpusHead',28);
assert.equal(await page.locator('#voiceNoteSource').inputValue(),'ar-SA');assert.equal(await page.locator('#voiceNoteTarget').inputValue(),'en-US');
await page.locator('#voiceNoteFile').setInputFiles({name:'sample.opus',mimeType:'audio/ogg',buffer:b});
await page.waitForFunction(()=>!document.getElementById('clearNote').disabled);
assert.equal(uploads,0);assert.equal(await page.locator('#translateNote').isDisabled(),true);
await page.locator('#voiceNoteConsent').check();await page.locator('#translateNote').click();
await page.waitForFunction(()=>document.getElementById('noteTranslation').textContent.includes('Friday'));
assert.equal(uploads,1);assert.equal(translations,1);
assert.equal(await page.locator('#noteTranscript').innerText(),'الموعد يوم الجمعة الساعة 10:30');
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
const listen=page.getByRole('button',{name:'Listen to translation'});
assert.ok(await listen.isVisible());
assert.equal(await page.evaluate(()=>document.activeElement.id),'resultTitle');
let speechRequests=0;
await context.route('**/api/speak',async route=>{
  speechRequests++;
  assert.equal(route.request().postDataJSON().language,'en-US');
  const wave=Buffer.alloc(8044);
  wave.write('RIFF');wave.writeUInt32LE(8036,4);wave.write('WAVEfmt ',8);
  wave.writeUInt32LE(16,16);wave.writeUInt16LE(1,20);wave.writeUInt16LE(1,22);
  wave.writeUInt32LE(8000,24);wave.writeUInt32LE(16000,28);wave.writeUInt16LE(2,32);
  wave.writeUInt16LE(16,34);wave.write('data',36);wave.writeUInt32LE(8000,40);
  await route.fulfill({contentType:'audio/wav',body:wave});
});
await page.evaluate(()=>{
  const player=document.getElementById('translatedNoteAudio');
  player.play=()=>{
    delete player.play;
    return Promise.reject(new DOMException('User action required','NotAllowedError'));
  };
});
await listen.click();
await page.getByText('Tap Play to listen.',{exact:true}).waitFor();
const player=page.locator('#translatedNoteAudio');
assert.ok(await player.isVisible());
await player.evaluate(audio=>audio.play());
await page.waitForFunction(()=>document.getElementById('translatedNoteAudio').ended);
assert.ok(await player.isVisible());
assert.match(await player.getAttribute('src'),/^blob:/);
assert.equal(speechRequests,1);

if (process.env.VOICE_NOTE_SCREENSHOT) await page.screenshot({path:process.env.VOICE_NOTE_SCREENSHOT,fullPage:true});
await page.locator('#voiceNoteTarget').selectOption('fr-FR');assert.equal(await page.locator('#noteResults').isHidden(),true);
assert.equal(await player.getAttribute('src'),null);
await page.locator('#clearNote').click();assert.equal(await page.locator('#voiceNoteConsent').isChecked(),false);
assert.equal(await page.locator('#originalNoteAudio').getAttribute('src'),null);
await context.close();
// Exercise the installed worker handoff via an actual multipart navigation, without using WhatsApp or external services.
const shareContext=await browser.newContext({viewport:{width:390,height:844}});
const sharePage=await shareContext.newPage();let externalUploads=0;
await shareContext.route('**/api/transcribe-audio',route=>{externalUploads++;return route.fulfill({json:{text:'fixture'}});});
await sharePage.goto('http://127.0.0.1:4175/voice-note.html');
await sharePage.evaluate(async()=>{await navigator.serviceWorker.ready;if(!navigator.serviceWorker.controller)await new Promise(r=>navigator.serviceWorker.addEventListener('controllerchange',r,{once:true}));});
await sharePage.evaluate(()=>{const f=document.createElement('form');f.action='/voice-note.html';f.method='POST';f.enctype='multipart/form-data';const input=document.createElement('input');input.type='file';input.name='audio';f.append(input);document.body.append(f);f.id='syntheticShare';});
await sharePage.locator('#syntheticShare input').setInputFiles({name:'shared.opus',mimeType:'audio/ogg',buffer:b});
await Promise.all([sharePage.waitForNavigation(),sharePage.evaluate(()=>document.getElementById('syntheticShare').submit())]);
await sharePage.waitForFunction(()=>document.getElementById('selectedNote').textContent.includes('shared.opus'));
assert.equal(externalUploads,0);assert.equal(await sharePage.locator('#voiceNoteConsent').isChecked(),false);
assert.equal(new URL(sharePage.url()).hash,'');
assert.equal(await sharePage.evaluate(async()=>{const names=await caches.keys();for(const n of names){const c=await caches.open(n);for(const req of await c.keys())if(req.url.includes('share=')||req.url.includes('api/transcribe'))return true;}return false;}),false);
await shareContext.close();await browser.close();assert.deepEqual(errors,[]);
console.log('Browser checks passed: mobile upload/consent/translation/clear, preserved live controls, actual service-worker share handoff with no automatic upload.');

server.kill();
