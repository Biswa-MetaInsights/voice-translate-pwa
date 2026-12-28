import { expected } from './credential.ts';
const json = (body: unknown, status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
async function valid(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)||!/^[a-f0-9]{64}$/.test(expected)) return false;
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)));
  const hex = Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  let diff=0; for(let i=0;i<64;i++) diff|=hex.charCodeAt(i)^expected.charCodeAt(i);
  return diff===0;
}
async function boundedBody(req: Request) {
  if (!req.body) throw Error();
  const reader=req.body.getReader(), chunks: Uint8Array[]=[]; let size=0;
  try { for(;;) { const {done,value}=await reader.read(); if(done)break; size+=value.length; if(size>8192){await reader.cancel();throw Error();} chunks.push(value); } }
  finally {reader.releaseLock();}
  const buffer=new Uint8Array(size);let offset=0;for(const c of chunks){buffer.set(c,offset);offset+=c.length;}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer));
}
Deno.serve(async req=>{
  if(req.method!=='POST')return json({error:'method_not_allowed'},405);
  if(!await valid(req.headers.get('x-vt-control-key')||''))return json({error:'unauthorized'},401);
  try {
    const {name,body}=await boundedBody(req);
    let params: Record<string,unknown>;
    if(name==='vt_mobile_admit'){
      if(!body||typeof body.p_fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(body.p_fingerprint)||!Number.isInteger(body.p_minute_limit)||body.p_minute_limit<1||body.p_minute_limit>60||!Number.isInteger(body.p_daily_limit)||body.p_daily_limit<1||body.p_daily_limit>1000)return json({error:'invalid_request'},400);
      params={p_fingerprint:body.p_fingerprint,p_minute_limit:body.p_minute_limit,p_daily_limit:body.p_daily_limit};
    }else if(name==='vt_mobile_report'){
      if(!body||!['offensive','unsafe','incorrect','privacy','other'].includes(body.p_category)||!['speak','conversation','voice-note'].includes(body.p_feature)||typeof body.p_details!=='string'||body.p_details.length>1000)return json({error:'invalid_request'},400);
      params={p_category:body.p_category,p_feature:body.p_feature,p_details:body.p_details};
    }else return json({error:'invalid_operation'},400);
    const url=Deno.env.get('SUPABASE_URL');
    const keys=Deno.env.get('SUPABASE_SECRET_KEYS');
    const key=(keys?JSON.parse(keys).default:null)||Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if(!url||!key)return json({error:'unavailable'},503);
    const headers:Record<string,string>={apikey:key,'Content-Type':'application/json'};
    if(!key.startsWith('sb_secret_'))headers.Authorization='Bearer '+key;
    const upstream=await fetch(url+'/rest/v1/rpc/'+name,{method:'POST',headers,body:JSON.stringify(params),redirect:'error',signal:AbortSignal.timeout(3500)});
    if(!upstream.ok)return json({error:'unavailable'},503);
    const result=await upstream.json();
    if(name==='vt_mobile_admit'&&typeof result!=='boolean')return json({error:'unavailable'},503);
    if(name==='vt_mobile_report'&&(typeof result!=='string'||!/^[a-f0-9-]{36}$/.test(result)))return json({error:'unavailable'},503);
    return json(result);
  }catch{return json({error:'unavailable'},503);}
});
