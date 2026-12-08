'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {createBot,createStore,createTelegram}=require('../lib/telegram_node');
const {makeHandler,authorized}=require('../api/webhook');
function fixture(result={ok:true,events:[{kind:'message',value:'سلام!'}]}){
  const sends=[],requests=[],calls=[],files=[];
  const store=createStore({url:'',token:''});
  const bot=createBot({store,botId:99,username:'fixturebot',telegram:{
    send:async(...a)=>sends.push(a),call:async(...a)=>calls.push(a),file:async(...a)=>files.push(a)
  },transport:{chat:async body=>{requests.push(body);return result;}}});
  const update=(text,id=1)=>({update_id:id,message:{chat:{id:5,type:'private'},from:{id:6},message_id:id,text}});
  return {bot,store,sends,requests,calls,files,update};
}
test('node webhook checks existing Telegram secret',async()=>{
  const token='fixture';
  const secret=crypto.createHash('sha256').update(token+'duck-webhook').digest('hex').slice(0,32);
  assert.equal(authorized(token,secret),true);
  assert.equal(authorized(token,'x'.repeat(32)),false);
  let count=0; const handler=makeHandler({token,bot:{handle:async()=>count++}});
  const res={setHeader(){},status(v){this.code=v;return this;},json(v){this.body=v;return this;}};
  await handler({method:'POST',headers:{},body:{}},res);assert.equal(res.code,401);
  await handler({method:'POST',headers:{'x-telegram-bot-api-secret-token':secret},body:{}},res);assert.equal(res.code,200);assert.equal(count,1);
});
test('text message calls Duck transport once and preserves history',async()=>{
  const f=fixture();
  await f.bot.handle(f.update('سلام'));
  await f.bot.handle(f.update('سلام'));
  await f.bot.handle(f.update('ادامه',2));
  assert.equal(f.requests.length,2);
  assert.equal(f.sends[0][1],'سلام!');
  assert.equal(f.requests[1].history.at(-1).content,'سلام!');
  assert.match(f.requests[0].history[0].content,/شخصیت نمایشی ترامپ/);
});
test('upstream block stops subsequent requests and sets cooldown',async()=>{
  const f=fixture({ok:false,status:418,code:'ERR_BN_LIMIT'});
  await f.bot.handle(f.update('سلام'));
  await f.bot.handle(f.update('ادامه',2));
  assert.equal(f.requests.length,1);
  assert.ok(await f.store.cmd('TTL','duckai:provider:cooldown')>0);
  assert.match(f.sends[1][1],/محدودیت/);
});
test('start and identity questions do not call provider',async()=>{
  const f=fixture();
  await f.bot.handle(f.update('/start'));
  await f.bot.handle(f.update('تو ترامپ واقعی هستی؟',2));
  assert.equal(f.requests.length,0);
  assert.match(f.sends[1][1],/شبیه‌سازی/);
});
test('draw sends tool intent and delivers generated image',async()=>{
  const f=fixture({ok:true,events:[{kind:'image',value:{b64:'aGVsbG8=',format:'png'}}]});
  await f.bot.handle(f.update('/draw یک گربه'));
  assert.equal(f.requests[0].draw,true);
  assert.equal(f.files[0][1],'sendPhoto');
});
test('model callback and clear update persistent state',async()=>{
  const f=fixture();
  await f.bot.handle({update_id:1,callback_query:{id:'1',from:{id:6},data:'model:gpt-6-luna',message:{chat:{id:5,type:'private'},message_id:1}}});
  await f.bot.handle(f.update('سلام',2));
  assert.equal(f.requests[0].model,'gpt-6-luna');
  await f.bot.handle(f.update('/clear',3));
  await f.bot.handle(f.update('سلام',4));
  assert.equal(f.requests[1].history.length,2);
});
test('unmentioned group message is ignored',async()=>{
  const f=fixture();let u=f.update('ایمیل @example.com');u.message.chat.type='group';await f.bot.handle(u);assert.equal(f.requests.length,0);
});

test('unknown provider recovery time does not imply a provider countdown',async()=>{
 const f=fixture({ok:false,status:418,code:'ERR_BN_LIMIT',retry_after:null});
 await f.bot.handle(f.update('سلام'));
 await f.bot.handle(f.update('ادامه',2));
 assert.match(f.sends[0][1],/ERR_BN_LIMIT/);
 assert.match(f.sends[0][1],/مشخص نیست/);
 assert.match(f.sends[1][1],/مشخص نیست/);
 assert.doesNotMatch(f.sends[1][1],/ثانیه دیگر/);
});

test('group keyword, English name and photo captions reply to original message',async()=>{
 const f=fixture();
 for(const [i,text] of ['ترامپ، نظرت چیه؟','نظر شما آقای ترمپ چیست؟','Hey TRUMP!','سلام ترامپ!'].entries()){
  let u=f.update(text,10+i);u.message.chat.type='supergroup';u.message.message_thread_id=77;
  if(i===3){u.message.caption=u.message.text;delete u.message.text;}
  await f.bot.handle(u);
 }
 assert.equal(f.requests.length,4);
 assert.equal(f.sends[0][2],10);assert.equal(f.sends[0][4],77);
 assert.match(f.requests[0].history[0].content,/گروه تلگرام/);
});
test('only replies to this bot activate group continuation',async()=>{
 const f=fixture();
 let u=f.update('ادامه بده',20);u.message.chat.type='group';u.message.reply_to_message={from:{id:100,is_bot:true}};await f.bot.handle(u);
 u=f.update('ادامه بده',21);u.message.chat.type='group';u.message.reply_to_message={from:{id:99,is_bot:true}};await f.bot.handle(u);
 assert.equal(f.requests.length,1);assert.equal(f.sends[0][2],21);
});
test('commands addressed to another bot and bot messages are ignored',async()=>{
 const f=fixture();let u=f.update('/start@otherbot',30);u.message.chat.type='group';await f.bot.handle(u);
 u=f.update('ترامپ',31);u.message.from.is_bot=true;await f.bot.handle(u);
 assert.equal(f.sends.length,0);assert.equal(f.requests.length,0);
});
test('private chat still works without the keyword; prompt marks private context',async()=>{
 const f=fixture();await f.bot.handle(f.update('سلام',40));assert.equal(f.requests.length,1);
 assert.match(f.requests[0].history[0].content,/گفتگوی خصوصی/);
});
test('Telegram replies preserve original message and topic for every chunk',async()=>{
 const payloads=[];const t=createTelegram('test',{fetchFn:async(url,opt)=>{if(url.endsWith('/getStickerSet'))return Response.json({ok:true,result:{stickers:[{custom_emoji_id:'123',emoji:'😄'}]}});payloads.push(JSON.parse(opt.body));return Response.json({ok:true,result:{}});}});
 await t.send(5,'x'.repeat(1900),41,undefined,77);
 assert.equal(payloads.length,2);for(const p of payloads){assert.equal(p.reply_parameters.message_id,41);assert.equal(p.message_thread_id,77);assert.equal(p.entities[0].custom_emoji_id,'123');}
});
test('keyword respects boundaries and recognizes common spelling',()=>{
 const {hasTrumpName}=require('../lib/telegram_routing');
 for(const s of ['ترامپ؟','تِرامپ','ترمپ','Donald Trump','ترومپ'])assert.equal(hasTrumpName(s),true,s);
 for(const s of ['trumpet','ترامپت','سلام'])assert.equal(hasTrumpName(s),false,s);
});
