'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createWebServiceClient,config}=require('../lib/web_service_client');
const {resolveModel}=require('../lib/ai_service');
const fixture={baseUrl:'https://example.test',apiKey:'fixture-key'};
test('no credential means no outbound request',async()=>{
 let n=0;const t=createWebServiceClient({...fixture,apiKey:'',fetchFn:async()=>{n++;}});
 assert.equal(t.configured,false);assert.equal((await t.chat({prompt:'hi'})).code,'NOT_CONFIGURED');assert.equal(n,0);
 assert.equal(config({...fixture,baseUrl:'http://example.test'}),null);
});
test('chat calls documented authenticated endpoint and preserves conversation',async()=>{
 const t=createWebServiceClient({...fixture,fetchFn:async(url,opt)=>{
 assert.equal(url,'https://example.test/api/chat');assert.equal(opt.headers.Authorization,'Bearer fixture-key');assert.equal(opt.redirect,'error');
 assert.deepEqual(JSON.parse(opt.body),{prompt:'سلام',model:'gpt-6-luna',messages:[{role:'user',content:'policy'},{role:'assistant',content:'ok'}],image_base64:'AAAA'});
 return Response.json({text:'hello',model:'gpt-6-luna'});
 }});
 assert.deepEqual(await t.chat({prompt:'سلام',model:'gpt-6-luna',history:[{role:'user',content:'policy'},{role:'assistant',content:'ok'}],images:[{image:'data:image/webp;base64,AAAA'}]}),{ok:true,events:[{kind:'message',value:'hello'}]});
});
test('draw uses documented endpoint',async()=>{
 const t=createWebServiceClient({...fixture,fetchFn:async(url,opt)=>{
 assert.equal(url,'https://example.test/api/draw');assert.deepEqual(JSON.parse(opt.body),{prompt:'draw',model:'mini'});
 return Response.json({image_base64:'aGVsbG8=',format:'png'});
 }});
 const r=await t.chat({prompt:'draw',draw:true,model:'mini'});assert.equal(r.events[0].kind,'image');
});
test('rejection is not retried and Retry-After is respected',async()=>{
 let n=0;const t=createWebServiceClient({...fixture,fetchFn:async()=>{n++;return new Response('{}',{status:429,headers:{'Retry-After':'120'}});}});
 const r=await t.chat({prompt:'hello'});assert.equal(r.code,'SERVICE_LIMIT');assert.equal(r.retry_after,120);assert.equal(n,1);
});
test('auth error does not retry',async()=>{
 let n=0;const t=createWebServiceClient({...fixture,fetchFn:async()=>{n++;return new Response('{}',{status:401});}});
 assert.equal((await t.chat({prompt:'hello'})).code,'SERVICE_AUTH');assert.equal(n,1);
});
test('reference model alias remains available',()=>assert.equal(resolveModel(' MINI '),'gpt-5.4-mini'));
