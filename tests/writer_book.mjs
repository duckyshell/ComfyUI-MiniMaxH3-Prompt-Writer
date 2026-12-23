import test from "node:test";
import { audioWave, previewAsset, frameLabel, tabLayout, tabPage, tabWindow, workContents } from "../web/book_ui.js";
import assert from "node:assert/strict";
import { currentWork, newBook, freshWork, restoreChoice, mediaRefs, snapshot, fromSnapshot, fromTextDraft, matchingEntries } from "../web/writer_book.js";
import { createBookStorage } from "../web/book_storage.js";

test("a narrow toolbar shows whole neighbors without hiding the active tab", () => {
  const tabs = [200,60,130,110,65,68,69,178,205,192];
  assert.deepEqual(tabWindow([],0,120),[0,0]);
  assert.deepEqual(tabWindow(tabs,2,193),[1,3]);
  assert.deepEqual(tabWindow(tabs,2,192),[2,3]);
  assert.deepEqual(tabWindow(tabs,9,62,7),[9,10]);
  assert.deepEqual(tabWindow(tabs,1,1450,9),[0,tabs.length]);
  for (const width of [145,188,270,367,410,493,750,920]) {
    for (let active=0; active<tabs.length; active++) {
      const [start,end] = tabWindow(tabs,active,width,5);
      assert(start <= active && active < end);
      const used = tabs.slice(start,end).reduce((sum,w)=>sum+w+3,-3);
      assert(used <= width || end-start === 1);
      assert(start === 0 || used + tabs[start-1] + 3 > width);
      assert(end === tabs.length || used + tabs[end] + 3 > width);
    }
  }
});

test("save summaries reflect the actual media and never show video controls for an image", () => {
  const e = { space:"video", mode:"Reference", brief:"  ", prompt:"Dawn", media:[{}], duration:8, ratio:"16:9" };
  assert.equal(workContents(e),"Prompt · 1 file · 8s · 16:9");
  assert.equal(workContents({...e, space:"image", media:[{},{}],brief:"Fog"}),"Brief · Prompt · 2 files");
  assert.equal(workContents({...e, space:"image", media:[],brief:"Fog",prompt:""}),"Brief");
  assert.equal(frameLabel({...e, space:"image", imageTask:"edit"}),"Image Edit");
  assert.equal(frameLabel(e),"Reference");
});

const uid = () => crypto.randomUUID();
const store = () => {
  const values = new Map();
  return { getItem:key => values.get(key) || null, setItem:(key,v) => values.set(key,v), removeItem:key => values.delete(key) };
};
const book = () => newBook({mode:"Reference", modeDrafts:{Reference:{brief:"alpha",prompt:"one"}}},store(),uid);

test("new tabs are blank; a duplicate owns its text, sequence and media order", () => {
  const b = book(), work = currentWork(b);
  work.media = mediaRefs([{id:"a", version_key:"v", filename:"a", content_url:"temporary"}, {id:"b"}]);
  const blank = freshWork(b,uid);
  assert.equal(blank.name,"New Prompt");
  b.groups.video.next = 12;
  assert.equal(freshWork(b,uid).name,"New Prompt");
  assert.deepEqual(blank.media,[]);
  assert.equal(blank.drafts.Reference.brief,"");
  assert.equal(blank.drafts.I2VA.prompt,"");
  const copy = freshWork(b,uid,work);
  copy.media.reverse();
  copy.drafts.Reference.brief = "beta";
  copy.sequence.chunks[0].additions.push("b");
  assert.equal(work.media[0].id,"a");
  assert.equal(work.media[0].content_url,undefined);
  assert.equal(work.drafts.Reference.brief,"alpha");
  assert.deepEqual(work.sequence.chunks[0].additions,[]);
  assert.notEqual(copy.id, work.id);
});

test("Undo of an old clear forks rather than overwriting fresh or hidden edits", () => {
  const b=book(), work=currentWork(b);
  const undo={space:"video", work:structuredClone(work), after:JSON.stringify(work)};
  assert.equal(restoreChoice(b,undo).replace,true);
  work.drafts.I2VA={brief:"new",prompt:""};
  assert.equal(restoreChoice(b,undo).fork,true);
  b.groups.video.tabs=[];
  assert.equal(restoreChoice(b,undo).replace,false);
});

