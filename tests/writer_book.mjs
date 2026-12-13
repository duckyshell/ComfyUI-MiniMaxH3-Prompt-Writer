import test from "node:test";
import assert from "node:assert/strict";
import { currentWork, newBook, freshWork, restoreChoice, mediaRefs, snapshot, fromSnapshot, fromTextDraft, matchingEntries } from "../web/writer_book.js";
import { createBookStorage } from "../web/book_storage.js";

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
  assert.equal(blank.name,"Prompt 2");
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
