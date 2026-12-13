import assert from "node:assert/strict";
import test from "node:test";
import { mediaBarrier, mediaKind, place } from "../web/writer_node_imports.js";
import { filterModels, openPicker } from "../web/writer_node_picker.js";
import { frames, ratio, presetPixels, frameShape, megapixels, choosePixels, dimension, readState, safeGeneration, generationConfig,
  availableMedia, references, remapText, directWarning, lastResult, shownPrompt, withSource,
  editableCopy, exchangeDraft, newSeed, modelSelection, clearText, executionState, activeInstructions } from "../web/writer_node_state.js";
import { nodeInstructions } from "../web/node_instructions.js";

const key = "a".repeat(64);
const photo = {snapshot:key, id:"a", type:"image", filename:"a.png"};
const others = ["b","c"].map(id => ({...photo,id}));
const old = references([photo,...others]);

const writer = (manual,props={}) => ({widgets:[{name:"prompt_text",value:manual}],properties:props});

test("sources are independent, including the legacy inline and automatic responses", () => {
  const node = writer("mine",{h3_manual_backup:"also mine"});
  const manual = {version:2,items:old,prompt_mode:"manual"};
  const auto = withSource(manual,"auto",null,"first");
  assert.equal(lastResult(node,manual),null);
  assert.equal(shownPrompt(node,auto),"");
  assert.equal(withSource(auto,"last","   "),null);
  node.properties.h3_generated_prompt = "old inline";
  assert.equal(shownPrompt(node,auto),"old inline");
  node.properties.h3_auto_prompt = "  answer\n";
  const pinned = withSource(auto,"last",lastResult(node,auto));
  assert.equal(shownPrompt(node,pinned),"  answer\n");
  assert.equal(shownPrompt(node,manual),"mine");
  assert.equal(node.widgets[0].value,"mine");
  node.properties.h3_auto_prompt = "different answer";
  assert.equal(shownPrompt(node,pinned),"  answer\n");
  assert.equal(shownPrompt(node,auto),"different answer");
  assert.equal(pinned.run_key,undefined);
  assert.equal(withSource(pinned,"manual").last_prompt,undefined);
  const next = withSource(pinned,"auto",null,"second");
  assert.equal(next.last_prompt,undefined);
  assert.notEqual(next.run_key,auto.run_key);
  for (const s of [auto,pinned,next]) {
    const reloaded = readState({widgets:[{name:"media_state",value:JSON.stringify(s)}]});
    for (const key of ["prompt_mode","last_prompt","run_key"]) assert.equal(reloaded[key],s[key]);
  }
});

test("an edit copy needs explicit approval to replace independent text; a single restore is reversible", () => {
  const state = {prompt_mode:"last",last_prompt:"answer"};
  const node = writer("my original",{h3_auto_prompt:"answer"});
  const apply = ({text,props}) => {
    node.widgets[0].value = text;
    Object.assign(node.properties,props);
  };
  assert.equal(editableCopy(node,state,false),null);
  assert.equal(editableCopy(node,{prompt_mode:"auto"},false),null);
  assert.equal(editableCopy(node,{prompt_mode:"manual"},true),null);
  assert.equal(editableCopy(writer(""),state,false).text,"answer");
  assert.equal(editableCopy(writer("answer"),state,false).props.h3_replaced_prompt,undefined);
  apply(editableCopy(node,state,true));
  node.widgets[0].value = "edited answer";
  apply(exchangeDraft(JSON.parse(JSON.stringify(node))));
  assert.equal(node.widgets[0].value,"my original");
  assert.equal(lastResult(node,{prompt_mode:"auto"}),"answer");
  apply(exchangeDraft(node));
  assert.equal(node.widgets[0].value,"edited answer");
  assert.equal(shownPrompt(node,state),"answer");
  node.properties.h3_replaced_prompt = {text:111,redo:true};
  assert.equal(exchangeDraft(node),null);
});

test("earlier workflows retain their manual recovery without treating a manual backup as a model result", () => {
  const old = writer("last",{h3_restore_edits:"earlier edit",h3_manual_backup:"old text"});
  assert.equal(exchangeDraft(old).text,"earlier edit");
  assert.equal(lastResult(old,{}),null);
  old.properties.h3_replaced_prompt = {text:"prior draft",source:null,edits:null,redo:false};
  assert.equal(exchangeDraft(old).text,"prior draft");
});

test("Generate now refreshes the seed even after a random collision", t => {
  t.mock.method(Math,"random",()=>0);
  assert.equal(newSeed(0),1);
  assert.equal(newSeed(2),0);
});

