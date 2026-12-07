'use strict';
// Shared Web-Service request limits and model catalog. No direct provider engine.
const LIMITS=Object.freeze({prompt:8000,messages:40,history:20,imageBytes:10*1024*1024,bodyBytes:Math.floor(10*1024*1024*1.4)+256*1024,active:1});
const REFERENCE_DEFAULT='gpt-6-luna';
const ALIASES=Object.freeze({luna:'gpt-6-luna','gpt-6-luna':'gpt-6-luna','gpt-5.6-luna':'gpt-5.6-luna',nano:'gpt-5.4-nano',mini:'gpt-5.4-mini',haiku:'claude-haiku-4-5',mistral:'mistral-small-2603'});
const MODELS=Object.freeze([...new Set(Object.values(ALIASES).concat(['gpt-5.6-luna']))]);
function resolveModel(value){
 if(value==null||value==='')return configuredDefault();
 if(typeof value!=='string')throw new Error('model must be a string');
 const key=value.trim().toLowerCase();
 const m=Object.hasOwn(ALIASES,key)?ALIASES[key]:value;
 if(!MODELS.includes(m))throw new Error('unknown model');
 return m;
}
function configuredDefault(value=process.env.AI_MODEL){
 if(!value)return REFERENCE_DEFAULT;
 try{return resolveModel(value);}catch{return REFERENCE_DEFAULT;}
}
const DEFAULT_MODEL=configuredDefault();
function truncate(value){
 const chars=Array.from(value);
 return chars.length>LIMITS.prompt?chars.slice(0,LIMITS.prompt-25).join('')+'\n… (متن کوتاه شد)':value;
}
module.exports={LIMITS,DEFAULT_MODEL,MODELS,resolveModel,configuredDefault,truncate};
