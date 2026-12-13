// Serializable ownership only. No live sessions, credentials, DOM, or provider objects.
import { newSequence } from "./sequence_state.js";
export const VIDEO = ["T2VA", "I2VA", "FL2VA", "L2VA", "Reference"];
const IMAGE = ["H3Image", "H3ImageEdit"];
const MODES = { video: VIDEO, image: IMAGE, music: ["Music3"] };
export const clone = value => JSON.parse(JSON.stringify(value));
export const spaceFor = mode => mode === "Music3" ? "music" : mode === "H3Image" ? "image" : "video";
export const keyFor = work => work.mode === "H3Image" && work.imageTask === "edit" ? "H3ImageEdit" : work.mode;
export const currentWork = (book, space = book.space) => {
  const group = book.groups[space];
  return group.tabs.find(t => t.id === group.active);
};
export const mediaRefs = assets => assets.map(({ id, type, filename, mode, reference, version_key }) =>
  ({ id, type, filename, mode, reference, version_key }));

function draftsFor(space, source, empty) {
  const entries = [];
  for (const key of MODES[space]) {
    const draft = source?.[key];
    if (draft && typeof draft.brief === "string" && typeof draft.prompt === "string") {
      entries.push([key, { brief:draft.brief, prompt:draft.prompt, lyrics:typeof draft.lyrics === "string" ? draft.lyrics : "" }]);
    } else if (empty) entries.push([key, { brief:"", prompt:"", lyrics:"" }]);
  }
  return Object.fromEntries(entries);
}

function tab(space, ordinal, uid, source = {}, blank = true) {
  const mode = space === "video" ? (VIDEO.includes(source.mode) ? source.mode : "Reference")
    : space === "image" ? "H3Image" : "Music3";
  return {
    id:uid(), name:`Prompt ${ordinal}`, mode,
    imageTask:source.imageTask === "edit" ? "edit" : "describe",
    drafts:draftsFor(space, source.modeDrafts, blank), media:[],
    duration:source.durationSeconds || 10, ratio:source.aspectRatio || "16:9",
    variants:{}, sequence:space === "video" ? newSequence() : null, inSequence:false,
  };
}

function legacy(storage, key) {
  try { return JSON.parse(storage.getItem(key)); } catch { return null; }
}

export function newBook(studio, storage, uid) {
  const book = { version:2, space:spaceFor(studio.mode), groups:{}, recent:[], saved:[], undo:null, jobs:[] };
  for (const space of Object.keys(MODES)) {
    const first = tab(space,1,uid,studio,false);
    book.groups[space] = { tabs:[first], active:first.id, next:2 };
  }
  const video = currentWork(book,"video");
  video.mode = VIDEO.includes(studio.mode) ? studio.mode : studio.lastVideoMode || "Reference";
  if (studio.sequence?.state) video.sequence = clone(studio.sequence.state);
  // PR #50 stored transient session IDs, not durable media. Never bind stale IDs
  // to a newly started server. Leave its originals and per-mode drafts intact.
  const prior = legacy(storage, "h3ps.promptTabs.v1");
  if (prior?.version === 1 && Array.isArray(prior.tabs)) {
    const group = book.groups.video;
    for (const old of prior.tabs.slice(0,20)) {
      if (!old || !VIDEO.includes(old.mode)) continue;
      const restored = tab("video",group.next++,uid,old);
      if (typeof old.name === "string" && old.name.trim()) restored.name = old.name.trim().slice(0,80);
      group.tabs.push(restored);
      if (old.id === prior.activeId) group.active = restored.id;
    }
  }
  const prefills = legacy(storage, "h3ps.briefPrefills.v1");
  if (Array.isArray(prefills)) {
    for (const row of prefills) {
      if (typeof row?.text !== "string" || !row.text) continue;
      book.saved.push({ id:uid(), type:"brief", name:String(row.name || "Imported brief"),
        space:"video", mode:VIDEO.includes(row.mode) ? row.mode : "Reference",
        brief:row.text, time:Date.now(), media:[], prompt:"" });
    }
  }
  return book;
}

export function freshWork(book, uid, copy = null, space = book.space) {
  const group = book.groups[space], current = currentWork(book,space);
  const item = tab(space,group.next,uid,{ mode:current.mode, imageTask:current.imageTask });
  if (copy) Object.assign(item, clone(copy), { id:item.id, name:`${copy.name.slice(0,74)} copy` });
  return item;
}

export function snapshot(work, { uid, name = work.name, type = "work", model, instruction } = {}) {
  const key = keyFor(work), draft = work.drafts[key] || { brief:"", prompt:"" };
  const briefOnly = type === "brief";
  return clone({
    id:uid(), time:Date.now(), space:spaceFor(work.mode), mode:work.mode, imageTask:work.imageTask,
    name, type, brief:draft.brief, prompt:briefOnly ? "" : draft.prompt,
    media:briefOnly ? [] : work.media.filter(a => a.mode === work.mode),
    ...(!briefOnly && {duration:work.duration, ratio:work.ratio, model, instruction}),
  });
}

export function fromSnapshot(book, entry, uid) {
  const item = freshWork(book,uid);
  item.mode = entry.mode;
  item.imageTask = entry.imageTask || "describe";
  item.name = entry.name;
  item.media = clone(entry.media);
  item.duration = entry.duration || 10;
  item.ratio = entry.ratio || "16:9";
  item.drafts[keyFor(item)] = { brief:entry.brief, prompt:entry.prompt, lyrics:"" };
  return item;
}

export function restoreChoice(book, undo) {
  const group = book.groups[undo.space];
  const index = group.tabs.findIndex(t => t.id === undo.work.id);
  if (index < 0) return { index:Math.min(undo.index,group.tabs.length), replace:false };
  const current = group.tabs[index];
  // Never overwrite any edits made after the operation, including hidden modes.
  return { index, replace:JSON.stringify(current) === undo.after, fork:JSON.stringify(current) !== undo.after };
}

export function matchingEntries(book, section, query) {
  const words = query.toLowerCase().trim().split(/\s+/);
  return book[section].filter(item => {
    if (item.space !== book.space) return false;
    const haystack = [item.name,item.brief,item.prompt,item.mode,item.model,
      ...item.media.map(a => a.filename)].join("\n").toLowerCase();
    return words.every(w => haystack.includes(w));
  });
}

export function fromTextDraft(book, value, uid) {
  const d = value.content;
  const sequence = value.kind === "sequence";
  const mode = sequence ? "Reference" : d.mode;
  const item = freshWork(book,uid,null,spaceFor(mode));
  item.mode = mode;
  item.imageTask = d.imageTask || "describe";
  if (sequence) {
    item.sequence = clone(d);
    item.inSequence = true;
  } else {
    item.duration = d.duration;
    item.ratio = d.aspectRatio;
    item.drafts[keyFor(item)] = { brief:d.brief, prompt:d.prompt, lyrics:"" };
  }
  return item;
}
