'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {LIMITS,createAIService,createBotTransport,parseChatRequest,resolveModel,configuredDefault}=require('../lib/ai_service');
test('reference models and chat format',()=>{
 const r=parseChatRequest({messages:[{role:'user',content:'policy'},{role:'assistant',content:'ok'}],prompt:'سلام',model:'mini'});
 assert.equal(r.model,'gpt-5.4-mini');assert.equal(r.history.length,2);assert.equal(r.prompt,'سلام');
 assert.equal(resolveModel('haiku'),'claude-haiku-4-5');assert.equal(resolveModel(),'gpt-6-luna');
 assert.equal(LIMITS.history,20);
});
test('input limits match reference contract',()=>{
 assert.throws(()=>parseChatRequest({prompt:'x'.repeat(8001)}));
 assert.throws(()=>parseChatRequest({messages:Array.from({length:41},()=>({role:'user',content:'x'}))}));
 assert.throws(()=>parseChatRequest({messages:[{role:'system',content:'x'}],prompt:'x'}));
 assert.throws(()=>parseChatRequest({prompt:'x',image_url:'https://example.com/image'}));
 assert.throws(()=>parseChatRequest({prompt:'x',model:'unknown'}));
 assert.throws(()=>parseChatRequest({prompt:'x',image_base64:'aGVsbG8='}));
});
test('local service returns JSON and Telegram adapter converts events',async()=>{
 const reqs=[];
 const s=createAIService({engine:{chat:async r=>{reqs.push(r);return {ok:true,events:[{kind:'message',value:'OK'}]};}}});
 assert.deepEqual(await s.chat({prompt:'hello'}),{ok:true,text:'OK',model:'gpt-6-luna'});
 assert.deepEqual(await createBotTransport(s).chat({prompt:'hi',history:[{role:'user',content:'policy'}]}),{ok:true,events:[{kind:'message',value:'OK'}]});
 assert.equal(reqs[1].history[0].content,'policy');
});
test('provider rejection is preserved without retry or rotation',async()=>{
 let calls=0;const denial={ok:false,status:418,code:'ERR_BN_LIMIT',retry_after:null};
 const s=createAIService({engine:{chat:async()=>{calls++;return denial;}}});
 assert.deepEqual(await createBotTransport(s).chat({prompt:'hello'}),denial);assert.equal(calls,1);
});
test('single active engine request',async()=>{
 let finish;const s=createAIService({engine:{chat:()=>new Promise(r=>{finish=r;})}});
 const p=s.chat({prompt:'first'});assert.equal((await s.chat({prompt:'second'})).code,'ENGINE_BUSY');
 finish({ok:true,events:[{kind:'message',value:'OK'}]});assert.equal((await p).ok,true);
});
test('draw maps image result to JSON and Telegram image event',async()=>{
 const s=createAIService({engine:{chat:async r=>{assert.equal(r.draw,true);return {ok:true,events:[{kind:'image',value:{b64:'fixture',format:'png'}}]};}}});
 const r=await createBotTransport(s).chat({prompt:'draw',draw:true});assert.equal(r.events[0].kind,'image');assert.equal(r.events[0].value.b64,'fixture');
});

test('reference model aliases and configuration fallback',()=>{
 assert.equal(resolveModel(' MINI '),'gpt-5.4-mini');
 assert.equal(configuredDefault('haiku'),'claude-haiku-4-5');
 assert.equal(configuredDefault('invalid'),'gpt-6-luna');
 const s=createAIService({engine:{chat:async()=>({ok:true,events:[]})}});
 assert.equal(s.models().models['gpt-5.6-luna'],'gpt-5.6-luna');
});
test('image normalization preserves aspect ratio, removes alpha and uses reference bounds',async()=>{
 const sharp=require('sharp');const {normalizeImage}=require('../lib/image_input');
 const input=await sharp({create:{width:2000,height:1000,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).png().toBuffer();
 const part=await normalizeImage(input);
 const output=Buffer.from(part.image.split(',')[1],'base64');
 const meta=await sharp(output).metadata();
 assert.equal(meta.width,1568);assert.equal(meta.height,784);assert.equal(meta.format,'webp');assert.equal(meta.hasAlpha,false);
 assert.equal(parseChatRequest({prompt:'describe',image_base64:part.image}).images.length,1);
 await assert.rejects(normalizeImage(Buffer.from('invalid')));
});
test('invalid draw body is rejected before engine invocation',async()=>{
 let count=0;const s=createAIService({engine:{chat:async()=>{count++;}}});
 assert.equal((await s.draw({prompt:'x'.repeat(8001)})).code,'BAD_REQUEST');
 assert.equal((await s.draw([])).code,'BAD_REQUEST');assert.equal(count,0);
});
