'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createBot,createStore}=require('../lib/telegram_node');
const {parseDecision,settingsKey,redact}=require('../lib/group_manager');
function fixture(decision={action:'reply',target:2,reason:'conflict',text:'لطفاً با احترام گفتگو کنید.'},admin=true){
 const requests=[],calls=[],sends=[],store=createStore({url:'',token:''});
 const bot=createBot({store,botId:99,username:'fixturebot',telegram:{emojiOptions:async()=>['😄'],react:async(chat,message,emoji)=>calls.push({method:'reaction',payload:{chat,message,emoji}}),send:async(...args)=>sends.push(args),call:async(method,payload)=>{calls.push({method,payload});if(method==='getChatMember')return {status:admin?'administrator':'member'};}},transport:{chat:async body=>{requests.push(body);return {ok:true,events:[{kind:'message',value:JSON.stringify(decision)}]};}}});
 const send=(text,id,chat=5,thread=7)=>bot.handle({update_id:id,message:{message_id:id,chat:{id:chat,type:'supergroup'},message_thread_id:thread,from:{id:6},text}});
 return {requests,calls,sends,store,send,bot};
}
test('off by default and non-admin cannot enable group analysis',async()=>{
 const f=fixture(undefined,false);await f.send('/groupai on',1);
 for(let i=2;i<9;i++)await f.send('ordinary message',i);
 assert.equal(f.requests.length,0);assert.equal(await f.store.cmd('GET',settingsKey(5)),null);
});
test('after notice, two messages analyzed and help addresses selected message',async()=>{
 const f=fixture({action:'reply',target:2,reason:'help',text:'پاسخ کوتاه'});await f.send('/groupai on',1);assert.match(f.sends[0][1],/۲ پیام/);
 await f.send('message 2',2);
 assert.equal(f.requests.length,0);await f.send('message 3',3);
 assert.equal(f.requests.length,1);const data=JSON.parse(f.requests[0].prompt);
 assert.equal(data.messages.length,2);assert.deepEqual(Object.keys(data.messages[0]),['index','text']);
 const r=f.calls.find(c=>c.method==='sendMessage');assert.equal(r.payload.reply_parameters.message_id,3);assert.equal(r.payload.message_thread_id,7);assert.equal(r.payload.reply_parameters.allow_sending_without_reply,false);
});
test('existing groups switch from the old batch size and discard old buffered messages',async()=>{
 const f=fixture({action:'none'});
 await f.store.cmd('SET',settingsKey(5),JSON.stringify({enabled:true,generation:'legacy',batchSize:50}),'EX',300);
 await f.store.appendGroupBatch(settingsKey(5),'legacy','trump:group:v1:buffer:5:7:legacy',{id:100,text:'old',user:6},300,50);
 await f.send('new one',1);assert.equal(f.requests.length,0);
 await f.send('new two',2);assert.equal(f.requests.length,1);
 assert.deepEqual(JSON.parse(f.requests[0].prompt).messages.map(x=>x.text),['new one','new two']);
});
test('conflict intervention is a standalone message in the same topic',async()=>{
 const f=fixture();await f.send('/groupai on',1);for(let i=2;i<=3;i++)await f.send('ordinary',i);
 const r=f.calls.find(c=>c.method==='sendMessage');assert.equal(r.payload.message_thread_id,7);assert.equal(r.payload.reply_parameters,undefined);
 assert.match(f.requests[0].history[0].content,/diplomacy/);
});
test('group analysis can react with a selected pack emoji, and rejects unknown emoji',async()=>{
 for(const [emoji,expected] of [['😄',1],['🚀',0]]){
  const f=fixture({action:'react',target:2,reason:'help',emoji});await f.send('/groupai on',1);for(let i=2;i<=3;i++)await f.send('ordinary',i);
  const reactions=f.calls.filter(c=>c.method==='reaction');assert.equal(reactions.length,expected);
  if(expected)assert.deepEqual(reactions[0].payload,{chat:5,message:3,emoji:'😄'});
  assert.equal(f.calls.filter(c=>c.method==='sendMessage').length,0);
 }
});
test('no intervention when model chooses silence or bad target',async()=>{
 for(const d of [{action:'none'},{action:'reply',target:99,reason:'help',text:'x'}]){
  const f=fixture(d);await f.send('/groupai on',1);for(let i=2;i<=3;i++)await f.send('ordinary',i);
  assert.equal(f.requests.length,1);assert.equal(f.calls.filter(c=>c.method==='sendMessage').length,0);
 }
});
test('topics and groups are isolated; disabling invalidates pending batches',async()=>{
 const f=fixture();await f.send('/groupai on',1);await f.send('ordinary',2);
 await f.send('other topic',6,5,8);await f.send('other group',7,6,7);assert.equal(f.requests.length,0);
 await f.send('/groupai off',8);await f.send('/groupai on',9);await f.send('ordinary',10);assert.equal(f.requests.length,0);
});
test('duplicate updates are not counted; rate limit suppresses unsolicited replies',async()=>{
 const f=fixture();await f.send('/groupai on',1);
 await f.send('ordinary',2);await f.send('ordinary',2);await f.send('ordinary',3);
 assert.equal(f.requests.length,1);for(let i=7;i<=8;i++)await f.send('ordinary',i);
 assert.equal(f.requests.length,2);assert.equal(f.calls.filter(c=>c.method==='sendMessage').length,1);
});
test('basic redaction and strict reply format',()=>{
 assert.match(redact('mail test@example.com and https://example.com/test'),/\[ایمیل\].*\[لینک\]/);
 assert.equal(parseDecision('{"action":"reply","target":1,"reason":"help","text":"https://example.com"}'),null);
 assert.equal(parseDecision('{"action":"delete","target":1}'),null);
});

