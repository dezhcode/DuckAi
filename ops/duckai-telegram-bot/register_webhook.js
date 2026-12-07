'use strict';
const crypto=require('node:crypto');
const token=(process.env.TELEGRAM_BOT_TOKEN||'').trim();
const url='https://duckai-telegram-bot.vercel.app/api/webhook';
async function call(method,payload={}){
 const response=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Error('Telegram '+method+' HTTP '+response.status);
 const data=await response.json();if(!data.ok)throw Error('Telegram rejected '+method);return data.result;
}
(async()=>{
 if(!token)throw Error('TELEGRAM_BOT_TOKEN missing');
 const secret=crypto.createHash('sha256').update(token+'duck-webhook').digest('hex').slice(0,32);
 await call('setWebhook',{url,secret_token:secret,allowed_updates:['message','callback_query'],drop_pending_updates:false});
 const info=await call('getWebhookInfo');
 console.log('Webhook matches:',info.url===url,'Pending updates:',info.pending_update_count);
 if(info.url!==url)process.exitCode=1;
})().catch(error=>{console.error('Webhook registration failed:',error.name);process.exitCode=1;});
