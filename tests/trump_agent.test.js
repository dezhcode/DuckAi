'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createAgent}=require('../lib/trump_agent');
function fixture(){
  const db=new Map();
  const store={remote:false,async cmd(op,k,v,...opts){
    if(op==='GET')return db.get(k)??null;
    if(op==='DEL')return db.delete(k)?1:0;
    if(op==='SET'){if(opts.includes('NX')&&db.has(k))return null;db.set(k,v);return 'OK';}
    throw Error('unsupported');
  }};
  const a=createAgent({store});
  async function run(command,arg='',user=1,chatType='private',history=[]){
    let reply='';const handled=await a.handle({command,arg,user,chatType,history,send:async t=>{reply=t;}});
    return {handled,reply};
  }
  return {a,run};
}
test('private notes are scoped to user and removable',async()=>{
  const {a,run}=fixture();
  const add=await run('/teach','favorite color blue');
  const id=add.reply.match(/[0-9a-f]{10}/)[0];
  assert.match(await a.context(1),/favorite color blue/);
  assert.equal(await a.context(2),'');
  assert.doesNotMatch((await run('/memory','',2)).reply,/favorite color/);
  await run('/memory','delete '+id);
  assert.equal(await a.context(1),'');
});
test('group commands do not read or change personal data',async()=>{
  const {a,run}=fixture();
  assert.equal((await run('/teach','secret',1,'group')).handled,false);
  assert.equal((await run('/memory','',1,'supergroup')).reply,'');
  assert.equal(await a.context(1),'');
});
test('task board supports manual lifecycle without claiming to execute',async()=>{
  const {run}=fixture();
  const added=await run('/queue','Review project');
  const id=added.reply.match(/[0-9a-f]{10}/)[0];
  assert.match((await run('/board')).reply,/○/);
  await run('/tasks','done '+id);
  assert.match((await run('/board')).reply,/✓/);
  assert.doesNotMatch((await run('/board','',2)).reply,/Review project/);
  await run('/tasks','delete '+id);
  assert.doesNotMatch((await run('/board')).reply,/Review project/);
});
test('plan mode is isolated and reversible',async()=>{
  const {a,run}=fixture();
  await run('/mode','plan');
  assert.match(await a.context(1),/Only propose a plan/);
  assert.equal(await a.context(2),'');
  await run('/mode','chat');
  assert.equal(await a.context(1),'');
});
test('search only uses supplied conversation history',async()=>{
  const {run}=fixture();
  const r=await run('/search','alpha',1,'private',[{role:'user',content:'ALPHA note'},{role:'assistant',content:'beta'}]);
  assert.match(r.reply,/ALPHA note/);
  assert.doesNotMatch(r.reply,/beta/);
});
