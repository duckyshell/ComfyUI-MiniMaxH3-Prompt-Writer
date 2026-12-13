import { getModels, getOllamaStatus, probeApiProvider, probeExternalServer,
  disconnectApiProvider, selectProjector } from "./api/h3studio.js";
import { createStudioState, normalizeOllamaHost, API_SAMPLING_FIELDS } from "./studio_state.js";
import { modelSelection, safeGeneration, PROVIDERS } from "./writer_node_state.js";

// A lightweight catalogue is enough for the canvas. No tab, session, book,
// prompt editor or preference writes. Provider credentials never enter a node.
export function createNodeModels({writer,projectorChoices,refresh}) {
  let prefs, local = [], attached = [], scanning, ready = false;
  const defaults = () => prefs ||= createStudioState({sessionId:null});
  const all = () => [...local,...(writer()?.models || []),...attached];
  const find = key => all().find(m => m.writer_key === key);
  function add(models) {
    const keys = new Set(models.map(m=>m.writer_key));
    attached = [...attached.filter(m=>!keys.has(m.writer_key)),...models];
    refresh();
  }
  async function scan() {
    const settings = defaults(), choices = projectorChoices();
    const [result,ollama] = await Promise.all([getModels(),getOllamaStatus(settings.ollamaHost).catch(()=>null)]);
    const models = await Promise.all(result.models.map(async m => {
      const file = choices[m.id];
      if (!file || !m.projector_candidates?.includes(file)) return m;
      try { return (await selectProjector(m.id,file)).model; }
      catch { return m; }
    }));
    local = [...models,...(ollama?.compatible_models || [])];
    ready = true;
    refresh();
  }
  function discover(force=false) {
    if (ready && !force) return Promise.resolve();
    return scanning ||= scan().finally(()=>{scanning = null;});
  }
  return {
    get models(){ return all(); },
    get theme(){ return (writer() || defaults()).theme; },
    get interfaceSize(){ return (writer() || defaults()).interfaceSize; },
    get preferencesRestoring(){ return !ready; },
    find, discover, endpoint:key => find(key)?.endpoint,
    config:(previous,model) => modelSelection(previous,writer() || defaults(),model),
    async projector(model,file) {
      const result = await selectProjector(model.id,file);
      add([result.model]);
      return result.model;
    },
    async connect(family,data,alive) {
      const read = name => data.get(name)?.trim() || "";
      let models;
      if (family === "ollama") {
        const result = await getOllamaStatus(normalizeOllamaHost(read("url")));
        models = result.compatible_models;
        if (!models?.length) throw Error(result.error?.message || "No compatible Ollama model found.");
      } else if (family === "external") {
        const key = read("key");
        const result = await probeExternalServer({url:read("url"),model:read("model"),...(key ? {api_key:key} : {})});
        models = [result.model];
      } else {
        const result = await probeApiProvider({
          preset:read("preset"),base_url:read("url"),model_id:read("model"),
          credential:{source:"session",value:read("key")},
          custom_capabilities:{images:data.has("vision"),context_tokens:Number(read("context")) || null},
          provider_options:{reasoning_effort:read("effort") || "minimal"},
        });
        models = [...(result.models || []),...(result.model ? [result.model] : [])];
        if (!alive() || !models.length) {
          if (result.connection.id !== writer()?.apiProviderConnection?.id)
            await disconnectApiProvider(result.connection.id).catch(()=>{});
          if (!models.length) throw Error("Enter the exact model ID to connect.");
        }
      }
      if (alive()) add(models);
    },
  };
}

const contexts = {auto:"Auto",low:"8K",standard:"16K",extended:"24K",large:"32K",maximum:"48K",custom:"Custom"};

