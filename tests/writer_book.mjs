import test from "node:test";
import { frameLabel, tabLayout, tabWindow, workContents } from "../web/book_ui.js";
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
