'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {LIMITS,createAIService,createBotTransport,parseChatRequest,resolveModel}=require('../lib/ai_service');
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
