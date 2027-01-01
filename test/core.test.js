import test from "node:test"; import assert from "node:assert";
import {Agent,MockProvider,normalizePhone} from "../src/index.js";
test("mock reply + allowlist",async()=>{
  const a=new Agent({provider:new MockProvider(),allowlist:["+234 800 000 0000"]});
  assert.equal((await a.handle({from:"123",text:"hi"})).ignored,true);
  assert.match((await a.handle({from:"2348000000000",text:"hi"})).reply,/mock/);
});
test("tool loop + approval gate denies dangerous",async()=>{
  const provider=new MockProvider([
    {content:"",toolCalls:[{id:"1",name:"shell",arguments:{cmd:"rm -rf /"}}]},
    {content:"done",toolCalls:[]}]);
  let ran=false;
  const a=new Agent({provider,tools:[{name:"shell",description:"x",dangerous:true,run:async()=>{ran=true}}]});
  assert.equal((await a.handle({from:"1",text:"go"})).reply,"done"); assert.equal(ran,false);
});
test("approved tool runs",async()=>{
  const provider=new MockProvider([
    {content:"",toolCalls:[{id:"1",name:"add",arguments:{a:2,b:3}}]},{content:"5",toolCalls:[]}]);
  const a=new Agent({provider,approve:async()=>true,
    tools:[{name:"add",description:"x",dangerous:true,run:async({a,b})=>({sum:a+b})}]});
  assert.equal((await a.handle({from:"1",text:"add"})).reply,"5");
});
test("normalizePhone",()=>assert.equal(normalizePhone("+234 (800) 1"),"2348001"));
