'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTransport, cleanHistory, requestBody, parseSseLine, readEvents, rejectResult } = require('../lib/duck_client');

function headers(data={}) {
  const values = {};
  for (const [k,v] of Object.entries(data)) values[k.toLowerCase()] = v;
  return { get: key => values[key.toLowerCase()] ?? null, getSetCookie: () => [] };
}
function response(status, content='', extra={}) {
  return new Response(content, {status, headers: extra});
}
test('history strips old images, invalid roles and is bounded', () => {
  const output = cleanHistory([{role:'system',content:'x'}, {role:'user', content:[
    {type:'image',image:'secret'}, {type:'text',text:'hello'}
  ]}]);
  assert.deepEqual(output, [{role:'user',content:[{type:'text',text:'hello'}]}]);
});
test('request payload preserves DuckAiChat model, tools, images and draw intent', () => {
  const body=requestBody({prompt:'سلام',model:'gpt-6-luna',history:[],images:[{type:'image',image:'data:test'}],draw:true});
  assert.equal(body.model,'gpt-6-luna');
  assert.equal(body.messages.length,1);
  assert.equal(body.messages[0].content[1].type,'image');
  assert.equal(body.metadata.toolChoice.GenerateImage,true);
  assert.equal(body.canUseTools,true);
});
test('SSE parser extracts text and image, rejects malformed lines', () => {
  assert.deepEqual(parseSseLine('data: {"message":"سلام"}'),{kind:'message',value:'سلام'});
  assert.equal(parseSseLine('data: not json'),null);
});
test('rejection preserves ERR_BN_LIMIT and Retry-After',()=>{
  const result=rejectResult({status:418,headers:headers({'Retry-After':'60'})},{type:'ERR_BN_LIMIT'});
  assert.equal(result.code,'ERR_BN_LIMIT');
  assert.equal(result.retry_after,60);
});
test('V2 handshake and chat use one session, then serve SSE',async()=>{
  const paths=[];
  let now=42;
  const fetchFn=async(url, init)=>{
    const u=new URL(url);paths.push([u.pathname,init.method||'GET']);
    if (u.pathname==='/') return response(200,'<div data-version-tag="1" data-version-sha="abc"></div>');
    if (u.pathname.endsWith('/status')) return response(200,'',{'x-vqd-hash-1':Buffer.from('test').toString('base64')});
    if (u.pathname.endsWith('/chat')) {
      assert.equal(init.headers['x-fe-version'],'1-abc');
      assert.ok(init.headers['X-Vqd-Hash-1']);
      return response(200,'data: {"message":"جواب"}\n\n');
    }
    throw Error('unhandled URL');
  };
  const t=createTransport({fetchFn,solver:async()=>({client_hashes:['raw'],server_hashes:[]}),now:()=>now});
  const first=await t.chat({prompt:'تست'});
  assert.deepEqual(first,{ok:true,events:[{kind:'message',value:'جواب'}]});
  const second=await t.chat({prompt:'دوباره'});
  assert.equal(second.ok,true);
  assert.deepEqual(paths.map(x=>x[0]),['/','/duckchat/v1/status','/duckchat/v1/chat','/duckchat/v1/chat']);
});
test('ERR_BN_LIMIT prevents immediate repeat, without rotating IPs or providers',async()=>{
  let calls=0,now=100;
  const fetchFn=async url=>{
    calls++;
    const path=new URL(url).pathname;
    if(path==='/')return response(200,'<div data-version-tag="1" data-version-sha="abc"></div>');
    if(path.endsWith('/status'))return response(200,'',{'x-vqd-hash-1':Buffer.from('test').toString('base64')});
    return response(418,JSON.stringify({type:'ERR_BN_LIMIT'}),{'content-type':'application/json'});
  };
  const client=createTransport({fetchFn,solver:async()=>({client_hashes:['x']}),now:()=>now,cooldownMs:60000});
  const first=await client.chat({prompt:'hello'});
  assert.equal(first.code,'ERR_BN_LIMIT');
  const count=calls;
  const next=await client.chat({prompt:'hello again'});
  assert.equal(next.code,'PROVIDER_COOLDOWN');
  assert.equal(calls,count);
});

test('reference history normalizes image-only user turns and assistant arrays',()=>{
 assert.deepEqual(cleanHistory([{role:'user',content:[{type:'image'}]},{role:'assistant',content:[{type:'text',text:'x'}]}]),[{role:'user',content:[{type:'text',text:'...'}]},{role:'assistant',content:''}]);
});
test('SSE denial retains the provider code and HTTP status',()=>{
 const event=parseSseLine('data: {"action":"error","status":418,"type":"ERR_BN_LIMIT"}');
 assert.equal(event.code,'ERR_BN_LIMIT');assert.equal(event.status,418);
 assert.equal(parseSseLine('data: null'),null);
});
test('HTTP date Retry-After is respected without claiming a local cooldown is provider time',()=>{
 const now=Date.parse('2026-12-07T12:00:00Z');
 const result=rejectResult({status:429,headers:headers({'Retry-After':'Mon, 07 Dec 2026 12:05:00 GMT'})},{code:'ERR_LIMIT'},now);
 assert.equal(result.retry_after,300);assert.equal(result.code,'ERR_LIMIT');
});
test('bootstrap rejection stops before status or chat',async()=>{
 let calls=0;
 const t=createTransport({fetchFn:async()=>{calls++;return response(403,'{"type":"ERR_BN_LIMIT"}');},solver:async()=>{throw Error('must not run');}});
 const result=await t.chat({prompt:'fixture'});
 assert.equal(result.status,403);assert.equal(result.stage,'bootstrap');
 assert.equal(result.code,'ERR_BN_LIMIT');assert.equal(result.retry_after,null);
 const next=await t.chat({prompt:'fixture'});
 assert.equal(next.code,'PROVIDER_COOLDOWN');assert.equal(next.retry_after,null);assert.equal(calls,1);
});
test('an error delivered inside SSE is not reported as a successful response',async()=>{
 const fetchFn=async url=>{
  const path=new URL(url).pathname;
  if(path==='/')return response(200,'<div data-version-tag="1" data-version-sha="abc"></div>');
  if(path.endsWith('/status'))return response(200,'',{'x-vqd-hash-1':Buffer.from('test').toString('base64')});
  return response(200,'data: {"action":"error","status":418,"type":"ERR_BN_LIMIT"}\n\n');
 };
 const t=createTransport({fetchFn,solver:async()=>({client_hashes:['x']})});
 const result=await t.chat({prompt:'fixture'});
 assert.equal(result.ok,false);assert.equal(result.status,418);assert.equal(result.code,'ERR_BN_LIMIT');assert.equal(result.stage,'stream');
});
