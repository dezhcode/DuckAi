'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {createBot,createStore}=require('../lib/telegram_node');
const {makeHandler,authorized}=require('../api/webhook');
function fixture(result={ok:true,events:[{kind:'message',value:'سلام!'}]}){
  const sends=[],requests=[],calls=[],files=[];
  const store=createStore({url:'',token:''});
  const bot=createBot({store,telegram:{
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
  assert.match(f.requests[0].history[0].content,/شخصیت شبیه/);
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