test("megapixels use actual dimensions, including legacy pixels and very small frames", () => {
  assert.equal(megapixels(320,320),"0.10 MP");
  assert.equal(megapixels(512,384),"0.20 MP");
  assert.equal(megapixels(640,480),"0.31 MP");
  assert.equal(megapixels(1280,720),"0.92 MP");
  assert.equal(megapixels(32,32),"0.001 MP");
  assert.equal(megapixels(8192,8192),"67.11 MP");
});

test("H3 does not require changing real pixels to use a Writer ratio", () => {
  assert.equal(ratio(1344,768), "16:9");
  assert.deepEqual(presetPixels(1344,768,"16:9"), {width:1344,height:768});
  for (let s=1;s<=15;s++) {
    assert.equal((frames(s)-5)%17, 0);
    assert.ok(frames(s)>=s*24 && frames(s)-s*24<17);
  }
  assert.equal(frames(5), 124);
  assert.equal(frames(14), 345);
  assert.equal(frames(15), 362);
});

test("old node durations migrate to 15 seconds and survive serialization", () => {
  const read = raw => readState({widgets:[{name:"media_state",value:JSON.stringify(raw)}]});
  for (const n of [1,5,14,15,16,17,18,19,20]) {
    const expected = Math.min(15,n);
    for (const raw of [
      {version:1,items:old,generation:{request:{duration_seconds:n}}},
      {version:2,items:old,prompt_mode:"auto",seconds:n,seed:123},
    ]) {
      const state = read(raw);
      assert.equal(state.seconds,expected);
      assert.equal(state.prompt_mode,raw.prompt_mode ?? "manual");
      assert.deepEqual(state.items,old);
      assert.deepEqual(read(state),state);
      if (n >= 15) assert.equal(frames(n),362);
    }
  }
});

test("reorder, middle deletion and re-add follow IDs in each text", () => {
  const swaps = references([old[1],old[0],old[2]]);
  const edited = remapText(old,swaps,{brief:"<Picture 1> <Picture 2>", prompt:"<Picture 2> <Picture 3>"});
  assert.deepEqual(edited, {brief:"<Picture 2> <Picture 1>",prompt:"<Picture 1> <Picture 3>"});
  const replacement = references([old[0],old[2],{...photo,id:"new"}]);
  assert.equal(remapText(old,replacement,{text:"<Picture 2> <Picture 3>"}).text,"<Missing Picture 2> <Picture 2>");
  const clips = references([{...photo,type:"video",status:"needs_edit"},{...photo,id:"b",type:"video"}]);
  assert.deepEqual(clips.map(i=>i.reference),[null,"<Video 1>"]);
});

test("imported URLs, invalid identifiers and secrets never reach the canvas config", () => {
  for (const id of ["../bad", ['a'], '\" onclick=\'bad', ""]) assert.throws(() => references([{...photo,id}]));
  const item = references([{...photo,preview_url:"http://untrusted",reference:"<Picture 2>"}])[0];
  assert.equal(item.reference,"<Picture 1>");
  assert.equal(item.preview_url,undefined);
  assert.throws(() => references([photo,photo]));
  assert.equal(readState({widgets:[{name:"media_state",value:"invalid"}]}).pending,true);
  assert.equal(safeGeneration({key, family:"unknown"}),null);
  const config = generationConfig({customSystemPrompts:{},selectedModel:{writer_key:key,family:"api",name:"https://server.example?id=123",
    api_connection_id:"secret", remote_model:"hidden", api_preset:"OpenAI"}, apiProviderConfig:{api_key:"secret"}});
  assert.doesNotMatch(JSON.stringify(config), /secret|hidden|https|server/);
  assert.equal(safeGeneration({family:"ollama",key,name:"qwen:8b"}).name,"qwen:8b");
});

test("provider filters distinguish identical names in a large catalogue", () => {
  const models = Array.from({length:640},(_,i)=>({writer_key:String(i),name:`model-${i%160}-${"x".repeat(190)}`,
    family:["api","gguf","ollama","external"][Math.floor(i/160)]}));
  assert.equal(filterModels(models,"","").length,640);
  assert.equal(filterModels(models,"model-82-","").length,4);
  assert.equal(filterModels(models,"  gguf    model-82-  ","")[0].writer_key, "242");
  assert.equal(filterModels(models,"model-82-","external").length,1);
  assert.equal(filterModels(models,"absent","").length,0);
});

