'use strict';
// In-process application service port of Web-Service/app.py's JSON contract.
// Provider access remains in the existing engine; no session rotation or extra retries.
const LIMITS=Object.freeze({prompt:8000,messages:40,history:20,imageBytes:10*1024*1024,bodyBytes:Math.floor(10*1024*1024*1.4)+256*1024,active:1});
const REFERENCE_DEFAULT='gpt-6-luna';
const ALIASES=Object.freeze({luna:'gpt-6-luna','gpt-6-luna':'gpt-6-luna','gpt-5.6-luna':'gpt-5.6-luna',nano:'gpt-5.4-nano',mini:'gpt-5.4-mini',haiku:'claude-haiku-4-5',mistral:'mistral-small-2603'});
const MODELS=Object.freeze([...new Set(Object.values(ALIASES).concat(['gpt-5.6-luna']))]);
class BadRequest extends Error {}
function checkText(value,label){
 if(typeof value!=='string')throw new BadRequest(label+' must be a string');
 const text=value.trim();
 if(Array.from(text).length>LIMITS.prompt)throw new BadRequest(label+' is too long');
 return text;
}
function resolveModel(value){
 if(value==null||value==='')return configuredDefault();
 if(typeof value!=='string')throw new BadRequest('model must be a string');
 const key=value.trim().toLowerCase();
 const m=Object.hasOwn(ALIASES,key)?ALIASES[key]:value;
 if(!MODELS.includes(m))throw new BadRequest('unknown model');
 return m;
}
function configuredDefault(value=process.env.AI_MODEL){
 if(!value)return REFERENCE_DEFAULT;
 try{return resolveModel(value);}catch{return REFERENCE_DEFAULT;}
}
const DEFAULT_MODEL=configuredDefault();
function parseImage(value){
 if(!value)return null;
 if(typeof value!=='string')throw new BadRequest('invalid image');
 const data=value.replace(/^data:image\/webp;base64,/, '');
 if(!data.length||data.length>Math.ceil(LIMITS.imageBytes/3)*4||data.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))throw new BadRequest('invalid base64');
 const bytes=Buffer.from(data,'base64');
 if(bytes.length>3500000||bytes.length<12||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP')throw new BadRequest('normalized WebP required');
 return {type:'image',mimeType:'image/webp',image:'data:image/webp;base64,'+data};
}
function parseChatRequest(body){
 if(!body||typeof body!=='object'||Array.isArray(body))throw new BadRequest('body must be an object');
 if(Buffer.byteLength(JSON.stringify(body))>LIMITS.bodyBytes)throw new BadRequest('body too large');
 if(body.image_url)throw new BadRequest('remote images not accepted');
 const history=[];
 if(body.messages!=null){
  if(!Array.isArray(body.messages)||!body.messages.length||body.messages.length>LIMITS.messages)throw new BadRequest('invalid messages');
  for(const m of body.messages){
   if(!m||!['user','assistant'].includes(m.role))throw new BadRequest('invalid role');
   const content=checkText(m.content,'message content');
   if(!content)throw new BadRequest('empty message');
   history.push({role:m.role,content});
  }
 }
 let prompt=body.prompt==null?'':checkText(body.prompt,'prompt');
 const image=parseImage(body.image_base64);
 if(!prompt&&history.at(-1)?.role==='user')prompt=history.pop().content;
 if(!prompt&&image)prompt='این تصویر چیست؟ دقیق توضیح بده.';
 if(!prompt)throw new BadRequest('prompt is required');
 return {prompt,history,images:image?[image]:[],model:resolveModel(body.model),draw:false};
}
const failure=(status,code)=>({ok:false,status,code,retry_after:null});
function createAIService({engine}){
 if(typeof engine?.chat!=='function')throw new Error('engine required');
 let busy=false;
 async function run(body,draw){
  let req;
  try{
   if(draw&&(!body||typeof body!=='object'||Array.isArray(body)||Buffer.byteLength(JSON.stringify(body))>LIMITS.bodyBytes))throw new BadRequest('invalid draw body');
   req=draw?{prompt:checkText(body?.prompt,'prompt'),history:[],images:[],model:resolveModel(body?.model),draw:true}:parseChatRequest(body);
   if(!req.prompt)throw new BadRequest('prompt required');
  }catch(error){if(error instanceof BadRequest)return failure(400,'BAD_REQUEST');throw error;}
  if(busy)return failure(503,'ENGINE_BUSY');
  busy=true;
  try{
   const r=await engine.chat(req);
   if(!r?.ok)return r||failure(502,'EMPTY_RESPONSE');
   const events=Array.isArray(r.events)?r.events:[];
   const text=events.filter(e=>e.kind==='message'&&typeof e.value==='string').map(e=>e.value).join('').trim();
   const image=events.findLast(e=>e.kind==='image')?.value;
   if(draw)return image?.b64?{ok:true,text,model:req.model,image_base64:image.b64,format:image.format,width:image.width,height:image.height}:failure(502,'EMPTY_IMAGE');
   return text?{ok:true,text,model:req.model}:failure(502,'EMPTY_RESPONSE');
  }catch(error){console.warn('ai_service_failure',error?.name||'Error');return failure(502,'ENGINE_ERROR');}
  finally{busy=false;}
 }
 return {chat:body=>run(body,false),draw:body=>run(body,true),models:()=>({default:DEFAULT_MODEL,models:{...ALIASES}})};
}
function truncate(value){
 const chars=Array.from(value);
 return chars.length>LIMITS.prompt?chars.slice(0,LIMITS.prompt-25).join('')+'\n… (متن کوتاه شد)':value;
}
function createBotTransport(service){
 return {async chat(body){
  const messages=(Array.isArray(body.history)?body.history:[]).filter(m=>typeof m?.content==='string'&&m.content.trim()).map(m=>({role:m.role,content:truncate(m.content)}));
  const prompt=truncate(String(body.prompt||'')+String(body.prompt_extra||''));
  const r=body.draw?await service.draw({prompt,model:body.model}):await service.chat({prompt,model:body.model,...(messages.length?{messages}:{}),...(body.images?.[0]?.image?{image_base64:body.images[0].image}:{})});
  if(!r.ok)return r;
  const events=[];
  if(r.text)events.push({kind:'message',value:r.text});
  if(r.image_base64)events.push({kind:'image',value:{b64:r.image_base64,format:r.format,width:r.width,height:r.height}});
  return {ok:true,events};
 }};
}
module.exports={LIMITS,DEFAULT_MODEL,MODELS,resolveModel,configuredDefault,parseChatRequest,createAIService,createBotTransport,BadRequest};
