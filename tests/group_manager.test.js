'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createBot,createStore}=require('../lib/telegram_node');
const {parseDecision,settingsKey,redact}=require('../lib/group_manager');
function fixture(decision={action:'reply',target:3,reason:'conflict',text:'لطفاً با احترام گفتگو کنید.'},admin=true){
 const requests=[],calls=[],sends=[],store=createStore({url:'',token:''});
 const bot=createBot({store,botId:99,username:'fixturebot',telegram:{send:async(...args)=>sends.push(args),call:async(method,payload)=>{calls.push({method,payload});if(method==='getChatMember')return {status:admin?'administrator':'member'};}},transport:{chat:async body=>{requests.push(body);return {ok:true,events:[{kind:'message',value:JSON.stringify(decision)}]};}}});
 const send=(text,id,chat=5,thread=7)=>bot.handle({update_id:id,message:{message_id:id,chat:{id:chat,type:'supergroup'},message_thread_id:thread,from:{id:6},text}});
 return {requests,calls,sends,store,send};
}
test('off by default and non-admin cannot enable group analysis',async()=>{
 const f=fixture(undefined,false);await f.send('/groupai on',1);
 for(let i=2;i<9;i++)await f.send('ordinary message',i);
 assert.equal(f.requests.length,0);assert.equal(await f.store.cmd('GET',settingsKey(5)),null);
});
test('after notice, exactly five ordinary messages analyzed and selected message receives reply',async()=>{
 const f=fixture();await f.send('/groupai on',1);assert.match(f.sends[0][1],/۵ پیام/);
 for(let i=2;i<=5;i++)await f.send('message '+i,i);
 assert.equal(f.requests.length,0);await f.send('message 6',6);
 assert.equal(f.requests.length,1);const data=JSON.parse(f.requests[0].prompt);
 assert.equal(data.messages.length,5);assert.deepEqual(Object.keys(data.messages[0]),['index','text']);
 const r=f.calls.find(c=>c.method==='sendMessage');assert.equal(r.payload.reply_parameters.message_id,4);assert.equal(r.payload.message_thread_id,7);assert.equal(r.payload.reply_parameters.allow_sending_without_reply,false);
});
test('no intervention when model chooses silence or bad target',async()=>{
 for(const d of [{action:'none'},{action:'reply',target:99,reason:'help',text:'x'}]){
  const f=fixture(d);await f.send('/groupai on',1);for(let i=2;i<=6;i++)await f.send('ordinary',i);
  assert.equal(f.requests.length,1);assert.equal(f.calls.filter(c=>c.method==='sendMessage').length,0);
 }
});
test('topics and groups are isolated; disabling invalidates pending batches',async()=>{
 const f=fixture();await f.send('/groupai on',1);for(let i=2;i<=5;i++)await f.send('ordinary',i);
 await f.send('other topic',6,5,8);await f.send('other group',7,6,7);assert.equal(f.requests.length,0);
 await f.send('/groupai off',8);await f.send('/groupai on',9);await f.send('ordinary',10);assert.equal(f.requests.length,0);
});
test('duplicate updates are not counted; rate limit suppresses unsolicited replies',async()=>{
 const f=fixture();await f.send('/groupai on',1);
 await f.send('ordinary',2);await f.send('ordinary',2);for(let i=3;i<=6;i++)await f.send('ordinary',i);
 assert.equal(f.requests.length,1);for(let i=7;i<=11;i++)await f.send('ordinary',i);
 assert.equal(f.requests.length,2);assert.equal(f.calls.filter(c=>c.method==='sendMessage').length,1);
});
test('basic redaction and strict reply format',()=>{
 assert.match(redact('mail test@example.com and https://example.com/test'),/\[ایمیل\].*\[لینک\]/);
 assert.equal(parseDecision('{"action":"reply","target":1,"reason":"help","text":"https://example.com"}'),null);
 assert.equal(parseDecision('{"action":"delete","target":1}'),null);
});

test('status reports buffer count and test uses synthetic batch only',async()=>{
 const f=fixture();await f.send('/groupai on',1);await f.send('ordinary',2);await f.send('ordinary',3);await f.send('/groupai status',4);
 assert.match(f.sends.at(-1)[1],/2\/5/);
 await f.send('/groupai test',5);assert.equal(f.requests.length,1);assert.match(f.sends.at(-1)[1],/تست مصنوعی/);
 assert.equal(JSON.parse(f.requests[0].prompt).messages.length,5);
});
test('social mode allows useful participation while remaining opt-in',async()=>{
 const f=fixture();await f.send('/groupai on',1);await f.send('/groupai mode social',2);
 for(let i=3;i<8;i++)await f.send('ordinary',i);
 assert.match(f.requests[0].history[0].content,/In social mode/);
});