// Forms live inside the chooser, not on the canvas. Use DOM text for provider-
// supplied labels and never populate a secret or endpoint from a workflow.
export function modelForm({form,catalog,current,family,options,apply,back,alive}) {
  const model = catalog.find(current?.key);
  const fields = form.querySelector("fieldset"), notice = form.querySelector("small");
  const button = form.querySelector("[type=submit]");
  const input = (label,name,value,attrs={}) => {
    const wrap = document.createElement("label");
    const control = document.createElement(attrs.choices ? "select" : "input");
    const {choices,...properties} = attrs;
    if (choices) for (const [id,text] of Object.entries(choices)) control.add(new Option(text,id));
    Object.assign(control,{name,...properties});
    if (control.type === "checkbox") control.checked = value;
    else if (value != null) control.value = value;
    wrap.append(label,control); fields.append(wrap);
    return control;
  };
  const numeric = (label,name,value,attrs) => input(label,name,value,{type:"number",min:1,step:1,placeholder:"Auto",...attrs});
  const show = (control,on) => {
    control.parentElement.hidden = !on;
    control.disabled = !on;
  };
  const check = (label,name,on) => input(label,name,on,{type:"checkbox"});
  function runtime() {
    const o = current.options, direct = model.family === "gguf";
    if (direct || model.family === "ollama") {
      const tiers = model.context_profiles || ["low","standard","extended"];
      const profile = direct && input("Context","profile",o.context_profile || "auto",{
        choices:Object.fromEntries(Object.entries(contexts).filter(([id])=>["auto","custom",o.context_profile,...tiers].includes(id))),
      });
      const tokens = numeric(direct ? "Custom tokens" : "Context tokens","tokens",o.context_tokens,
        {min:1024,...(model.native_context_tokens && {max:model.native_context_tokens})});
      if (direct) input("KV cache","kv",o.kv_cache || "auto",{choices:{auto:"Auto",q8:"Q8",f16:"F16"}});
      numeric("Output tokens","budget",o.generation_budget);
      const thinking = model.thinking && check("Thinking","thinking",o.thinking);
      const efforts = model.reasoning_effort_values || [];
      const effort = thinking && efforts.length && input("Effort","effort",o.reasoning_effort || "auto",
        {choices:{auto:"Auto",...Object.fromEntries(efforts.map(v=>[v,v]))}});
      function adjust() {
        const custom = !direct || profile.value === "custom";
        show(tokens,custom); tokens.required = direct && custom;
        if (!thinking) return;
        thinking.disabled = profile.value === "low" || (custom && !!tokens.value && +tokens.value < 16384);
        thinking.parentElement.title = thinking.disabled ? "Thinking requires at least 16K context." : "";
        if (effort) show(effort,!thinking.disabled && thinking.checked);
      }
      if (direct) profile.onchange = adjust;
      if (thinking) thinking.onchange = adjust;
      tokens.oninput = adjust;
      adjust();
    } else if (model.family === "api") {
      for (const {name,label,...attrs} of API_SAMPLING_FIELDS) {
        if (model.sampling_parameters?.includes(name)) numeric(label,name,o.api_sampling?.[name],attrs);
      }
    }
    if (!["api","external"].includes(model.family) || model.lifecycle_supported) {
      check("Keep loaded after Generate now","keep",!o.unload_after);
      notice.textContent = "Workflow runs release the prompt model before rendering.";
    } else notice.textContent = "Other options are managed by the provider.";
  }
  function connection() {
    const pick = input("Provider","family",family,{choices:PROVIDERS});
    pick.onchange = () => {
      family = pick.value;
      while (fields.childElementCount>1) fields.lastChild.remove();
      notice.textContent = "";
      button.textContent = "Connect";
      button.disabled = false;
      if (family === "gguf") {
        const models = catalog.models.filter(m=>m.family==="gguf" && m.projector_candidates?.length);
        button.textContent = "Refresh models";
        notice.textContent = "Place GGUF files and their matching vision projector in ComfyUI/models/LLM.";
        if (!models.length) return;
        const file = input("Model","key",current?.family==="gguf" ? current.key : null,
          {choices:Object.fromEntries(models.map(m=>[m.writer_key,m.name]))});
        if (!file.value) file.selectedIndex = 0;
        file.onchange = () => {
          fields.querySelector("[name=projector]")?.parentElement.remove();
          const item = catalog.find(file.value);
          input("Vision projector","projector",item.selected_projector,{
            required:true,choices:Object.fromEntries(item.projector_candidates.map(v=>[v,v.split(/[\\/]/).pop()]))});
        };
        file.onchange(); button.textContent = "Use projector";
      } else if (family === "ollama") {
        input("Server","url","http://127.0.0.1:11434",{type:"url",required:true});
      } else if (family === "external") {
        input("Server","url","http://127.0.0.1:8080",{type:"url",required:true});
        input("Model ID","model","",{placeholder:"Auto"});
        input("API key","key","",{type:"password",placeholder:"Optional",autocomplete:"off"});
      } else {
        const preset = input("API","preset","gemini",{choices:{gemini:"Gemini",openai:"OpenAI",openrouter:"OpenRouter",custom:"Custom"}});
        const url = input("Base URL","url","",{type:"url",required:true});
        input("Model ID","model","");
        const secret = input("API key","key","",{type:"password",autocomplete:"off"});
        const effort = input("Thinking","effort","minimal",{choices:{minimal:"Minimal",low:"Low",medium:"Medium",high:"High"}});
        const vision = check("Supports images","vision",false);
        const context = numeric("Context tokens","context",null,{min:4096});
        preset.onchange = () => {
          secret.value = "";
          show(effort,preset.value==="gemini");
          for (const c of [url,vision,context]) show(c,preset.value==="custom");
        };
        preset.onchange();
        notice.textContent = "Connect only to a trusted provider. The key stays out of workflows.";
      }
    };
    pick.onchange();
  }
  fields.replaceChildren();
  fields.disabled = button.disabled = false;
  notice.textContent = "";
  button.textContent = "Apply";
  if (options) runtime(); else connection();
  form.onsubmit = async event => {
    event.preventDefault();
    if (button.disabled || !alive()) return;
    const data = new FormData(form);
    const secret = fields.querySelector("[type=password]");
    if (secret) secret.value = "";
    fields.disabled = button.disabled = true;
    try {
      if (options) {
        const o = {...current.options};
        if (["gguf","ollama"].includes(model.family)) {
          o.context_profile = data.get("profile") || (data.get("tokens") ? "custom" : "auto");
          o.context_tokens = +data.get("tokens");
          o.kv_cache = data.get("kv") || "auto";
          o.generation_budget = +data.get("budget");
          o.thinking = data.has("thinking");
          o.reasoning_effort = data.get("effort");
        } else if (model.family === "api") {
          o.api_sampling = Object.fromEntries([...data].filter(([,v])=>v!=="").map(([k,v])=>[k,+v]));
        }
        o.unload_after = !data.has("keep");
        apply(safeGeneration({...current,options:o}));
      } else if (family === "gguf") {
        if (!data.has("projector")) { await catalog.discover(true); if (alive()) back("gguf"); return; }
        const item = await catalog.projector(catalog.find(data.get("key")),data.get("projector"));
        if (alive()) back(item.family);
      } else {
        await catalog.connect(family,data,alive);
        if (alive()) back(family);
      }
    } catch (error) {
      if (alive()) notice.textContent = error.message;
    } finally { fields.disabled = button.disabled = false; }
  };
}
