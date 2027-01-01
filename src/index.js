// whatsapp-agent-core — original open-source agent loop.
// Providers: mock (no keys), any OpenAI-compatible endpoint (OpenAI, Ollama,
// OpenRouter, Groq, Together...), and Anthropic Messages API.
export class MockProvider {
  constructor(script=[]) { this.script=[...script]; this.calls=[]; }
  async chat({messages,tools=[]}) {
    this.calls.push({messages,tools});
    if (this.script.length) return this.script.shift();
    const last=[...messages].reverse().find(m=>m.role==="user");
    return {content:`(mock) You said: ${last?.content??""}`,toolCalls:[]};
  }
}
export class OpenAICompatibleProvider {
  constructor({apiKey="",baseUrl="https://api.openai.com/v1",model="gpt-4o-mini",fetchImpl=fetch}={}) {
    Object.assign(this,{apiKey,baseUrl:baseUrl.replace(/\/$/,""),model,fetchImpl});
  }
  async chat({messages,tools=[]}) {
    const res=await this.fetchImpl(`${this.baseUrl}/chat/completions`,{method:"POST",
      headers:{"content-type":"application/json",...(this.apiKey?{authorization:`Bearer ${this.apiKey}`}:{})},
      body:JSON.stringify({model:this.model,messages,
        ...(tools.length?{tools:tools.map(t=>({type:"function",function:{name:t.name,description:t.description,parameters:t.parameters||{type:"object",properties:{}}}}))}:{})})});
    if(!res.ok) throw new Error(`LLM ${res.status}: ${(await res.text()).slice(0,300)}`);
    const j=await res.json(); const m=j.choices?.[0]?.message||{};
    return {content:m.content||"",toolCalls:(m.tool_calls||[]).map(c=>({id:c.id,name:c.function.name,
      arguments:typeof c.function.arguments==="string"?safeJson(c.function.arguments):c.function.arguments||{}}))};
  }
}
export class AnthropicProvider {
  constructor({apiKey,model="claude-sonnet-4-5",baseUrl="https://api.anthropic.com",fetchImpl=fetch}={}) {
    Object.assign(this,{apiKey,model,baseUrl,fetchImpl});
  }
  async chat({messages,tools=[]}) {
    const system=messages.filter(m=>m.role==="system").map(m=>m.content).join("\n");
    const msgs=messages.filter(m=>m.role!=="system").map(m=>({
      role:m.role==="assistant"?"assistant":"user",
      content:m.role==="tool"?`Tool ${m.name} result: ${m.content}`:String(m.content)}));
    const res=await this.fetchImpl(`${this.baseUrl}/v1/messages`,{method:"POST",
      headers:{"content-type":"application/json","x-api-key":this.apiKey,"anthropic-version":"2023-06-01"},
      body:JSON.stringify({model:this.model,max_tokens:2048,system,messages:msgs,
        ...(tools.length?{tools:tools.map(t=>({name:t.name,description:t.description,input_schema:t.parameters||{type:"object",properties:{}}}))}:{})})});
    if(!res.ok) throw new Error(`Anthropic ${res.status}: ${(await res.text()).slice(0,300)}`);
    const j=await res.json(); const blocks=j.content||[];
    return {content:blocks.filter(b=>b.type==="text").map(b=>b.text).join(""),
      toolCalls:blocks.filter(b=>b.type==="tool_use").map(b=>({id:b.id,name:b.name,arguments:b.input||{}}))};
  }
}
export function providerFromEnv(env=process.env) {
  const kind=(env.LLM_PROVIDER||"mock").toLowerCase();
  if(kind==="anthropic") return new AnthropicProvider({apiKey:env.ANTHROPIC_API_KEY,model:env.LLM_MODEL});
  if(kind==="ollama") return new OpenAICompatibleProvider({baseUrl:env.OLLAMA_BASE_URL||"http://localhost:11434/v1",model:env.LLM_MODEL||"llama3.1"});
  if(kind==="openai"||kind==="openai-compatible")
    return new OpenAICompatibleProvider({apiKey:env.LLM_API_KEY||env.OPENAI_API_KEY,baseUrl:env.LLM_BASE_URL,model:env.LLM_MODEL});
  return new MockProvider();
}
function safeJson(s){try{return JSON.parse(s)}catch{return{}}}
// Approval gate: tools flagged `dangerous` (shell, send, spend, delete) need
// an explicit yes. `approve` is async ({tool,args,from}) => boolean.
export class Agent {
  constructor({provider,tools=[],persona="You are a helpful personal assistant on WhatsApp. Be brief, warm and concrete. Never claim a tool ran unless it did.",
               allowlist=[],approve=async()=>false,maxSteps=8,memory=null,onEvent=()=>{}}={}) {
    Object.assign(this,{provider,tools:new Map(tools.map(t=>[t.name,t])),persona,
      allowlist:new Set(allowlist.map(normalizePhone)),approve,maxSteps,memory,onEvent});
    this.sessions=new Map();
  }
  allowed(from){ return this.allowlist.size===0 || this.allowlist.has(normalizePhone(from)); }
  async handle({from,text}) {
    if(!this.allowed(from)) return {reply:null,ignored:true,reason:"not-allowlisted"};
    const history=this.sessions.get(from)||[];
    let recall="";
    if(this.memory){ try{ const hits=await this.memory.search(text,{limit:5});
      if(hits.length) recall="\nRelevant memory:\n"+hits.map(h=>`- ${h.text}`).join("\n"); }catch{} }
    const messages=[{role:"system",content:this.persona+recall},...history,{role:"user",content:text}];
    const toolList=[...this.tools.values()];
    let reply="";
    for(let step=0;step<this.maxSteps;step++){
      const out=await this.provider.chat({messages,tools:toolList});
      this.onEvent({type:"llm",step,toolCalls:out.toolCalls?.length||0});
      if(!out.toolCalls?.length){ reply=out.content||""; messages.push({role:"assistant",content:reply}); break; }
      messages.push({role:"assistant",content:out.content||"",tool_calls:out.toolCalls.map(c=>({id:c.id,type:"function",function:{name:c.name,arguments:JSON.stringify(c.arguments)}}))});
      for(const call of out.toolCalls){
        const tool=this.tools.get(call.name); let result;
        if(!tool) result={error:`unknown tool ${call.name}`};
        else if(tool.dangerous && !(await this.approve({tool:call.name,args:call.arguments,from})))
          result={error:"denied by approval gate"};
        else { try{ result=await tool.run(call.arguments,{from}); }catch(e){ result={error:String(e.message||e)}; } }
        this.onEvent({type:"tool",name:call.name,ok:!result?.error});
        messages.push({role:"tool",name:call.name,tool_call_id:call.id,content:JSON.stringify(result).slice(0,8000)});
      }
      if(step===this.maxSteps-1) reply="I hit my step limit working on that — ask me to continue.";
    }
    this.sessions.set(from,[...history,{role:"user",content:text},{role:"assistant",content:reply}].slice(-30));
    if(this.memory){ try{ await this.memory.add({text:`${from}: ${text}`,kind:"conversation",from}); }catch{} }
    return {reply,ignored:false};
  }
}
export function normalizePhone(p){ return String(p||"").replace(/[^\d]/g,""); }
