// One short-lived, single-use token request initiated by an explicit,
// consented mobile gesture. No microphone capture or background polling.
export function createSpeechTokenPreparation({now=Date.now,ttlMs=4000,setTimer=setTimeout,clearTimer=clearTimeout}={}){
  let pending=null;
  function clear(){
    if(!pending)return;
    const item=pending;pending=null;clearTimer(item.timer);item.controller.abort();
  }
  function prepare(url,fetchImpl=fetch){
    if(pending&&pending.url===url&&now()-pending.started<ttlMs)return;
    clear();
    const controller=new AbortController();
    const item={url,controller,started:now(),timer:null,task:null};
    pending=item;
    item.timer=setTimer(()=>{if(pending===item)clear();},ttlMs);
    item.task=Promise.resolve().then(()=>fetchImpl(url,{method:'POST',signal:controller.signal}))
      .then(async response=>({response,data:await response.json().catch(()=>({}))}))
      .catch(error=>({error}));
  }
  function take(url,signal){
    if(!pending)return null;
    if(pending.url!==url||now()-pending.started>=ttlMs||signal?.aborted){clear();return null;}
    const item=pending;pending=null;clearTimer(item.timer);
    const abort=()=>item.controller.abort();
    signal?.addEventListener('abort',abort,{once:true});
    return item.task.finally(()=>signal?.removeEventListener('abort',abort));
  }
  return {prepare,take,clear};
}
export const mobileSpeechPreparation=createSpeechTokenPreparation();
export function preparedSpeechUrl(search=''){
  return '/api/transcription-token'+(new URLSearchParams(search).get('speech')==='whisper'?'?model=whisper':'');
}
