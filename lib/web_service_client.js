'use strict';
const {LIMITS,truncate}=require('./ai_service');
const DEFAULT_URL='https://asotaasgo.com';
const MAX_RESPONSE=15*1024*1024;
const failure=(status,code,retry_after=null)=>({ok:false,status,code,retry_after});
function retryAfter(headers){
 const raw=headers.get('retry-after');
 if(!raw)return null;
 if(/^\d+$/.test(raw)){const n=Number(raw);return Number.isSafeInteger(n)?n:null;}
 const t=Date.parse(raw);return Number.isFinite(t)?Math.max(0,Math.ceil((t-Date.now())/1000)):null;
}
function config({baseUrl=process.env.AI_BASE_URL||DEFAULT_URL,apiKey=process.env.AI_API_KEY||'',timeout=process.env.AI_TIMEOUT||'38'}={}){
 try{
  const url=new URL(baseUrl);
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')return null;
  const key=String(apiKey).trim(), seconds=Number(timeout);
  if(!key||/[\r\n]/.test(key)||key.length>4096)return null;
  return {base:url.origin,key,ms:Math.min(60,Math.max(5,Number.isFinite(seconds)?seconds:38))*1000};
 }catch{return null;}
}
async function boundedJSON(response){
 if(!response.body)throw Error('empty response');
 const reader=response.body.getReader(), chunks=[];let n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>MAX_RESPONSE)throw Error('response too large');chunks.push(Buffer.from(value));}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function createWebServiceClient({fetchFn=fetch,...options}={}){
 const cfg=config(options);
 async function chat(body={}){
  if(!cfg)return failure(503,'NOT_CONFIGURED');
  const prompt=truncate(String(body.prompt||'')+String(body.prompt_extra||'')).trim();
  if(!prompt)return failure(400,'BAD_REQUEST');
  const draw=body.draw===true;
  const messages=(Array.isArray(body.history)?body.history:[]).filter(m=>['user','assistant'].includes(m?.role)&&typeof m.content==='string'&&m.content.trim()).slice(-LIMITS.messages).map(m=>({role:m.role,content:truncate(m.content)}));
  const image=body.images?.[0]?.image;
  const payload={prompt,...(body.model?{model:body.model}:{}),...(!draw&&messages.length?{messages}:{}),...(!draw&&typeof image==='string'?{image_base64:image.replace(/^data:image\/webp;base64,/, '')}:{})};
  if(Buffer.byteLength(JSON.stringify(payload))>LIMITS.bodyBytes)return failure(413,'BAD_REQUEST');
  try{
   const timeout=AbortSignal.timeout(cfg.ms);
   const signal=body.signal?AbortSignal.any([timeout,body.signal]):timeout;
   const res=await fetchFn(cfg.base+(draw?'/api/draw':'/api/chat'),{method:'POST',headers:{Authorization:'Bearer '+cfg.key,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(payload),redirect:'error',signal});
   if(!res.ok){
    await res.body?.cancel().catch(()=>{});
    const code=({400:'BAD_REQUEST',401:'SERVICE_AUTH',403:'SERVICE_AUTH',413:'BAD_REQUEST',418:'UPSTREAM_DENIED',429:'SERVICE_LIMIT',502:'UPSTREAM_ERROR',503:'SERVICE_UNAVAILABLE',504:'TIMEOUT'})[res.status]||'SERVICE_ERROR';
    console.warn('web_service_rejection',JSON.stringify({status:res.status,code}));
    return failure(res.status,code,retryAfter(res.headers));
   }
   const data=await boundedJSON(res),events=[];
   if(typeof data?.text==='string'&&data.text.trim())events.push({kind:'message',value:data.text.trim()});
   if(draw){
    const b64=data?.image_base64;
    if(typeof b64!=='string'||!b64.length||b64.length>Math.ceil(LIMITS.imageBytes/3)*4||b64.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(b64))return failure(502,'EMPTY_IMAGE');
    const format=String(data.format||'').toLowerCase();
    if(!['png','jpeg','jpg'].includes(format))return failure(502,'UNSUPPORTED_IMAGE');
    events.push({kind:'image',value:{b64,format,width:data.width,height:data.height}});
   }
   if(!events.length)return failure(502,'EMPTY_RESPONSE');
   return {ok:true,events};
  }catch(error){console.warn('web_service_error',error?.name||'Error');return failure(error?.name==='TimeoutError'||error?.name==='AbortError'?504:502,error?.name==='TimeoutError'||error?.name==='AbortError'?'TIMEOUT':'SERVICE_ERROR');}
 }
 return {chat,configured:Boolean(cfg)};
}
module.exports={createWebServiceClient,config,DEFAULT_URL};
