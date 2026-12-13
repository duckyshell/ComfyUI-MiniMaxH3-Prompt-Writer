import { ASPECT_RATIOS, MAX_VIDEO_SECONDS } from "./writer_controls.js";
import { buildGeneratePayload, safeApiSampling } from "./studio_state.js";
import { referenceTextRemapper } from "./reference_labels.js";

export const CLASS_ID = "H3WriterMediaTray";
export const PROVIDERS = {gguf:"Direct GGUF", ollama:"Ollama", external:"External llama.cpp", api:"API"};
const kinds = {image:"Picture", video:"Video", audio:"Audio"};
export const MEDIA_CAPS = {image:9,video:3,audio:3};
export const MEDIA_TOTAL = 12;
// A full picture allowance can still leave room for sound or video.
export function availableMedia(items) {
  if (items.length >= MEDIA_TOTAL) return [];
  return Object.keys(MEDIA_CAPS).filter(type => items.filter(i => i.type === type).length < MEDIA_CAPS[type]);
}
const digest = /^[a-f0-9]{64}$/;
export const field = (node, name) => node.widgets?.find(w => w.name === name);
export const value = (node, name) => field(node, name)?.value;
export const align = n => Math.min(8192, Math.max(32, 32 * Math.round(n / 32)));
// H3 rounds *up* to 17k+5 at 24 fps: the 15 s target is 362 frames.
export const frames = seconds => 5 + 17 * Math.ceil((Math.min(seconds,MAX_VIDEO_SECONDS) * 24 - 5) / 17);
export function newSeed(previous) {
  const seed = Math.floor(Math.random() * 2147483647);
  return seed === previous ? (seed + 1) % 2147483647 : seed;
}

// Only an accepted model response can become Last result. Older nodes kept
// their inline model answer and their last graph preview in separate fields.
const usable = text => typeof text === "string" && text.trim() ? text : null;
export function lastResult(node,state) {
  if (state.prompt_mode === "last") return usable(state.last_prompt);
  return usable(node.properties.h3_auto_prompt) || usable(node.properties.h3_generated_prompt);
}

export function shownPrompt(node,state) {
  return state.prompt_mode === "manual" ? value(node,"prompt_text") : lastResult(node,state) || "";
}

// Pin a literal snapshot only in Last result. The preview stays OUT of the
// automatic execution key. A new Auto activation rejects an older Run that
// finishes after the user has left and re-entered the same source.
export function withSource(state,mode,result,key) {
  const {last_prompt,run_key,...rest} = state;
  if (mode === "last" && !usable(result)) return null;
  return {...rest,prompt_mode:mode,...(mode === "last" ? {last_prompt:result} :
    mode === "auto" && key ? {run_key:key} : {})};
}

function manualDraft(node,redo=false) {
  const edits = node.properties.h3_restore_edits;
  return {text:value(node,"prompt_text"), source:usable(node.properties.h3_generated_prompt),
    edits:typeof edits === "string" ? edits : null, redo};
}

export function previousDraft(node) {
  const d = node.properties.h3_replaced_prompt;
  if (typeof d?.text === "string" && typeof d.redo === "boolean" &&
      (d.source === null || typeof d.source === "string") &&
      (d.edits === null || typeof d.edits === "string")) return d;
  // Old saved workflows could be midway through restoring an edited answer.
  const text = node.properties.h3_restore_edits ?? node.properties.h3_manual_backup;
  return typeof text === "string" ? {...manualDraft(node),text,edits:null} : null;
}

export function editableCopy(node,state,confirmed) {
  if (state.prompt_mode === "manual") return null;
  const text = lastResult(node,state), prior = manualDraft(node);
  if (!text) return null;
  const replace = prior.text && prior.text !== text;
  if (replace && !confirmed) return null;
  return {text,props:{h3_generated_prompt:text,...(replace ? {h3_replaced_prompt:prior} : {})}};
}

export function exchangeDraft(node) {
  const previous = previousDraft(node);
  if (!previous || previous.text === value(node,"prompt_text")) return null;
  return {text:previous.text, props:{h3_generated_prompt:previous.source, h3_restore_edits:previous.edits,
    h3_replaced_prompt:manualDraft(node,!previous.redo)}};
}

function distance(width, height, preset) {
  const [x,y] = preset.split(":").map(Number);
  return Math.abs(Math.log((width / height) / (x / y)));
}

export function ratio(width, height) {
  return ASPECT_RATIOS.map(([label]) => label)
    .sort((a,b) => distance(width,height,a) - distance(width,height,b))[0];
}

// The long side is the resolution anchor. Round only the new short side to
// H3's 32 px grid. A second preset selection must not compound that rounding.
export function presetPixels(width, height, preset) {
  const [x,y] = preset.split(":").map(Number);
  const long = Math.max(width,height);
  const short = align(long * Math.min(x,y) / Math.max(x,y));
  return x >= y ? {width:long,height:short} : {width:short,height:long};
}