test('status reports buffer count and test uses synthetic batch only',async()=>{
 const f=fixture();await f.send('/groupai on',1);await f.send('ordinary',2);await f.send('/groupai status',4);
 assert.match(f.sends.at(-1)[1],/1\/2/);assert.equal(f.sends.at(-1)[0],6);
 await f.send('/groupai test',5);assert.equal(f.requests.length,1);assert.match(f.sends.at(-1)[1],/تست مصنوعی/);
 assert.equal(JSON.parse(f.requests[0].prompt).messages.length,5);
});
test('social mode allows useful participation while remaining opt-in',async()=>{
 const f=fixture();await f.send('/groupai on',1);await f.send('/groupai mode social',2);
 for(let i=3;i<5;i++)await f.send('ordinary',i);
 assert.match(f.requests[0].history[0].content,/In social mode/);
});

test('panel goes to verified admin private chat, never to the group; ordinary members denied',async()=>{
 const f=fixture();await f.send('پنل',1);
 assert.equal(f.sends.length,1);assert.equal(f.sends[0][0],6);assert.match(f.sends[0][1],/پنل مدیریت ترامپ/);
 assert.equal(f.sends[0][3].inline_keyboard[0][0].callback_data,'gp:on:5:7');
 const non=fixture(undefined,false);await non.send('پنل',1);assert.equal(non.sends.length,0);
 await non.bot.handle({update_id:2,callback_query:{id:'deny',from:{id:6},data:'gp:on:5:7',message:{message_id:1,chat:{id:6,type:'private'}}}});
 assert.equal(await non.store.cmd('GET',settingsKey(5)),null);
});
test('private panel toggles group setting and stats stay private',async()=>{
 const f=fixture();await f.send('پنل',1);
 const click=(id,action,chat={id:6,type:'private'})=>f.bot.handle({update_id:id,callback_query:{id:String(id),from:{id:6},data:'gp:'+action+':5:7',message:{message_id:10,chat}}});
 await click(2,'on',{id:5,type:'supergroup'});assert.equal(await f.store.cmd('GET',settingsKey(5)),null);
 await click(3,'on');assert.equal(JSON.parse(await f.store.cmd('GET',settingsKey(5))).enabled,true);
 for(let i=4;i<=5;i++)await f.send('ordinary',i);
 await click(9,'stats');const edit=f.calls.filter(c=>c.method==='editMessageText').at(-1);
 assert.equal(edit.payload.chat_id,6);assert.match(edit.payload.text,/پیام های ثبت شده: 2/);assert.match(edit.payload.text,/پاسخ های خودکار: 1/);
 assert.equal(f.calls.find(c=>c.method==='sendMessage').payload.text.startsWith('🤖'),false);
 await click(10,'off');assert.equal(JSON.parse(await f.store.cmd('GET',settingsKey(5))).enabled,false);
});

