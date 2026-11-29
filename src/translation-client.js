// A bounded worker pool prevents one slow phrase blocking all later requests.
// Results are committed in speaking order; pending phrases can be coalesced.
export class OrderedTranslationQueue {
  constructor({run,onProgress=()=>{},onCommit=()=>{},onPending=()=>{},concurrency=2,coalesce=true}) {
    Object.assign(this,{run,onProgress,onCommit,onPending,concurrency,coalesce});
    this.pending=[];this.active=new Map();this.finished=new Map();this.nextId=0;this.nextCommit=0;this.generation=0;
  }
  push(job) {
    const tail=this.pending.at(-1);
    if(this.coalesce&&tail&&tail.sourceLanguage===job.sourceLanguage&&tail.targetLanguage===job.targetLanguage&&tail.quality===job.quality&&tail.voiceGeneration===job.voiceGeneration&&tail.text.length+job.text.length+1<=2800){
      tail.text+=' '+job.text;
    }else this.pending.push({...job,id:this.nextId++});
    this.pump();
  }
  clear() {
    this.generation++;
    for(const controller of this.active.values())controller.abort();
    this.pending=[];this.active.clear();this.finished.clear();this.nextId=0;this.nextCommit=0;this.onPending(0);
  }
  pump() {
    const generation=this.generation;
    while(this.active.size<this.concurrency&&this.pending.length){
      const job=this.pending.shift(),controller=new AbortController();
      this.active.set(job.id,controller);
      Promise.resolve().then(()=>this.run(job,controller.signal,text=>{
        if(generation===this.generation&&job.id===this.nextCommit)this.onProgress(text,job);
      })).then(result=>this.finish(generation,job,{result}),error=>this.finish(generation,job,{error}));
    }
    this.onPending(this.pending.length+this.active.size+this.finished.size);
  }
  finish(generation,job,outcome) {
    if(generation!==this.generation)return;
    this.active.delete(job.id);this.finished.set(job.id,{job,...outcome});
    while(this.finished.has(this.nextCommit)){
      const item=this.finished.get(this.nextCommit);this.finished.delete(this.nextCommit++);this.onCommit(item);
    }
    this.pump();
  }
}

export function splitPhrases(text,limit=2400) {
  const chunks=[];let rest=text.trim();
  while(rest.length>limit){
    let end=rest.lastIndexOf(' ',limit);
    if(end<limit/2)end=limit;
    // Do not split a Unicode surrogate pair.
    if(/[\uD800-\uDBFF]/.test(rest[end-1]))end--;
    chunks.push(rest.slice(0,end));rest=rest.slice(end).trimStart();
  }
  if(rest)chunks.push(rest);return chunks;
}

export async function requestTranslation(payload,{signal,onProgress=()=>{},fetchImpl=fetch}={}) {
  const controller=new AbortController();
  const abort=()=>controller.abort();
  if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(abort,23_000);
  try{
    const options={
      method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
      body:JSON.stringify({...payload,stream:true})
    };
    for(let attempt=0;;attempt++){
      controller.signal.throwIfAborted();
      try{
        const response=await fetchImpl('/api/translate',options);
        if(attempt===0&&[502,503,504].includes(response.status)){
          void response.body?.cancel().catch(()=>{});
          continue;
        }
        return await readTranslationResponse(response,payload,onProgress);
      }catch(error){
        controller.signal.throwIfAborted();
        // A dropped connection can interrupt the body after headers arrive.
        // Progress is a replaceable draft. Only the final result is committed.
        if(attempt!==0||!(error instanceof TypeError||error.name==='IncompleteTranslationStream'))throw error;
      }
    }
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
}

async function readTranslationResponse(response,payload,onProgress) {
  if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'Translation failed')}
  if(!response.headers.get('content-type')?.includes('application/x-ndjson')){
    const result=await response.json();
    if(result.targetLanguage&&result.targetLanguage!==payload.targetLanguage)throw new Error('Translation language changed during the request');
    return result;
  }
  const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',result;
  const accept=line=>{
    if(!line.trim())return;
    const event=JSON.parse(line);
    if(event.type==='error')throw new Error(event.error||'Translation failed');
    if(event.type==='progress'){
      if(event.targetLanguage&&event.targetLanguage!==payload.targetLanguage)throw new Error('Translation language changed during the request');
      onProgress(event.translation);
    }
    if(event.type==='reset')onProgress('');
    if(event.type==='done')result=event.result;
  };
  try{
    while(!result){
      const {value,done}=await reader.read();
      buffer+=decoder.decode(value,{stream:!done});
      let newline;while((newline=buffer.indexOf('\n'))>=0){accept(buffer.slice(0,newline));buffer=buffer.slice(newline+1)}
      if(done)break;
    }
    accept(buffer);
    if(!result){
      const error=new Error('Translation stream ended early');
      error.name='IncompleteTranslationStream';
      throw error;
    }
    if(!result.translation)throw new Error('No translation returned');
    if(result.targetLanguage&&result.targetLanguage!==payload.targetLanguage)throw new Error('Translation language changed during the request');
    return result;
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}