test("the node opens shared Settings and waits for an explicit model choice on return", async t => {
  const {Window} = await import("happy-dom");
  const win = new Window(), document = win.document;
  const globals = {window:win, document, innerWidth:1200, innerHeight:800};
  for (const [k,v] of Object.entries(globals)) {
    const saved = globalThis[k];
    globalThis[k] = v;
    t.after(() => { if (saved === undefined) delete globalThis[k]; else globalThis[k] = saved; });
  }
  const trigger = document.body.appendChild(document.createElement("button"));
  const model = {family:"gguf", writer_key:key, runtime_ready:true, name:"Example", projector_candidates:["projector.gguf"]};
  const studio = {models:[model], find:k=>studio.models.find(m=>m.writer_key===k), discover:async()=>{}};
  const current = {key, family:"gguf", options:{context_profile:"large"}};
  let selected, settings;
  const open = initialFamily => openPicker({trigger,studio,current,initialFamily,icon:()=>"",
    choose:m=>{selected=m;},openSettings:family=>{settings=family;}});
  const q = sel => document.querySelector(sel);
  for (const family of ["gguf","ollama","external","api"]) {
    open();
    q('[data-family="'+family+'"]').click();
    assert.equal(q("[data-projector]").hidden,family!=="gguf");
    assert.equal(q("input[type=password]"),null);
    q("[data-settings]").click();
    assert.equal(settings,family);
    assert.equal(q(".h3wn-picker"),null);
  }
  const api = {family:"api", writer_key:"b".repeat(64), name:"Connected", runtime_ready:true};
  studio.models.push(api);
  open("api");
  assert.equal(selected,undefined);
  assert.equal(current.options.context_profile,"large");
  q(".h3ps-model-option").click();
  assert.equal(selected,api);
});

test("warn on a skipped native H3 slot, not on unsupported graphs", () => {
  const target = {type:"MiniMaxH3ReferenceToVideo",inputs:[{name:"ref_images.ref_image_0",link:8}]};
  const link = {target_id:2,origin_id:1,origin_slot:4};
  const node = {id:1,outputs:Array.from({length:5},(_,i)=>({name:"picture_"+(i-2),links:i===4?[8]:null})),
    graph:{links:{8:link},getNodeById:()=>target}};
  assert.match(directWarning(node,old), /picture_2.*ref_image_0.*Picture 1/);
  link.origin_slot=3;
  assert.equal(directWarning(node,old),"");
  target.type="PreviewImage";
  assert.equal(directWarning(node,old),"");
});

test("reselecting the same model never resets its node options",()=>{
  const saved = {key,options:{thinking:true,context_profile:"large",kv_cache:"q8"}};
  assert.equal(modelSelection(saved,{}, {writer_key:key}),saved);
});

test("old media follows files until either profile is explicitly chosen", () => {
  const read = state => readState({widgets:[{name:"media_state",value:JSON.stringify(state)}]});
  for (const version of [1,2]) {
    const s = read({version,items:old.slice(0,1)});
    assert.equal(nodeInstructions(s).mode,"Reference");
    assert.equal(nodeInstructions(read({...s,items:[]})).mode,"T2VA");
    assert.equal(nodeInstructions(read({...s,items:[],instructions:"reference"})).mode,"Reference");
    const standard = read({...s,instructions:"standard"});
    assert.equal(nodeInstructions(standard).mode,"I2VA");
    assert.deepEqual(standard.items,s.items);
    assert.equal(read({...s,instructions:"unsupported"}).invalid,true);
  }
});

test("only the chosen saved profile reaches the author, never the serialized node",async () => {
  const settings = {standard:"Shared base",reference:"Private reference"};
  for (const [instructions,modes] of [["standard",["T2VA","I2VA","FL2VA"]],["reference",["Reference","Reference","Reference","Reference"]]]) {
    for (const [n,mode] of modes.entries()) {
      const items = old.slice(0,n), state = {items,instructions,generation:{key},system_source:"writer"};
      assert.equal(nodeInstructions(state).mode,mode);
      const settingsCopy = structuredClone(settings);
      const active = await executionState(state,settings,async body=>{
        assert.deepEqual(body,{profile:instructions,model:key,content:settings[instructions]});
        return {key:"registered"};
      });
      assert.deepEqual(active,{...state,system_key:"registered"});
      assert.deepEqual(settingsCopy,settings);
      const read = readState({widgets:[{name:"media_state",value:JSON.stringify(active)}]});
      assert.equal(read.system_source,"writer");
      assert(!("system_key" in read || read.system_prompts));
      assert.equal((await executionState(state,{},assert.fail)).system_key,"builtin");
      assert.equal(activeInstructions({...state,system_prompts:settings},{}).content,settings[instructions]);
      const legacy = {...state,system_source:undefined};
      assert.equal(await executionState(legacy,settings,assert.fail),legacy);
    }
  }
});