test('admin config selects 50 messages and stores preferences, history stays private',async()=>{
 const f=fixture({action:'none'});await f.send('پنل',1);
 const click=(id,action)=>f.bot.handle({update_id:id,callback_query:{id:String(id),from:{id:6},data:'gp:'+action+':5:7',message:{message_id:10,chat:{id:6,type:'private'}}}});
 await click(2,'batch50');await click(3,'prompt');
 await f.bot.handle({update_id:4,message:{message_id:4,from:{id:6},chat:{id:6,type:'private'},text:'کوتاه و دوستانه جواب بده'}});
 await click(5,'on');
 for(let i=6;i<55;i++)await f.send('ordinary message '+i,i);
 assert.equal(f.requests.length,0);await f.send('ordinary message 55',55);
 assert.equal(f.requests.length,1);const data=JSON.parse(f.requests[0].prompt);
 assert.equal(data.messages.length,50);assert.equal(data.preferences,'کوتاه و دوستانه جواب بده');
 assert.equal(await f.store.cmd('GET','trump:group:v2:member:5:6:messages'),'50');
 assert.equal(await f.store.cmd('GET','trump:group:v2:member:5:6:silent'),'1');
 assert.equal(JSON.stringify(data).includes('"user"'),false);
 await click(56,'member6');assert.equal(f.sends.at(-1)[0],6);assert.match(f.sends.at(-1)[1],/پیام ها: 50/);
});
test('reaction reason can be disabled without calling Telegram reply',async()=>{
 const f=fixture({action:'reply',target:2,reason:'help',text:'a short answer'});
 await f.send('/groupai on',1);
 await f.bot.handle({update_id:2,callback_query:{id:'2',from:{id:6},data:'gp:triggerhelp:5:7',message:{message_id:10,chat:{id:6,type:'private'}}}});
 for(let i=3;i<=4;i++)await f.send('ordinary',i);
 assert.equal(f.requests.length,1);assert.equal(f.calls.filter(c=>c.method==='sendMessage').length,0);
});
test('Trump custom emoji uses only the specified set and UTF-16 offsets',async()=>{
 const {createTelegram}=require('../lib/telegram_node');
 const calls=[];const telegram=createTelegram('mock',{fetchFn:async(url,options)=>{const method=url.split('/').at(-1);const body=JSON.parse(options.body);calls.push({method,body});return {ok:true,json:async()=>({ok:true,result:method==='getStickerSet'?{stickers:[{custom_emoji_id:'123',emoji:'😄'}]}:true})};}});
 await telegram.send(6,'سلام 😄 🚀');
 assert.equal(calls[0].body.name,'Trump_d9817_by_TgEmodziBot');
 assert.deepEqual(calls[1].body.entities,[{type:'custom_emoji',offset:5,length:2,custom_emoji_id:'123'}]);
 assert.equal(calls[1].body.text.includes('🚀'),false);
 await telegram.send(6,'سلام بدون ایموجی');
 assert.equal(calls.at(-1).body.entities,undefined);
 await telegram.react(6,42,'😄');assert.deepEqual(calls.at(-1).body.reaction,[{type:'custom_emoji',custom_emoji_id:'123'}]);
});
test('failed custom emoji send falls back to text and logs failure',async()=>{
 const {createTelegram}=require('../lib/telegram_node');let sent=[];
 const telegram=createTelegram('mock',{fetchFn:async(url,options)=>{const method=url.split('/').at(-1),body=JSON.parse(options.body);if(method==='getStickerSet')return {ok:true,json:async()=>({ok:true,result:{stickers:[{custom_emoji_id:'123',emoji:'😄'}]}})};sent.push(body);if(body.entities?.length)return {ok:false,status:400,json:async()=>({ok:false,error_code:400})};return {ok:true,json:async()=>({ok:true,result:true})};}});
 await telegram.send(6,'سلام 😄');assert.equal(sent.length,2);assert.equal(sent[1].text,'سلام');
});
