'use strict';
function nameText(value){
 return String(value||'').normalize('NFKC').replace(/[\u200c\u200d\u200e\u200f\u061c\u0640\u064b-\u065f\u0670]/g,'').replace(/ي/g,'ی').replace(/ك/g,'ک');
}
function hasTrumpName(value){
 // Whole words, including punctuation and common Persian spellings.
 return /(?:^|[^\p{L}\p{N}_])(?:ترامپ|ترمپ|ترومپ|trump)(?=$|[^\p{L}\p{N}_])/iu.test(nameText(value));
}
function isOwnReply(msg,{botId,username}={}){
 const from=msg?.reply_to_message?.from;
 if(!from?.is_bot)return false;
 if(botId!=null&&String(from.id)===String(botId))return true;
 const own=String(username||'').replace(/^@/,'').toLowerCase();
 return Boolean(own&&String(from.username||'').toLowerCase()===own);
}
function mentionsBot(text,username){
 const own=String(username||'').replace(/^@/,'').toLowerCase();
 return !!own&&Array.from(String(text||'').matchAll(/@([a-zA-Z0-9_]+)/g)).some(m=>m[1].toLowerCase()===own);
}
function shouldHandle(msg,{botId,username}={}){
 if(!msg?.chat||msg.from?.is_bot)return false;
 if(msg.chat.type==='private')return true;
 if(!['group','supergroup'].includes(msg.chat.type))return false;
 const text=String(msg.text||msg.caption||'');
 const cmd=text.trim().match(/^\/([a-z]+)(?:@([a-zA-Z0-9_]+))?(?=\s|$)/i);
 if(cmd){
  if(cmd[2]&&cmd[2].toLowerCase()!==String(username||'').replace(/^@/,'').toLowerCase())return false;
  if(['start','help','models','model','status','clear','new','draw','image','export'].includes(cmd[1].toLowerCase()))return true;
 }
 return hasTrumpName(text)||mentionsBot(text,username)||isOwnReply(msg,{botId,username});
}
module.exports={hasTrumpName,isOwnReply,mentionsBot,shouldHandle};