test("clearing Last result removes all text, including previous edits, not media or author options",()=>{
  const state = {prompt_mode:"last",items:old,last_prompt:"old",run_key:"x",generation:{key}};
  const blank = clearText(state);
  assert.deepEqual(blank.state,{prompt_mode:"manual",items:old,generation:{key}});
  const existing = {h3_auto_prompt:"old", h3_generated_prompt:"edited", h3_manual_backup:"backup",
    h3_replaced_prompt:{text:"earlier"},h3_restore_edits:"prior",width:240};
  assert.deepEqual(JSON.parse(JSON.stringify({...existing,...blank.properties})),{width:240});
});

test("incompatible files block model requests, not the gallery or manual text", () => {
  for (const [instructions,items] of [["standard",old],["standard",[{type:"video"}]],["standard",[{type:"audio"}]],
    ["reference",[{type:"audio"}]],["reference",[{type:"video",status:"needs_edit"}]]]) {
    const files = structuredClone(items);
    const plan = nodeInstructions({instructions,items});
    assert.ok(plan.warning);
    assert.deepEqual(items,files);
  }
});

test("only explicit node system prompts survive the workflow round trip", () => {
  const read = profiles => readState({widgets:[{name:"media_state",value:JSON.stringify({
    items:[],version:2,system_prompts:profiles,
  })}]}).system_prompts;
  assert.equal(read(undefined),undefined);
  assert.deepEqual(read({standard:"Keep this",music3:"private",reference:"x".repeat(8001)}),{standard:"Keep this"});
  assert.deepEqual(read({reference:"Scene note"}),{reference:"Scene note"});
});

test("presets anchor the long edge and are reversible through square", () => {
  for (const [w,h,expected] of [
    [1344,768,"16:9"],[768,1344,"9:16"],[1920,1088,"16:9"],
    [1024,1024,"1:1"],[1024,992,"32:31"],[992,1024,"31:32"],
    [1088,768,"17:12"],[768,1088,"12:17"],[1280,768,"5:3"],
  ]) assert.equal(frameShape(w,h).label,expected);
  for (const long of [512,768,1024,1280,1344,1920,2560,4096,8192]) {
    const square = presetPixels(long,long/2,"1:1");
    assert.deepEqual(square,{width:long,height:long});
    for (const preset of ["2:3","3:2","3:4","4:3","9:16","16:9","21:9"]) {
      const {width,height} = presetPixels(square.width,square.height,preset);
      assert.equal(Math.max(width,height),long);
      assert.equal(Math.min(width,height)%32,0);
      assert.equal(frameShape(width,height).label,preset);
      assert.deepEqual(presetPixels(width,height,"1:1"),square);
    }
  }
});

test("a node presents the canvas ratio, separate from the author's guide", () => {
  for (const [width,height,label,preset] of [[1280,800,"8:5","3:2"],[960,1344,"5:7","3:4"],
    [1088,768,"17:12","3:2"],[1024,992,"32:31","1:1"],[1280,720,"16:9","16:9"]]) {
    const shape = frameShape(width,height);
    assert.equal(shape.label,label);
    assert.equal(shape.preset,preset);
    assert.deepEqual(choosePixels(width,height,label),{width,height});
  }
  assert.deepEqual(choosePixels(1280,800,"3:2"),{width:1280,height:864});
  assert.deepEqual(choosePixels(1280,720,"16:9"),{width:1280,height:720});
});

test("incomplete resolution input restores the last valid dimension", () => {
  for (const text of ["", "-", "0", "abc", "1e2", "7.5"]) assert.equal(dimension(text,1344),1344);
  assert.equal(dimension("1080",768),1088);
  assert.equal(dimension("35",768),32);
  assert.equal(dimension("9999",768),8192);
});

test("v1 tray duration and manual mode survive without importing old model credentials", () => {
  const state = readState({widgets:[{name:"media_state",value:JSON.stringify({
    version:1,items:old,prompt_mode:"manual",
    generation:{model:{name:"legacy"},request:{duration_seconds:8,api_connection_id:"private"}},
  })}]});
  assert.equal(state.seconds,8);
  assert.equal(state.prompt_mode,"manual");
  assert.deepEqual(state.items,old);
  assert.equal(state.generation,null);
  assert.doesNotMatch(JSON.stringify(state), /private|legacy/);
  assert.equal(dimension("720",720),720);
  assert.equal(dimension("720",768),736);
});