test("legacy PR #50 tabs import only compatible text, never expired bindings", () => {
  const memory=store();
  memory.setItem("h3ps.promptTabs.v1",JSON.stringify({ version:1,activeId:"old",tabs:[{
    mode:"Reference",id:"old",sessionId:"old-sid",name:"Legacy",modeDrafts:{Reference:{brief:"text",prompt:"entry"}}
  }]}));
  const b=newBook({mode:"Reference"},memory,uid);
  assert.equal(currentWork(b).name,"Legacy");
  assert.equal(currentWork(b).drafts.Reference.brief,"text");
  assert.equal(JSON.stringify(b).includes("old-sid"),false);
  assert.ok(memory.getItem("h3ps.promptTabs.v1"));
});

test("opening another window is read-only, including normalized transient state",async () => {
  const b = book(), requests = [];
  b.jobs = [{id:"in-progress"}];
  const api = createBookStorage({storage:store(),uid,onError:assert.fail,request:async ({action}) => {
    requests.push(action);
    return {revision:3,book:structuredClone(b)};
  }});
  const loaded = await api.open();
  loaded.jobs = [];
  api.opened(loaded);
  assert.equal(await api.write(loaded,true),true);
  assert.deepEqual(requests,["read"]);
});

test("typing journals only the draft but a changed history or pending parent survives reload",async () => {
  const local=store(), remote=book();
  remote.recent=[{prompt:"x".repeat(100000)}];
  let pending, done;
  const connect=()=>createBookStorage({storage:local,session:store(),uid,onError:assert.fail,onSaved:()=>{},
    request:async ({action,token,book})=>{
      if (action==="read") return {scope:"test",revision:1,book:structuredClone(remote)};
      pending={token,book};
      return new Promise(resolve=>{done=resolve;});
    }});
  const first=connect(), b=await first.open();
  currentWork(b).drafts.Reference.prompt="typing";
  first.write(b);
  assert.ok(local.getItem("h3ps.book.profile.v2.pending.test").length<100000);
  assert.deepEqual(await connect().open(),b);
  b.recent[0].prompt="updated history";
  const request=first.write(b,true);
  assert.deepEqual(await connect().open(),b);
  currentWork(b).drafts.Reference.prompt="while saving";
  first.write(b);
  assert.equal(currentWork(pending.book).drafts.Reference.prompt,"typing");
  assert.deepEqual(await connect().open(),b);
  done({revision:2});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(pending.book,b);
  done({revision:3});
  assert.equal(await request,true);
});

test("a real conflict preserves this window's latest text, never overwriting another version",async () => {
  const local = store(), own = store(), remote = book();
  let writes = 0;
  const connect = session => createBookStorage({storage:local,session,uid,onError:()=>{},request:async ({action}) => {
    if (action === "read") return {revision:3,book:structuredClone(remote)};
    writes++;
    throw Object.assign(Error("Conflict"),{code:"WORKSPACE_CONFLICT",details:{reason:"revision"}});
  }});
  const a = connect(own), b = await a.open();
  currentWork(b).drafts.Reference.brief = "draft";
  currentWork(b).media = [{version_key:"old"}];
  assert.equal(await a.write(b,true),false);
  currentWork(b).drafts.Reference.brief = "latest";
  assert.equal(await a.write(b,true),false);
  assert.equal(writes,1);
  const reopened = connect(own), other = connect(store());
  assert.deepEqual(await reopened.open(),remote);
  assert.deepEqual(await other.open(),remote);
  assert.equal(other.unsaved(),null);
  assert.equal(reopened.unsaved().drafts.Reference.brief,"latest");
  assert.deepEqual(reopened.unsaved().media,[]);
  reopened.recovered();
  assert.equal(reopened.unsaved(),null);
});

test("reload before a conflict response recovers only the editing window's pending text",async () => {
  const local = store(), own = store(), remote = book();
  let revision = 1, reject;
  const connect = session => createBookStorage({storage:local,session,uid,onError:()=>{},request:async ({action}) => {
    if (action === "read") return {revision,book:structuredClone(remote)};
    return new Promise((_,fail) => { reject = fail; });
  }});
  const a = connect(own), b = await a.open();
  currentWork(b).drafts.Reference.brief = "mine";
  currentWork(b).media = [{version_key:"pinned"}];
  const saving = a.write(b,true);
  currentWork(b).drafts.Reference.prompt = "latest";
  a.write(b);
  revision++;
  currentWork(remote).drafts.Reference.prompt = "winner";
  const other = connect(store()), reopened = connect(own);
  assert.deepEqual(await other.open(),remote);
  assert.equal(other.unsaved(),null);
  assert.deepEqual(await reopened.open(),remote);
  assert.equal(reopened.unsaved().drafts.Reference.brief,"mine");
  assert.equal(reopened.unsaved().drafts.Reference.prompt,"latest");
  assert.deepEqual(reopened.unsaved().media,[]);
  reject(Object.assign(Error("Conflict"),{code:"WORKSPACE_CONFLICT",details:{reason:"revision"}}));
  assert.equal(await saving,false);
});

