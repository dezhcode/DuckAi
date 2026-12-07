'use strict';
const crypto=require('node:crypto');
const {createBot,createTelegram,createStore}=require('../lib/telegram_node');
const {createTransport}=require('../lib/duck_client');
const {createAIService,createBotTransport}=require('../lib/ai_service');
const {normalizeImage}=require('../lib/image_input');
function authorized(token,supplied){
  if(!token||typeof supplied!=='string'||!/^[a-f0-9]{32}$/.test(supplied))return false;
  const expected=crypto.createHash('sha256').update(token+'duck-webhook').digest('hex').slice(0,32);
  return crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(supplied));
}
function makeHandler({token=process.env.TELEGRAM_BOT_TOKEN||'',bot}={}){
  let instance=bot;
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    if(req.method==='GET')return res.status(200).json({ok:Boolean(token),service:'Trump Telegram Node',version:'3.1.1',provider:'Duck.ai',mode:'local-ai-service'});
    if(req.method!=='POST')return res.status(405).json({ok:false});
    if(!authorized(token,req.headers?.['x-telegram-bot-api-secret-token']))return res.status(401).json({ok:false});
    let body;
    try{body=typeof req.body==='string'?JSON.parse(req.body):req.body;if(!body||typeof body!=='object'||Array.isArray(body)||Buffer.byteLength(JSON.stringify(body))>1048576)return res.status(400).json({ok:false});}catch{return res.status(400).json({ok:false});}
    try{
      if(!instance)instance=createBot({telegram:createTelegram(token),transport:createBotTransport(createAIService({engine:createTransport()})),store:createStore(),convertImage:normalizeImage});
      await instance.handle(body);
      return res.status(200).json({ok:true});
    }catch(error){console.warn('node_webhook_error',error?.name||'Error');return res.status(500).json({ok:false});}
  };
}
module.exports=makeHandler();
module.exports.makeHandler=makeHandler;
module.exports.authorized=authorized;