test("the node's add tile remains usable for each remaining media type, up to 12 items", () => {
  const tray = (images,videos,audios) => [images,videos,audios].flatMap((n,index) =>
    Array.from({length:n},()=>({type:["image","video","audio"][index]})));
  assert.deepEqual(availableMedia([]),["image","video","audio"]);
  assert.deepEqual(availableMedia(tray(9,0,0)),["video","audio"]);
  assert.deepEqual(availableMedia(tray(8,3,0)),["image","audio"]);
  assert.deepEqual(availableMedia(tray(5,3,3)),["image"]);
  assert.deepEqual(availableMedia(tray(6,3,3)),[]);
  assert.deepEqual(availableMedia(tray(9,2,1)),[]);
});

test("regeneration is opt-in and persists across source changes without reviving old one-shots", () => {
  const saved = {version:2,items:[],prompt_mode:"auto",seed:111};
  const restore = data => readState({properties:{h3_reroll:{previous:0,seed:111}},
    widgets:[{name:"media_state",value:JSON.stringify(data)}]});
  const old = restore(saved);
  assert.equal(old.regenerate_each_run,false);
  assert.equal(old.seed,111);
  for (const invalid of ["true",1,{},null,false]) {
    assert.equal(restore({...saved,regenerate_each_run:invalid}).regenerate_each_run,false);
  }
  const enabled = restore({...saved,regenerate_each_run:true});
  const pinned = restore(withSource(enabled,"last","first result"));
  assert.equal(pinned.last_prompt,"first result");
  const manual = restore(withSource(pinned,"manual"));
  assert.equal(restore(withSource(manual,"auto",null,"key")).regenerate_each_run,true);
});

test("media preview ordering and file replacement keep a stable slot", () => {
  const photo = {id:"hero",type:"image"};
  const clip = {id:"movie",type:"video"};
  assert.equal(mediaKind({type:"",name:"file.MKV"}),"video");
  assert.equal(mediaKind({type:"audio/wav",name:"recording"}),"audio");
  const items = place([photo],[clip]);
  assert.deepEqual(items,[photo,clip]);
  const replaced = place(items,[{id:"new",type:"audio"}],"hero");
  assert.deepEqual(replaced,[{id:"hero",type:"audio"},clip]);
  assert.equal(items[0].type,"image");
});

function importHost() {
  const events = new EventTarget(), graph = {count:0};
  const tracker = {prepareForSave(){ this.last = graph.count; }};
  const wf = {changeTracker:tracker,save(){return this.changeTracker.last;}};
  const app = {graph,extensionManager:{workflow:{activeWorkflow:wf}},graphToPrompt(input=this.graph){return input.count;}};
  const begin = mediaBarrier(app,()=>graph.revision,events);
  return {events,graph,app,wf,begin};
}

test("Run / export and Ctrl+S see the same final media after every Writer settles", async () => {
  const {events,graph,app,wf,begin} = importHost();
  const original = app.graphToPrompt, save = wf.save;
  const a = begin(), b = begin();
  const close = () => events.dispatchEvent(new Event("beforeunload",{cancelable:true}));
  assert.equal(close(),false);
  const run = app.graphToPrompt(graph), saved = wf.save();
  assert.equal(await app.graphToPrompt({count:41}),41);
  graph.count++; a.finish(true); a.finish(true);
  assert.notEqual(wf.save,save);
  graph.count++; b.finish(true);
  assert.deepEqual(await Promise.all([run,saved]),[2,2]);
  assert.equal(app.graphToPrompt,original);
  assert.equal(wf.save,save);
  assert.equal(close(),true);
});

test("a failed import or workflow change cancels the waiting action, never a different tab", async () => {
  const {graph,app,wf,begin} = importHost();
  const a = begin(), save = wf.save();
  a.finish(false);
  await assert.rejects(save,/failed/);
  const b = begin(), run = app.graphToPrompt();
  const other = app.graph = {count:7};
  assert.equal(await app.graphToPrompt(other),7);
  b.finish(true);
  await assert.rejects(run,/workflow changed/);
  app.graph = graph;
  const c = begin(), stale = app.graphToPrompt();
  graph.revision = 1;
  const newer = app.graphToPrompt = () => 12;
  c.finish(false);
  await assert.rejects(stale,/workflow changed/);
  assert.equal(app.graphToPrompt,newer);
});