test("failed write leaves the newest text in the browser journal for recovery",async () => {
  const storage=store(), failures=[];
  const request = async ({action}) => {
    if (action === "write") throw new Error("storage full");
    return {revision:0,book:null};
  };
  const make=()=>createBookStorage({storage,uid,request,onSaved:()=>{},onError:e=>failures.push(e.message)});
  const first=make(), b=book();
  await first.open();
  assert.equal(await first.write(b,true),false);
  assert.deepEqual(failures,["storage full"]);
  assert.deepEqual(await make().open(),b);
});

test("Node media copies the fixed relative path without a desktop request, or displays it when blocked",async t => {
  const {Window} = await import("happy-dom");
  const {createBookHistory} = await import("../web/book_history.js");
  const win = new Window(), root = win.document.body;
  const calls = [], notices = [], copied = [];
  const globals = { window:win, document:win.document, ResizeObserver:win.ResizeObserver,
    navigator:{clipboard:{writeText:text => { copied.push(text); }}} };
  for (const [key,value] of Object.entries(globals)) {
    const saved = Object.getOwnPropertyDescriptor(globalThis,key);
    t.after(() => saved ? Object.defineProperty(globalThis,key,saved) : delete globalThis[key]);
    Object.defineProperty(globalThis,key,{configurable:true,value});
  }
  t.after(() => win.close());
  root.innerHTML = '<div class="h3ps-workspace"><div class="h3ps-output-panel"><div class="h3ps-output-toolbar"><b>Output</b><div class="h3ps-tabline"></div></div><div class="h3ps-output-mobile-toolbar"></div><textarea data-output></textarea><button data-copy></button></div><div class="h3ps-additional-settings"></div></div>';
  const history = createBookHistory({host:{studio:{root},icon:()=>"",escape:String,toast:(...args)=>notices.push(args)},
    storage:{call:action=>{ calls.push(action); return {bytes:0,node_bytes:2048}; }}});
  await history.measure();
  const button = root.querySelector("[data-node-folder]");
  assert.equal(button.textContent,"Copy path");
  assert.equal(button.title,"input/h3_writer_media");
  assert.equal(root.querySelector(".h3ps-node-meter b").textContent,"2 KB");
  await button.onclick({isTrusted:true});
  assert.deepEqual(copied,["input/h3_writer_media"]);
  assert.deepEqual(notices,[["Path copied","input/h3_writer_media"]]);
  globals.navigator.clipboard = undefined;
  await button.onclick({isTrusted:true});
  assert.equal(root.querySelector(".h3ps-node-meter small").textContent,"input/h3_writer_media");
  assert.deepEqual(calls,["storage"]);
});


