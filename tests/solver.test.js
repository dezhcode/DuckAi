'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {solveChallenge}=require('../jsa_jsdom');
test('shared solver handles offline fixture',async()=>{
 const result=await solveChallenge('Promise.resolve({client_hashes:["fixture"],server_hashes:[]})','fixture');
 assert.deepEqual(Array.from(result.client_hashes),['fixture']);
});
