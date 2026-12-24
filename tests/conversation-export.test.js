import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createConversationMp3,conversationText} from '../src/conversation-export.js';
import {createMp3Encoder} from '../src/mp3-encoder.js';

const turns=[{source:'Bonjour.',translation:'Hello.'},{source:'Merci.',translation:'Thank you.'}];
function harness(){
  const state={closed:false,terminated:false,requests:[],encoded:0};
  const worker={postMessage({id,type}){
    if(type==='encode')state.encoded++;
    queueMicrotask(()=>worker.onmessage({data:{id,parts:type==='finish'?[new Uint8Array([0xff,0xfb,1,2])]:undefined}}));
  },terminate(){state.terminated=true}};
  return {state,options:{
    audioContextFactory:()=>({sampleRate:24000,decodeAudioData:async()=>({getChannelData:()=>new Float32Array(24000)}),close:async()=>{state.closed=true}}),
    workerFactory:()=>worker,
    fetchImpl:async(url,options)=>{state.requests.push({url,body:JSON.parse(options.body)});return new Response(new Uint8Array([1,2]),{headers:{'Content-Type':'audio/mpeg'}})}
  }};
}

test('conversation export preserves both sides in speaking order and offers translation only',()=>{
  assert.equal(conversationText(turns),'Bonjour.\n\nHello.\n\nMerci.\n\nThank you.');
  assert.equal(conversationText(turns,'translation'),'Hello.\n\nThank you.');
});
test('MP3 export fetches speech, encodes it off the main thread and closes resources',async()=>{
  const {state,options}=harness(),progress=[];
  const result=await createConversationMp3(turns,{...options,onProgress:x=>progress.push(x)});
  assert.equal(result.type,'audio/mpeg');assert.equal(result.size,4);
  assert.equal(state.requests[0].url,'/api/speak');assert.equal(state.requests[0].body.text,conversationText(turns));
  assert.equal(state.encoded,1);assert.equal(state.closed,true);assert.equal(state.terminated,true);
  assert.deepEqual(progress.at(-1),{completed:1,total:1});
});
test('long conversations are chunked without losing either side',async()=>{
  const {state,options}=harness();
  const long=[{source:'Bonjour '.repeat(500).trim(),translation:'Hello '.repeat(500).trim()}];
  await createConversationMp3(long,options);
  assert.ok(state.requests.length>1);assert.ok(state.requests.every(x=>x.body.text.length<=2400));
  assert.equal(state.requests.map(x=>x.body.text).join(' ').replace(/\s+/g,' '),conversationText(long).replace(/\s+/g,' '));
});
test('empty conversations never request audio',async()=>{
  const {state,options}=harness();await assert.rejects(()=>createConversationMp3([],options),/no completed conversation/);
  assert.equal(state.requests.length,0);
});
test('Arabic and English export preserves every source and translation across chunk boundaries',async()=>{
  const bilingual=[
    {source:'لا تلغوا الموعد. الرسوم مئة وخمسون درهمًا، وليست خمسين. '.repeat(55),translation:'Do not cancel the appointment. The fee is 150 dirhams, not 50. '.repeat(55)},
    {source:'Move the session to Thursday at 10:30, not Friday. '.repeat(40),translation:'انقلوا الجلسة إلى الخميس الساعة العاشرة والنصف، وليس الجمعة. '.repeat(40)}
  ];
  for(const mode of ['both','translation']){
    const {state,options}=harness();await createConversationMp3(bilingual,{...options,mode});
    assert.ok(state.requests.length>1);assert.ok(state.requests.every(r=>r.body.text.length<=2400));
    assert.equal(state.requests.map(r=>r.body.text).join(' ').replace(/\s+/gu,' ').trim(),conversationText(bilingual,mode).replace(/\s+/gu,' ').trim());
    assert.equal(state.encoded,state.requests.length);assert.equal(state.closed,true);assert.equal(state.terminated,true);
  }
});
test('a later speech failure rejects the entire MP3 instead of returning partial success',async()=>{
  const {state,options}=harness();let count=0;
  await assert.rejects(()=>createConversationMp3([{source:'لا تلغوا الموعد. '.repeat(700),translation:'Do not cancel. '.repeat(700)}],{
    ...options,fetchImpl:async(...args)=>++count===2?new Response('{}',{status:502}):options.fetchImpl(...args)
  }),/Could not generate/);
  assert.equal(count,2);assert.equal(state.encoded,1);assert.equal(state.closed,true);assert.equal(state.terminated,true);
});
test('cancellation remains effective while speech response bytes are downloading',async()=>{
  const {state,options}=harness(),controller=new AbortController();let started;
  const ready=new Promise(r=>started=r);
  const task=createConversationMp3(turns,{...options,signal:controller.signal,fetchImpl:async(_,opts)=>({
    ok:true,headers:new Headers({'content-type':'audio/mpeg'}),arrayBuffer:()=>{started();return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true}))}
  })});
  const rejected=assert.rejects(task,{name:'AbortError'});await ready;controller.abort();await rejected;
  assert.equal(state.encoded,0);assert.equal(state.closed,true);assert.equal(state.terminated,true);
});
test('a decode failure cannot produce a downloadable MP3 and releases resources',async()=>{
  const {state,options}=harness();
  options.audioContextFactory=()=>({sampleRate:24000,decodeAudioData:async()=>{throw new Error('Malformed audio')},close:async()=>{state.closed=true}});
  await assert.rejects(()=>createConversationMp3(turns,options),/Malformed audio/);
  assert.equal(state.encoded,0);assert.equal(state.closed,true);assert.equal(state.terminated,true);
});
test('voice service errors are surfaced and never downloaded as an MP3',async()=>{
  const {state,options}=harness();
  await assert.rejects(()=>createConversationMp3(turns,{...options,fetchImpl:async()=>new Response('{}',{status:429})}),/busy/);
  assert.equal(state.closed,true);assert.equal(state.terminated,true);
});
test('cancellation aborts an in-flight download without affecting microphone resources',async()=>{
  const {state,options}=harness(),controller=new AbortController();let requestSignal,started;
  const ready=new Promise(resolve=>started=resolve);
  const task=createConversationMp3(turns,{...options,signal:controller.signal,fetchImpl:async(_,opts)=>{
    requestSignal=opts.signal;started();return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(new DOMException('Cancelled','AbortError')),{once:true}));
  }});
  const rejected=assert.rejects(task,{name:'AbortError'});await ready;controller.abort();await rejected;
  assert.equal(requestSignal.aborted,true);assert.equal(state.closed,true);assert.equal(state.terminated,true);
});
test('the actual encoder produces one decodable MP3 containing every audio chunk',t=>{
  if(spawnSync('ffprobe',['-version']).error){t.skip('ffprobe is not installed');return;}
  const rate=24000,encoder=createMp3Encoder(rate),tone=hz=>Float32Array.from({length:rate},(_,i)=>.2*Math.sin(2*Math.PI*hz*i/rate));
  encoder.add(tone(440));encoder.add(tone(880));
  const path=mkdtempSync(join(tmpdir(),'vt-mp3-'));
  try{
    const file=join(path,'conversation.mp3');writeFileSync(file,Buffer.concat(encoder.finish().map(x=>Buffer.from(x))));
    const probe=spawnSync('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',file],{encoding:'utf8'});
    assert.equal(probe.status,0,probe.stderr);const duration=Number(probe.stdout.trim());
    assert.ok(duration>=2&&duration<2.2,'both one-second audio chunks must be present');
    const decode=spawnSync('ffmpeg',['-v','error','-i',file,'-f','s16le','-ac','1','-ar',String(rate),'-']);
    assert.equal(decode.status,0);assert.ok(decode.stdout.length>=rate*2*2);
  }finally{rmSync(path,{recursive:true,force:true});}
});