test("inline history removal targets only a confirmed record in the selected shelf", async () => {
  const {Window} = await import("happy-dom");
  const {createBookHistory} = await import("../web/book_history.js");
  const win = new Window(), dom = win.document;
  const previous = new Map(["window","document","ResizeObserver"].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  try {
    Object.assign(globalThis,{window:win, document:dom, ResizeObserver:win.ResizeObserver});
    dom.body.innerHTML = '<div class="h3ps-workspace"><div class="h3ps-output-panel"><div class="h3ps-output-toolbar"><b>Output</b><div class="h3ps-tabline"></div></div><div class="h3ps-output-mobile-toolbar"></div><textarea data-output></textarea><button data-copy></button></div><div class="h3ps-additional-settings"></div></div>';
    const root = dom.body, q = sel => root.querySelector(sel);
    const b = book(), w = currentWork(b);
    w.media = [{mode:"Reference",type:"audio",filename:"sound.wav",version_key:"shared"}];
    const a = snapshot(w,{uid}), other = snapshot(w,{uid});
    b.recent = [a,other]; b.saved = [snapshot(w,{uid})];
    // Use local constructors so the same assertions hold in the owner's time zone and CI.
    a.time = +new Date(2020,0,9,20,56);
    b.saved[0].time = +new Date(2020,0,10,0,4);
    let writes = 0;
    const history = createBookHistory({host:{studio:{root},icon:()=>"",escape:String},storage:{},
      book:b, visible:()=>true, ready:()=>true, changed:()=>writes++, thumbnails(){}});
    const arm = '[data-history="arm"]', erase = '[data-history="erase"]';
    for (const section of ["recent","saved"]) {
      history.open(section);
      const n = writes;
      const [date,hour] = section === "recent" ? ["09.01.2020","20:56"] : ["10.01.2020","00:04"];
      assert.equal(q(".h3ps-history-list h4").textContent,date);
      assert.equal(q(".h3ps-history-item time").textContent,hour);
      assert.equal(q(".h3ps-history-item time").title,date+" · "+hour);
      q(arm).click();
      assert.equal(q(erase).hidden,false);
      assert.equal(q(".h3ps-history-detail"),null);
      assert.equal(history.escape(),true);
      assert.equal(q(erase).hidden,true);
      q(arm).click();
      assert.equal(dom.activeElement,q(arm));
      assert.equal(q(arm).getAttribute("aria-label"),"Cancel deletion");
      assert.equal(q(arm).nextElementSibling,q(erase));
      q(arm).click(); // Re-activating the focused button by keyboard cancels.
      assert.equal(q(erase).hidden,true);
      assert.equal(writes,n);
      q(arm).click();q(erase).click();
      assert.equal(writes,n+1);
      assert.deepEqual(b.recent,[other]);
      assert.equal(b.saved.length,section==="recent" ? 1 : 0);
      assert.equal(w.media[0].version_key,"shared");
    }
    const titles = ["Shot 10","Moon","Shot 2"];
    const names = () => Array.from(root.querySelectorAll("[data-history-entry] strong"),e=>e.textContent);
    for (const section of ["recent","saved"]) {
      // The newest entry deliberately comes last in natural name order.
      const original = titles.map((name,i)=>({...snapshot(w,{uid}),name,time:+new Date(2020,0,9-i,12)}));
      const beforeSearch = writes;
      b[section] = original.slice();
      history.open(section);
      assert.equal(q('[data-history="sort"]'),null);
      assert.deepEqual(names(),titles);
      const search = q("[data-history-search]");
      search.value = "sHoT";
      search.dispatchEvent(new win.Event("input"));
      assert.deepEqual(names(),["Shot 10","Shot 2"]);
      assert.deepEqual(Array.from(root.querySelectorAll(".h3ps-history-list h4"),e=>e.textContent),
        ["09.01.2020","07.01.2020"]);
      assert.deepEqual(b[section],original);
      assert.equal(writes,beforeSearch);
      q(arm).click();q(erase).click();
      assert.equal(writes,beforeSearch+1);
      assert.deepEqual(b[section],[original[1],original[2]]);
      history.open(section);
      assert.deepEqual(names(),["Moon","Shot 2"]);
    }
  } finally {
    for (const [k,d] of previous) if (d) Object.defineProperty(globalThis,k,d); else delete globalThis[k];
    await win.happyDOM.close();
  }
});

test("Saved snapshots are immutable and brief-only templates do not keep media",() => {
  const b=book(), w=currentWork(b);
  w.media=[{mode:"Reference",filename:"mountain.png",version_key:"old"},{mode:"I2VA",filename:"hidden.jpg"}];
  b.saved=[snapshot(w,{uid}),snapshot(w,{uid,type:"brief",name:"Greeting"})];
  w.drafts.Reference.prompt="edited";
  w.media[0].version_key="v2";
  assert.equal(b.saved[0].media.length,1);
  assert.equal(b.saved[0].prompt,"one");
  assert.equal(b.saved[1].prompt,"");
  assert.equal(b.saved[1].media.length,0);
  assert.equal(matchingEntries(b,"saved","MOUNTAIN alpha").length,1);
  const reopened=fromSnapshot(b,b.saved[0],uid);
  assert.notEqual(reopened.id,w.id);
  assert.equal(reopened.media[0].version_key,"old");
  reopened.media.length=0;
  assert.equal(b.saved[0].media.length,1);
  b.space="image";
  assert.equal(matchingEntries(b,"saved","").length,0);
});

test("opening a Sequence JSON leaves both Single mode drafts in their original tab", async () => {
  const {draftFile,parseDraft} = await import("../web/draft_files.js");
  const b = book(), source = currentWork(b);
  source.mode = "T2VA";
  source.drafts.T2VA = {brief:"text",prompt:"two",lyrics:""};
  const before = structuredClone(source);
  const incoming = draftFile("sequence",{...source.sequence,brief:"sequence"});
  const imported = fromTextDraft(b,parseDraft(JSON.stringify(incoming)),uid);
  assert.notEqual(imported.id,source.id);
  assert.equal(imported.inSequence,true);
  assert.equal(imported.sequence.brief,"sequence");
  imported.drafts.Reference.prompt = "edited elsewhere";
  assert.deepEqual(source,before);
});

test("Image Edit JSON enters its own tab without borrowing any existing attachment", async () => {
  const {draftFile,parseDraft}=await import("../web/draft_files.js");
  const encoded=draftFile("single",{mode:"H3Image",imageTask:"edit",duration:10,aspectRatio:"9:16",
    brief:"Sky",prompt:"Change the sky",instructions:null},["Original: example.png"]);
  const b=book();
  currentWork(b,"image").media=[{mode:"H3Image",id:"wrong"}];
  const imported=fromTextDraft(b,parseDraft(JSON.stringify(encoded)),uid);
  assert.equal(imported.mode,"H3Image");
  assert.equal(imported.imageTask,"edit");
  assert.equal(imported.drafts.H3ImageEdit.brief,"Sky");
  assert.equal(imported.drafts.H3Image.brief,"");
  assert.deepEqual(imported.media,[]);
  assert.equal(currentWork(b,"image").media[0].id,"wrong");
});

import { finishJob, jobRefs } from "../web/book_queue.js";

test("results belong to the submitting tab; newer edits go to History instead", () => {
  const b=book(), a=currentWork(b);
  a.media=[{version_key:"old",mode:"Reference"}];
  const queued=snapshot(a,{uid,type:"generate",model:"first"});
  const sub=freshWork(b,uid,a);
  b.groups.video.tabs.push(sub); b.groups.video.active=sub.id;
  assert.equal(finishJob(b,queued,a.id,"answer","meta"),a);
  assert.equal(currentWork(b).drafts.Reference.prompt,"one");
  assert.equal(a.drafts.Reference.prompt,"answer");
  const second=snapshot(sub,{uid,type:"refine",model:"second",instruction:"lighter"});
  sub.drafts.Reference.brief="new idea";
  assert.equal(finishJob(b,second,sub.id,"old result","meta"),null);
  assert.equal(sub.drafts.Reference.prompt,"one");
  assert.equal(b.recent[0].brief,"alpha");
  assert.equal(b.recent[0].prompt,"old result");
  assert.deepEqual(jobRefs([{owner:a.id,entry:queued,payload:{api_key:"secret"}}]),[{id:a.id,media:a.media}]);
  sub.drafts.Reference.brief="alpha";
  sub.media[0].version_key="crop";
  assert.equal(finishJob(b,second,sub.id,"old media","meta"),null);
  assert.equal(b.recent[0].media[0].version_key,"old");
});

test("rollover never removes a Saved version or applies a stale rewrite", () => {
  const b=book(), w=currentWork(b);
  const old=snapshot(w,{uid});
  b.saved=[old];
  for(let i=0;i<60;i++) finishJob(b,snapshot(w,{uid,type:"refine"}),w.id,String(i),"meta");
  assert.equal(b.recent.length,50);
  assert.equal(b.saved[0].prompt,"one");
  assert.equal(w.variants.Reference.restore.prompt,"58");
  assert.equal(w.drafts.Reference.prompt,"59");
});

test("reopening a profile recovers the successor of a committed in-flight save, but not another writer's stale edits",async () => {
  const local=store(), id=uid();
  let resolveSave, n=0, inflightToken;
  const newer=book(), earlier=structuredClone(newer);
  currentWork(newer).drafts.Reference.brief="newer";
  const first=createBookStorage({storage:local,uid,request:({action,token}) => {
    if (action==="read") return {revision:0};
    if (n++) return Promise.resolve({revision:2});
    inflightToken=token;
    return new Promise(resolve=>{resolveSave=resolve;});
  },
    onSaved:()=>{},onError:assert.fail});
  await first.open();
  const writing=first.write(earlier,true);
  first.write(newer);
  const retry=token=>createBookStorage({storage:local,uid,request:async()=>({revision:1,book:earlier,token}),onError:assert.fail});
  assert.deepEqual(await retry(inflightToken).open(),newer);
  assert.deepEqual(await retry(id).open(),earlier);
  resolveSave({revision:1});
  await writing;
});

test("inference never reuses a stale server epoch or begins a text-only job without one", async () => {
  const calls=[];
  const storage=createBookStorage({storage:store(),uid,request:async d => {
    calls.push(d);
    return d.action==="read" ? {revision:1,epoch:"first"} : {session_id:"new-session",epoch:"other"};
  },onError:assert.fail});
  await storage.open();
  assert.deepEqual((await storage.restore([])).assets,[]);
  await assert.rejects(storage.restore([],true),{code:"WRITER_RESTARTED"});
  assert.deepEqual(calls.map(c=>c.action),["read","restore","release"]);
  assert.equal(calls[1].frozen,true);
});

test("tab overflow reserves controls before placement and does not change the close pitch", () => {
  for (const ideal of [157,176]) {
    for (const firstHidden of [2,3,4,5,10,20]) {
      const row = (ideal + 3)*(firstHidden - 1)-3;
      for (const width of [row-0.1,row,row+1,row+ideal]) {
        const n = firstHidden;
        const { overflow, available, slot } = tabLayout(n,width,ideal,72);
        assert.equal(overflow,true);
        const [start,end] = tabWindow(Array(n).fill(slot),n-1,available,0);
        assert.equal(end,n);
        assert.ok((end-start)*(slot+3)-3 <= available);
        assert.ok(start>0);
        if (width>=row) assert.equal(tabLayout(n-1,width,ideal,72).overflow,false);
        if (width>=ideal+72) assert.equal(slot,ideal);
      }
    }
  }
});

test("history uses the panel wave only for audio, never over a visual or missing visual", () => {
  const song={type:"audio",version_key:"wave"};
  const noPreview={type:"image"}, clip={type:"video",version_key:"poster"};
  assert.equal((audioWave().match(/<i>/g)||[]).length,9);
  assert.equal(previewAsset([song]),song);
  assert.equal(previewAsset([song,noPreview]),noPreview);
  assert.equal(previewAsset([noPreview,song,clip]),clip);
  assert.equal(previewAsset([clip,song]),clip);
  assert.equal(previewAsset([]),undefined);
});

test("History remembers just a valid section per book scope, even across reload", async () => {
  const storage=store();
  const writer=async scope=>{
    const db=createBookStorage({storage,uid,request:async()=>({revision:0,book:null,scope})});
    await db.open(); return db;
  };
  const initial=await writer("first");
  assert.equal(initial.historySection,"recent");
  initial.historySection="saved";
  initial.historySection="details";
  assert.equal((await writer("first")).historySection,"saved");
  assert.equal((await writer("other")).historySection,"recent");
  (await writer("first")).historySection="recent";
  assert.equal((await writer("first")).historySection,"recent");
  const noRoom=await writer("quota");
  storage.setItem=()=>{throw Error("full")};
  noRoom.historySection="saved";
  assert.equal(noRoom.historySection,"saved");
});

test("overflow arrows page across every tab, without an extra step or cropped neighbors", () => {
  for (const n of [1,2,8,9,12,23]) {
    const slots = Array(n).fill(157);
    for (const available of [100,157,317,476,477,637,820]) {
      let [first,end] = tabWindow(slots,0,available);
      assert.equal(tabPage(first,end,n,-1),null);
      const reached = new Set();
      for (let steps=0;steps<n;steps++) {
        for (let j=first;j<end;j++) reached.add(j);
        if (end===n) break;
        assert.equal(tabPage(first,end,n,1,true),n-1);
        const i = tabPage(first,end,n,1);
        assert.equal(i,end);
        [first,end] = tabWindow(slots,i,available,i);
      }
      assert.equal(reached.size,n);
      assert.equal(tabPage(first,end,n,1),null);
      for (let steps=0;first>0 && steps<n;steps++) {
        assert.equal(tabPage(first,end,n,-1,true),0);
        const i = tabPage(first,end,n,-1);
        assert.ok(i>=0 && i<first);
        [first,end] = tabWindow(slots,i,available,i);
      }
      assert.equal(first,0);
    }
  }
});
