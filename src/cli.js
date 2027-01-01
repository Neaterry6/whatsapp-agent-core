#!/usr/bin/env node
import {Agent,providerFromEnv} from "./index.js";
const agent=new Agent({provider:providerFromEnv(),allowlist:[]});
const text=process.argv.slice(2).join(" ")||"hello";
console.log((await agent.handle({from:"cli",text})).reply);