// Writer needs a supported prompt preset; the canvas shows custom pixels
// honestly. Call a size a preset only if it is that preset on the H3 grid.
export function frameShape(width,height) {
  const preset = ratio(width,height);
  const size = presetPixels(width,height,preset);
  const standard = size.width === width && size.height === height;
  let a = width, b = height;
  while (b) [a,b] = [b,a % b];
  const exact = (width/a)+":"+(height/a);
  return {preset,standard,exact,label:standard ? preset : exact};
}

// Reselecting a matching ratio must not snap imported sizes (e.g. 1280 × 720).
export function choosePixels(width,height,preset) {
  return frameShape(width,height).label === preset ? {width,height} : presetPixels(width,height,preset);
}

export function megapixels(width, height) {
  const mp = width * height / 1_000_000;
  return mp.toFixed(mp < .01 ? 3 : 2) + " MP";
}

export function dimension(raw, previous) {
  // Legacy graphs allowed 8 px steps. Editing width must not rewrite an
  // untouched 720 px height, even though new values use H3's 32 px grid.
  if (!/^\d+$/.test(raw) || Number(raw) <= 0 || Number(raw) === previous) return previous;
  return align(Number(raw));
}

const safeLabel = (label, fallback) => typeof label === "string" && !/[\\?&#\n]|:\//.test(label) && !label.startsWith("/")
  ? label.slice(0,240) : fallback;

export function safeGeneration(config) {
  if (typeof config?.key !== "string" || typeof config.family !== "string" || !digest.test(config.key) || !Object.hasOwn(PROVIDERS, config.family)) return null;
  const opts = config.options || {};
  const options = {thinking:opts.thinking === true, unload_after:opts.unload_after !== false};
  for (const key of ["context_profile","kv_cache","reasoning_effort"]) {
    if (typeof opts[key] === "string" && /^[a-z0-9_-]{1,32}$/i.test(opts[key])) options[key] = opts[key];
  }
  for (const key of ["generation_budget","context_tokens"]) {
    if (Number.isSafeInteger(opts[key]) && opts[key] > 0) options[key] = opts[key];
  }
  if (config.family === "api") options.api_sampling = safeApiSampling(opts.api_sampling);
  return {key:config.key, family:config.family, name:safeLabel(config.name,"Saved model"),
    provider:safeLabel(config.provider,PROVIDERS[config.family]), options};
}

export function generationConfig(studio, model = studio.selectedModel) {
  if (!model?.writer_key) return null;
  const state = {...studio, selectedModel:model, mode:"Reference"};
  if (model.family === "gguf") Object.assign(state, {
    contextProfile:studio.directContextProfile, contextTokens:studio.directContextTokens,
    kvCache:studio.directKvCache, generationBudget:studio.directGenerationBudget,
    generationBudgetTokens:studio.directGenerationBudgetTokens, reasoningEffort:studio.directReasoningEffort,
  });
  if (model.family === "ollama") Object.assign(state, {
    generationBudget:studio.ollamaGenerationBudget, generationBudgetTokens:studio.ollamaGenerationBudgetTokens,
  });
  return safeGeneration({key:model.writer_key, family:model.family, name:model.name,
    provider:model.api_preset || PROVIDERS[model.family],
    options:buildGeneratePayload(state, {creativeBrief:"",seed:0})});
}

// New nodes follow the active browser's SAVED profile. Older nodes have
// no policy marker: preserve built-ins or their explicit workflow override.
export function activeInstructions(state, profiles) {
  const profile = state.instructions ?? (state.items.length ? "reference" : "standard");
  const shared = state.system_source === "writer" && state.system_prompts?.[profile] == null;
  const content = shared ? profiles?.[profile] : state.system_prompts?.[profile];
  return {profile, shared, content};
}

export async function executionState(state, profiles, register) {
  const {profile,shared,content} = activeInstructions(state,profiles);
  if (!shared) return state;
  const system_key = content == null ? "builtin" :
    (await register({profile, model:state.generation?.key, content})).key;
  return {...state,system_key};
}

export function modelSelection(previous, studio, selected) {
  return previous && previous.key === selected.writer_key ? previous : generationConfig(studio,selected);
}

export const PROMPT_PROPERTIES = [
  "h3_auto_prompt","h3_generated_prompt","h3_restore_edits","h3_manual_backup",
  "h3_replaced_prompt","h3_result_stale","h3_reroll",
];

// Keep the graph's media, author settings and connections. In particular,
// remove the active literal in Last result, not only its on-screen preview.
export function clearText(state) {
  return {state:withSource(state,"manual"),
    properties:Object.fromEntries(PROMPT_PROPERTIES.map(k=>[k,undefined]))};
}

// Never trust preview URLs, tags or provider parameters embedded in an imported graph.
export function references(items) {
  if (!Array.isArray(items) || items.length > MEDIA_TOTAL) throw Error("Invalid media list.");
  const counts = {image:0,video:0,audio:0}, seen = new Set();
  return items.map(({id,snapshot,type,filename,duration,status}) => {
    if (typeof snapshot !== "string" || typeof id !== "string" || typeof type !== "string"
      || !digest.test(snapshot) || !/^[a-zA-Z0-9_-]{1,80}$/.test(id) || seen.has(id)
      || !Object.hasOwn(kinds,type)) throw Error("Invalid media snapshot.");
    seen.add(id);
    const trim = status === "needs_edit";
    const reference = trim ? null : "<" + kinds[type] + " " + (++counts[type]) + ">";
    return {snapshot,id,type,mode:"Reference",reference,filename:safeLabel(filename,kinds[type]),
      duration:Number.isFinite(duration) ? duration : null, status:trim ? "needs_edit" : "ready"};
  });
}

// Preserve only instructions that were explicitly embedded by older workflows.
export function nodePrompts(profiles) {
  const clean = {};
  for (const name of ["standard","reference"]) {
    if (typeof profiles?.[name] === "string" && profiles[name].length <= 8000) clean[name] = profiles[name];
  }
  return Object.keys(clean).length ? clean : undefined;
}

export function readState(node) {
  try {
    const s = JSON.parse(value(node,"media_state"));
    if (![1,2].includes(s.version ?? 1)) throw Error("Unknown Writer version.");
    // The experimental node accepted up to 20 s. Preserve its intent at the new limit.
    const duration = (s.version ?? 1) === 1 ? s.generation?.request?.duration_seconds ?? s.seconds : s.seconds;
    const seconds = Number.isInteger(duration) && duration >= 1 && duration <= 20
      ? Math.min(duration,MAX_VIDEO_SECONDS) : 5;
    if (s.prompt_mode != null && !["auto","manual","last"].includes(s.prompt_mode)) throw Error("Unknown prompt mode.");
    if (s.instructions != null && !["standard","reference"].includes(s.instructions)) throw Error("Unknown instructions.");
    if (s.system_source != null && s.system_source !== "writer") throw Error("Unknown instruction source.");
    return {version:2, items:references(s.items), prompt_mode:s.prompt_mode ?? "manual",
      ...(s.instructions != null ? {instructions:s.instructions} : {}),
      ...(s.system_source === "writer" ? {system_source:"writer"} : {}),
      system_prompts:nodePrompts(s.system_prompts), generation:safeGeneration(s.generation), seconds,
      seed:Number.isSafeInteger(s.seed) ? s.seed : 0,
      regenerate_each_run:s.regenerate_each_run === true,
      ...(s.prompt_mode === "last" ? {last_prompt:usable(s.last_prompt) || ""} : {}),
      ...(s.prompt_mode === "auto" && typeof s.run_key === "string" && /^[a-z0-9-]{1,64}$/i.test(s.run_key) ? {run_key:s.run_key} : {}),
      ...(s.pending ? {pending:true} : {})};
  } catch {
    return {version:2,items:[],seconds:5,seed:0,prompt_mode:"manual",invalid:true,pending:true};
  }
}

export function remapText(oldItems, items, fields) {
  const remap = referenceTextRemapper(oldItems, items);
  return Object.fromEntries(Object.entries(fields).map(([field,text]) => [field,remap(text)]));
}

export function directWarning(node, items) {
  const graph = node.graph;
  if (!graph) return "";
  const consumers = new Set();
  function link(id) { return id == null ? null : graph.links?.[id] || graph.links?.get?.(id); }
  for (const output of node.outputs || []) {
    for (const id of output.links || []) {
      const target = graph.getNodeById(link(id)?.target_id);
      if (target?.type === "MiniMaxH3ReferenceToVideo") consumers.add(target);
    }
  }
  const slots = [[3,9,"image","Picture"],[12,3,"video","Video"],[15,3,"audio","Audio"]];
  for (const target of consumers) {
    for (const [start,limit,kind,tag] of slots) {
      let ordinal = 0, unknown = false;
      const count = items.filter(i => i.type === kind && i.reference).length;
      for (const input of target.inputs || []) {
        const name = input.name.split(".").pop(), wire = link(input.link);
        if (!wire) continue;
        if (kind === "audio" && name.startsWith("ref_video_audio_")) {
          return "Check Audio tags: H3 counts paired video sound before standalone tracks.";
        }
        if (!new RegExp("^ref_"+kind+"_[0-9]+$").test(name)) continue;
        const n = wire.origin_slot - start + 1;
        if (wire.origin_id !== node.id || n < 1 || n > limit) { unknown = true; continue; }
        if (n > count) continue; // H3 skips unoccupied outputs.
        ordinal++;
        if (unknown) return "Check "+tag+" "+n+": another source may change the H3 order.";
        if (n !== ordinal) return "Check "+node.outputs[wire.origin_slot].name+" → "+name+
          ": H3 reads this as <"+tag+" "+ordinal+">.";
      }
    }
  }
  return "";
}
