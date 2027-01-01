# whatsapp-agent-core

The brain of an open-source WhatsApp personal agent: agent loop, LLM providers, persona, tool calling, an approval gate, and a phone allowlist. Zero dependencies, Node ≥ 20.

> Honest scope: this is original open-source code, not Muse. It needs **your own** LLM — an OpenAI-compatible API key, an Anthropic key, or a local [Ollama](https://ollama.com) model. Mock mode runs with no keys at all.

## Install
```bash
npm install git+https://github.com/Neaterry6/whatsapp-agent-core
```

## Use
```js
import { Agent, providerFromEnv } from "whatsapp-agent-core";
const agent = new Agent({
  provider: providerFromEnv(),              // LLM_PROVIDER=mock|openai|ollama|anthropic
  allowlist: ["2348000000000"],             // only these numbers may talk to it
  approve: async ({tool, args}) => false,   // gate for dangerous tools (shell/send/spend/delete)
  tools: [{ name:"time", description:"current time", run: async () => ({now:new Date().toISOString()}) }],
});
const { reply } = await agent.handle({ from:"2348000000000", text:"what time is it?" });
```

## Providers (env)
| `LLM_PROVIDER` | Needs |
|---|---|
| `mock` (default) | nothing — echoes, for tests |
| `openai` / `openai-compatible` | `LLM_API_KEY`, optional `LLM_BASE_URL`, `LLM_MODEL` (works for OpenAI, OpenRouter, Groq…) |
| `ollama` | local Ollama, `LLM_MODEL=llama3.1` |
| `anthropic` | `ANTHROPIC_API_KEY`, `LLM_MODEL` |

## Safety
- Allowlist checked before any LLM call; unknown numbers are ignored.
- Tools marked `dangerous:true` never run without `approve()` returning true.
- Step limit (`maxSteps`, default 8) stops tool loops.
- Secrets come from env only — never commit keys.

## Test
```bash
npm test   # mock provider, no keys needed
```
Siblings: [whatsapp-agent](https://github.com/Neaterry6/whatsapp-agent) ties core + WhatsApp + tools + memory + scheduler + dashboard together.
