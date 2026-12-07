'use strict';
// Image preprocessing: reference Web-Service dimensions and quality steps.
const {LIMITS}=require('./ai_service');
const IMAGE_DIM=1568, IMAGE_PAYLOAD=3500000;
async function normalizeImage(bytes){
 if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>LIMITS.imageBytes)throw new Error('Invalid image size');
 const sharp=require('sharp');
 const source=sharp(bytes,{limitInputPixels:25000000,failOn:'error'}).rotate().flatten({background:'#ffffff'}).resize({width:IMAGE_DIM,height:IMAGE_DIM,fit:'inside',withoutEnlargement:true});
 for(const quality of [85,70,55,40,30]){
  const out=await source.clone().webp({quality}).toBuffer();
  if(out.length<=IMAGE_PAYLOAD)return {type:'image',mimeType:'image/webp',image:'data:image/webp;base64,'+out.toString('base64')};
 }
 throw new Error('Image exceeds normalized size limit');
}
module.exports={normalizeImage,IMAGE_DIM,IMAGE_PAYLOAD};
