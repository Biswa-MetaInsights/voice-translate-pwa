// Offline by default: unchanged export/UI -> revised route -> installed SDK ->
// synthetic MP3 -> real decode/worker/download. --live explicitly opts into
// provider calls with a capped test credential; upstream recognition/translation
// remain mocked in both modes. Human pronunciation review remains separate.
import assert from 'node:assert/strict';
import http from 'node:http';
import vm from 'node:vm';
import {readFile,mkdtemp,mkdir,copyFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createServer} from 'vite';
import {createGateway} from '@ai-sdk/gateway';
import {generateSpeech} from 'ai';
import {conversationText} from '../src/conversation-export.js';
import {splitPhrases} from '../src/translation-client.js';
import {prepareSpeechText} from '../lib/speech-output.js';
import liveHandler from '../api/speak.js';
const live=process.argv.includes('--live');
if(live)assert.ok(process.env.AI_GATEWAY_API_KEY,'Live browser checks require a dedicated capped test key.');
const {chromium}=await import(process.env.VOICE_NOTE_PLAYWRIGHT_MODULE||'playwright');
const output=resolve(process.env.TTS_CHECK_OUTPUT||await mkdtemp(join(tmpdir(),'vt-tts-check-')));
await mkdir(output,{recursive:true});
const tones=await Promise.all(['speech-tone.mp3','speech-tone-high.mp3'].map(n=>readFile(new URL('../tests/fixtures/'+n,import.meta.url))));
const source=(await readFile(new URL('../api/speak.js',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'').replace('export default async function handler','async function handler');
let behavior='ok',requests=[],aborted=0,providerStarted,liveCharacters=0;
function makeHandler(){
  if(live)return liveHandler;
  const c=vm.createContext({Buffer,prepareSpeechText,AbortController,AbortSignal,process:{env:{AI_GATEWAY_API_KEY:'synthetic-local-test'}},console:{error(){}},generateSpeech,
    createGateway:settings=>createGateway({...settings,fetch:async(url,options)=>{
      const body=JSON.parse(options.body),index=requests.length;
      assert.equal(options.headers['ai-model-id'],'spacexai/grok-tts');
      assert.equal(body.voice,'ara');assert.equal(body.language,'auto');assert.equal(body.outputFormat,'mp3');
      requests.push(body.text);
      if(behavior==='fail'||behavior==='fail-later'&&index===1)return Response.json({error:'Synthetic provider failure'},{status:503});
      if(behavior==='hang'){providerStarted?.();return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>{aborted++;reject(options.signal.reason)},{once:true}));}
      if(behavior==='invalid'||behavior==='invalid-later'&&index===1)return Response.json({audio:Buffer.from('not an MP3').toString('base64'),warnings:[]});
      return Response.json({audio:tones[index%2].toString('base64'),warnings:[]});
    }})});
  vm.runInContext(source,c);return c.handler;
}
const vite=await createServer({server:{middlewareMode:true},appType:'mpa',logLevel:'error'});
let handler=makeHandler();
const harness=`<!doctype html><meta charset="utf-8"><title>Offline speech export integration</title>
<button id="download">Download MP3</button><button id="cancel">Cancel</button><div id="status"></div>
<script type="module">
import {createConversationMp3} from '/src/conversation-export.js';
let controller;
window.turns=[];window.mode='both';window.finished=false;
document.getElementById('download').onclick=async()=>{
 window.finished=false;controller=new AbortController();document.getElementById('status').textContent='Working';
 try{const blob=await createConversationMp3(window.turns,{mode:window.mode,signal:controller.signal});
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='synthetic-integration.mp3';a.click();URL.revokeObjectURL(a.href);
 document.getElementById('status').textContent='Downloaded';
 }catch(e){document.getElementById('status').textContent=e.name+': '+e.message;}finally{window.finished=true;}
};
document.getElementById('cancel').onclick=()=>controller.abort();
</script>`;
const server=http.createServer(async(req,res)=>{
  if(req.url==='/speech-output-check'){
    const transformed=await vite.transformIndexHtml(req.url,harness);res.setHeader('content-type','text/html');res.end(transformed);return;
  }
  if(req.url==='/api/speak'){
    try{
      const chunks=[];for await(const chunk of req)chunks.push(chunk);req.body=JSON.parse(Buffer.concat(chunks).toString());
      res.status=code=>{res.statusCode=code;return res};res.json=body=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(body));return res};res.send=body=>{res.end(body);return res};
      if(live){const spoken=prepareSpeechText(req.body.text);liveCharacters+=spoken.length;if(liveCharacters>12000){res.status(429).json({error:'Local browser test budget reached'});return;}requests.push(spoken);}
      await handler(req,res);
    }catch{if(!res.destroyed){res.statusCode=500;res.end('Local harness error')}}return;
  }
  vite.middlewares(req,res,()=>{res.statusCode=404;res.end()});
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
const results=[];
try{
  const context=await browser.newContext({acceptDownloads:true});const page=await context.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/speech-output-check');await page.waitForFunction(()=>window.mode==='both');
  const bilingual=[{source:'لا تلغوا الموعد. الرسوم مئة وخمسون درهمًا، وليست خمسين.',translation:'Do not cancel the appointment. The fee is 150 dirhams, not 50.'},
    {source:'Move the session to Thursday at 10:30, not Friday.',translation:'انقلوا الجلسة إلى الخميس الساعة العاشرة والنصف، وليس الجمعة.'}];
  const numeric=[{source:'الرسوم ١٥٠ AED، وليست ٥١ أو ٥٠. الموعد 10:30 صباحًا.',translation:'Read [pause] and <whisper>quiet</whisper> literally. The fee is 150, not 51.'}];
  for(const [name,turns,mode] of [['short-bilingual',bilingual,'both'],['translation-only',bilingual,'translation'],['numbers-and-literal-text',numeric,'both'],['long-bilingual',bilingual.map(t=>({source:(t.source+' ').repeat(live?12:50),translation:(t.translation+' ').repeat(live?12:50)})),'both']]){
    requests=[];handler=makeHandler();await page.evaluate(({turns,mode})=>{window.turns=turns;window.mode=mode},{turns,mode});
    const download=page.waitForEvent('download');download.catch(()=>{});await page.click('#download');
    await page.waitForFunction(()=>window.finished);assert.equal(await page.textContent('#status'),'Downloaded',JSON.stringify({name,requests,errors,status:await page.textContent('#status')}));
    const d=await download;const target=join(output,name+(live?'-live.mp3':'-synthetic.mp3'));await d.saveAs(target);
    assert.equal(await d.failure(),null);
    const expected=splitPhrases(conversationText(turns,mode)).map(prepareSpeechText);assert.deepEqual(requests,expected);
    const probe=spawnSync('ffprobe',['-v','error','-show_entries','stream=codec_name,sample_rate,channels:format=duration','-of','json',target],{encoding:'utf8'});
    assert.equal(probe.status,0,probe.stderr);const meta=JSON.parse(probe.stdout);assert.equal(meta.streams[0].codec_name,'mp3');assert.equal(Number(meta.streams[0].sample_rate),24000);
    const decode=spawnSync('ffmpeg',['-v','error','-i',target,'-f','null','-'],{encoding:'utf8'});assert.equal(decode.status,0,decode.stderr);
    const duration=Number(meta.format.duration);assert.ok(duration>0);if(!live)assert.ok(duration>=requests.length*0.25&&duration<requests.length*0.5+0.2);
    results.push({test:name,status:'PASS',synthetic:!live,chunks:requests.length,durationSeconds:duration,file:target,text:conversationText(turns,mode),spokenChunks:[...requests]});
  }
  if(!live){
  for(const failure of ['fail','invalid','fail-later','invalid-later']){
    behavior=failure;requests=[];handler=makeHandler();let downloads=0;const listener=()=>downloads++;page.on('download',listener);
    await page.click('#download');await page.waitForFunction(()=>window.finished);assert.notEqual(await page.textContent('#status'),'Downloaded');assert.equal(downloads,0);page.off('download',listener);
    if(failure.endsWith('later'))assert.equal(requests.length,2);
    results.push({test:failure+'-no-download',status:'PASS',synthetic:true});
  }
  behavior='ok';requests=[];handler=makeHandler();let excessiveDownloads=0;const excessiveListener=()=>excessiveDownloads++;page.on('download',excessiveListener);
  await page.evaluate(()=>{window.turns=[{source:'['.repeat(3000),translation:''}];window.mode='both'});
  await page.click('#download');await page.waitForFunction(()=>window.finished);assert.notEqual(await page.textContent('#status'),'Downloaded');assert.equal(excessiveDownloads,0);assert.equal(requests.length,0);page.off('download',excessiveListener);
  results.push({test:'expanded-input-no-provider-or-download',status:'PASS',synthetic:true});
  await page.evaluate(turns=>{window.turns=turns;window.mode='both'},bilingual);
  behavior='hang';requests=[];handler=makeHandler();let downloads=0;const listener=()=>downloads++;page.on('download',listener);
  const started=new Promise(resolve=>providerStarted=resolve);
  await page.click('#download');await Promise.race([started,new Promise((_,reject)=>setTimeout(()=>reject(new Error('Provider request did not start')),10000).unref())]);await page.click('#cancel');await page.waitForFunction(()=>window.finished);await page.waitForTimeout(100);
  assert.match(await page.textContent('#status'),/AbortError/);assert.equal(downloads,0);assert.ok(aborted>0);page.off('download',listener);
  results.push({test:'cancel-aborts-provider-no-download',status:'PASS',synthetic:true});
  }
  behavior='ok';requests=[];handler=makeHandler();
  const note=await context.newPage();note.on('pageerror',e=>errors.push(e.message));
  let observedTranslation='';
  await context.route('**/api/transcribe-audio',route=>route.fulfill({json:{text:'Synthetic source only'}}));
  await context.route('**/api/translate',route=>route.fulfill({json:{translation:observedTranslation,targetLanguage:route.request().postDataJSON().targetLanguage,needsReview:false}}));
  for(const [name,target,text] of [['English','en-US',bilingual[0].translation],['Arabic','ar-SA',bilingual[1].translation]]){
    observedTranslation=text;requests=[];handler=makeHandler();await note.goto(origin+'/voice-note.html');
    await note.locator('#voiceNoteTarget').selectOption(target);await note.locator('#voiceNoteFile').setInputFiles({name:'synthetic.mp3',mimeType:'audio/mpeg',buffer:tones[0]});
    await note.locator('#voiceNoteConsent').check();await note.locator('#translateNote').click();await note.waitForFunction(t=>document.getElementById('noteTranslation').textContent===t,text);
    await note.getByRole('button',{name:'Listen to translation'}).click();await note.waitForFunction(()=>document.getElementById('translatedNoteAudio').ended);
    const state=await note.locator('#translatedNoteAudio').evaluate(a=>({duration:a.duration,error:a.error?.message,readyState:a.readyState}));
    assert.ok(state.duration>0.2);assert.equal(state.error,undefined);assert.deepEqual(requests,[prepareSpeechText(text)]);
    await note.locator('#translatedNoteAudio').evaluate(a=>a.play());await note.waitForFunction(()=>document.getElementById('translatedNoteAudio').ended);assert.equal(requests.length,1);
    results.push({test:name+'-voice-note-actual-UI-playback-and-replay',status:'PASS',synthetic:!live,durationSeconds:state.duration});
  }
  assert.deepEqual(errors,[]);await context.close();
  await writeFile(join(output,'browser-results.json'),JSON.stringify({kind:live?'Live TTS/browser integration; upstream recognition and translation are mocked, human listening pending':'offline integration with synthetic tones; no provider pronunciation validation',liveCharacters,results},null,2));
  console.log(JSON.stringify({passed:results.length,output,results},null,2));
}finally{await browser.close();await vite.close();await new Promise(r=>server.close(r));}
