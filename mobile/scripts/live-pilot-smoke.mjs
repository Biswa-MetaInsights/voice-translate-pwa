import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const base='https://voicetranslator-mobile-pilot.vercel.app';
console.log('Testing the public backend configured in the default Android APK: '+base);
const origin='https://localhost';
const api=(route,options={})=>fetch(base+'/api/mobile/v1/'+route,{redirect:'error',signal:AbortSignal.timeout(45000),...options});
const post=(route,body,headers={})=>api(route,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
const outcomes=[];
async function check(name,fn){const t=Date.now();try{await fn();outcomes.push({name,pass:true,ms:Date.now()-t});console.log('PASS '+name+' '+(Date.now()-t)+'ms')}catch(e){outcomes.push({name,pass:false,ms:Date.now()-t});console.log('FAIL '+name+' '+(Date.now()-t)+'ms '+String(e.message).slice(0,200))}}
async function tokenStatus(r){if(!r.ok){const j=await r.json().catch(()=>({}));const code=typeof j.code==='string'&&/^gateway_[a-z_]+$/.test(j.code)?j.code:'unknown';throw Error('Token HTTP '+r.status+' / '+code+' / upstream '+(Number(j.upstreamStatus)||0));}assert.equal(r.status,200);}
function status(r,n){assert.equal(r.status,n,'HTTP status')}
for(const route of ['translate','transcription-token','speak','transcribe-audio','conversation-summary','report']){
 await check('preflight '+route,async()=>{const r=await api(route,{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}});status(r,204);assert.equal(r.headers.get('access-control-allow-origin'),origin);assert.equal(r.headers.get('access-control-allow-credentials'),null)});
}
await check('hostile origin rejected',async()=>status(await post('translate',{}, {Origin:'https://competitor.invalid'}),403));
await check('web route unavailable',async()=>{const r=await fetch(base+'/api/translate',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',redirect:'error',signal:AbortSignal.timeout(15000)});assert.ok([404,405].includes(r.status),'unexpected public web endpoint')});
await check('invalid input passes admission and rejects before AI',async()=>status(await post('translate',{}),400));
await check('Arabic numbers and negation',async()=>{const r=await post('translate',{text:'المبلغ ليس خمسين يورو، بل 150 يورو. الموعد الساعة 3:30 مساءً.',sourceLanguage:'ar-SA',targetLanguage:'en-US'});status(r,200);const j=await r.json();assert.match(j.translation,/150|one hundred (and )?fifty/i);assert.match(j.translation,/\b50\b|\bfifty\b/i);assert.match(j.translation,/not|isn.t|rather|instead/i);assert.match(j.translation,/3:30|three thirty/i)});
await check('Malayalam streaming translation',async()=>{const r=await post('translate',{text:'എനിക്ക് ഇന്ന് വരാൻ കഴിയില്ല. നാളെ രാവിലെ പത്ത് മണിക്ക് വരാം.',sourceLanguage:'ml-IN',targetLanguage:'en-US',stream:true});status(r,200);assert.match(r.headers.get('content-type'),/ndjson/);const events=(await r.text()).trim().split('\n').map(JSON.parse);assert.equal(events[0].type,'start');assert.ok(events.some(e=>e.type==='progress'));assert.equal(events.at(-1).type,'done');const text=events.at(-1).result.translation;assert.match(text,/today/i);assert.match(text,/tomorrow/i);assert.match(text,/can.t|cannot|unable|won.t/i);assert.match(text,/10|ten/i)});
await check('realtime token issued, without logging token',async()=>{const r=await post('transcription-token?model=whisper',{});await tokenStatus(r);const j=await r.json();assert.ok(typeof j.token==='string'&&j.token.length>10);assert.ok(typeof j.url==='string'&&j.url.startsWith('wss://'))});
await check('cloud voice MP3 response',async()=>{const r=await post('speak',{text:'The appointment is at three thirty. Not fifty, but one hundred and fifty euros.'});status(r,200);assert.match(r.headers.get('content-type'),/audio\/mpeg/);const bytes=Buffer.from(await r.arrayBuffer());assert.ok(bytes.length>1000);assert.ok(bytes.subarray(0,3).toString()==='ID3'||bytes[0]===255);await (await import('node:fs/promises')).writeFile('/tmp/vt-test-voice.mp3',bytes)});
await check('conversation summary',async()=>{const r=await post('conversation-summary',{language:'en-US',turns:[{speaker:1,language:'en-US',text:'The appointment is tomorrow at 10.'},{speaker:2,language:'en-US',text:'I agree.'}]});status(r,200);const j=await r.json();assert.ok(Array.isArray(j.points)&&j.points.length>0&&j.points.length<=6);assert.match(j.points.join(' '),/10|ten/i)});
await check('audio upload consent required',async()=>{const r=await api('transcribe-audio',{method:'POST',headers:{Origin:origin,'Content-Type':'audio/wav','X-Source-Language':'en-US'},body:await readFile('/tmp/vt-test.wav')});status(r,400)});
await check('synthetic voice note recognition',async()=>{const r=await api('transcribe-audio',{method:'POST',headers:{Origin:origin,'Content-Type':'audio/wav','X-Source-Language':'en-US','X-VoiceTranslator-Consent':'audio-v1'},body:await readFile('/tmp/vt-test.wav')});status(r,200);const j=await r.json();assert.match(j.text,/appointment/i);assert.match(j.text,/tomorrow/i);assert.match(j.text,/10|ten/i)});
await check('report validation',async()=>status(await post('report',{category:'invalid',feature:'speak'}),400));

// Feed the actual streaming recognition SDK, not a mock transcript or a token-only test.
const { experimental_streamTranscribe: streamTranscribe }=await import('ai');
const { createGateway }=await import('@ai-sdk/gateway');
const { WHISPER_MODEL,speechProviderOptions }=await import('../../lib/speech-models.js');
const { setTimeout:wait }=await import('node:timers/promises');
const fixture=await readFile('/tmp/vt-realtime.pcm');
const normalize=text=>text.toLowerCase().replace(/one hundred and fifty|one hundred fifty/g,'150').replace(/nine fifteen|9:15/g,'915').replace(/fifty/g,'50').replace(/[^a-z0-9 ]/g,' ').trim().split(/\s+/).filter(Boolean);
const reference=normalize('The amount is not fifty euros. It is one hundred and fifty euros. The appointment is tomorrow at nine fifteen.');
function wer(expected,actual){
 let row=Array.from({length:actual.length+1},(_,i)=>i);
 for(let i=0;i<expected.length;i++){const next=[i+1];for(let j=0;j<actual.length;j++)next.push(Math.min(row[j+1]+1,next[j]+1,row[j]+Number(expected[i]!==actual[j])));row=next;}
 return row.at(-1)/expected.length;
}
function noisy(pcm,snrDb){
 const out=Buffer.from(pcm);let power=0;
 for(let i=0;i<out.length;i+=2)power+=(out.readInt16LE(i)/32768)**2;
 const rms=Math.sqrt(power/(out.length/2));let seed=1234567;
 const amplitude=rms*Math.sqrt(3)/10**(snrDb/20);
 for(let i=0;i<out.length;i+=2){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const sample=out.readInt16LE(i)+32768*amplitude*(2*seed/4294967296-1);out.writeInt16LE(Math.max(-32768,Math.min(32767,Math.round(sample))),i);}
 return out;
}
async function realtime(pcm,label,maxWer,firstTextLimitMs){
 const started=performance.now();
 const response=await post('transcription-token?model=whisper',{});
 await tokenStatus(response);const j=await response.json();assert.equal(j.model,WHISPER_MODEL);assert.ok(j.token);
 const tokenMs=Math.round(performance.now()-started);
 const signal=AbortSignal.timeout(60000);let offset=0,firstAudioAt,firstTextMs;
 const audio=new ReadableStream({async pull(controller){
   if(offset>=pcm.length){controller.close();return;}
   firstAudioAt??=performance.now();
   await wait(Math.max(0,offset/48+firstAudioAt-performance.now()),undefined,{signal});
   controller.enqueue(pcm.subarray(offset,offset+960));offset+=960;
 }},{highWaterMark:0});
 try{
   const gateway=createGateway({apiKey:j.token});
   const result=streamTranscribe({model:gateway.transcriptionModel(WHISPER_MODEL),audio,inputAudioFormat:{type:'audio/pcm',rate:24000},providerOptions:speechProviderOptions('en-US',WHISPER_MODEL),abortSignal:signal});
   for await(const part of result.fullStream){if(part.type==='error')throw Error('realtime stream error');if((part.text||part.delta)?.trim())firstTextMs??=Math.round(performance.now()-firstAudioAt);}
   const actual=normalize(await result.text);const errorRate=wer(reference,actual);
   console.log(JSON.stringify({fixture:label,tokenMs,firstTextMs,wordErrorRate:errorRate,totalMs:Math.round(performance.now()-started),criticalWordsPreserved:['not','50','150','tomorrow','915'].every(word=>actual.includes(word))}));
   assert.ok(Number.isFinite(firstTextMs),'no first text');assert.ok(firstTextMs<=firstTextLimitMs,'first text exceeded latency gate');assert.ok(errorRate<=maxWer,'WER exceeds gate');assert.ok(['not','50','150','tomorrow','915'].every(word=>actual.includes(word)),'critical words missing');
 }catch{throw Error('Realtime recognition or accuracy gate failed; inspect metrics without credentials');}
}
await check('realtime actual English audio clean',()=>realtime(fixture,'clean',.2,1500));
await check('realtime actual English audio plus 10 dB synthetic noise',()=>realtime(noisy(fixture,10),'synthetic noise 10 dB',.4,2500));

console.log(JSON.stringify({total:outcomes.length,passed:outcomes.filter(x=>x.pass).length,outcomes}));
if(outcomes.some(x=>!x.pass))process.exitCode=1;
