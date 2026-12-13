import { observeWriterMedia, workspaceRequest } from "./api/h3studio.js";
import { createBookStorage } from "./book_storage.js";
import { updateDuration } from "./writer_controls.js";
import { createBookTabs } from "./book_tabs.js";
import { availableVideoMode } from "./studio_state.js";
import { clone, currentWork, freshWork, fromTextDraft, keyFor, mediaRefs, newBook, restoreChoice, spaceFor } from "./writer_book.js";

// The existing editors are projections of one work at a time. Never use a
// different tab's live session or reassign a draft by its displayed name.
export function createWriterWorkspace(host) {
  const { studio, icon, escape, uid, toast } = host;
  const { root } = studio;
  const find = sel => root.querySelector(sel);
  const panel = find(".h3ps-input-panel");
  const output = find("[data-output]");
  let saveProblem;
  let book, switching = false, opening = true, undoTimer, failedOpen = false;
  const current = () => currentWork(book);
  const group = () => book.groups[book.space];
  const visible = () => book && book.space !== "music" && !studio.sequence.active;
  const status = new Map();
  const storage = createBookStorage({
    uid, storage:localStorage, request:workspaceRequest,
    onError:problem, onSaved:() => { if (!failedOpen && studio.assets.every(a => a.version_key)) resolved(); },
  });
  const tabs = createBookTabs({ root, icon, escape, thumbnails, select:id => activate(book.space,id), action,
    rename(id,name) { group().tabs.find(t => t.id === id).name = name; changed(true); } });
  const thumbs = new Map();
  const context = {
    host, current, storage, get book() { return book; }, visible, action, openWork, changed, capture,
    remember, draw, thumbnails, ready, status, get switching() { return switching || opening; },
  };
  const historyView = host.history?.(context);
  const queue = host.queue?.(context);

  // Don't submit a generation while the user confirms a filename, renames
  // a tab or searches History. Preserve the host shortcut in the editor.
  root.addEventListener("keydown",event => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey) &&
        event.target.closest(".h3ps-tabline,.h3ps-work-menu,.h3ps-history,.h3ps-book-meter,.h3ps-history-toggle,.h3ps-history-save")) {
      event.stopPropagation();
    }
  });

  // Dismissing a notice is not an acknowledgement from storage. Keep the
  // failure available to Save, even after the tab changes.
  function problem(error) {
    saveProblem = error;
    if (storage.conflict) {
      const music = studio.mode === "Music3";
      const message = storage.conflict.savedLocally
        ? "This window kept your text. After reloading, choose " + (music ? "Save text." : "Open copy.")
        : "Copy your text before reloading. This window could not save it.";
      toast("Newer work saved in another window",message,null,
        music ? null : {label:"Save text draft", onClick:host.saveTextDraft},
        {owner:"storage", sticky:true, tone:"error"});
      return;
    }
    toast(failedOpen ? "Writer could not open" : "Changes not saved", "Keep this tab open.",
      error.message, {label:"Retry", onClick:retry}, {owner:"storage", sticky:true, tone:"error"});
  }
  function resolved() {
    if (!saveProblem) return;
    saveProblem = null;
    host.dismiss("storage");
  }

  async function retry() {
    if (failedOpen) return open();
    try {
      await storage.pin(studio.sessionId,studio.assets);
      if (await changed(true)) toast("Changes saved", "", null, null, {passive:true});
    } catch (error) { problem(error); }
  }

  function ready(forSave = false) {
    if (opening || switching || storage.busy || studio.requestBusy) {
      toast("Please wait", "Finish the current operation before switching work.");
      return false;
    }
    if (failedOpen || storage.conflict || (forSave && saveProblem)) {
      problem(saveProblem);
      return false;
    }
    if (studio.assets.some(a => !a.version_key)) {
      problem(new Error("Keep this tab open and retry saving the media first."));
      return false;
    }
    return true;
  }

  function thumbnails() {
    const targets = root.querySelectorAll("img[data-book-thumb]");
    const visibleKeys = new Set(Array.from(targets, img => img.dataset.bookThumb));
    for (const [key,url] of thumbs) if (!visibleKeys.has(key)) {
      if (url) URL.revokeObjectURL(url);
      thumbs.delete(key);
    }
    for (const img of targets) {
      const key = img.dataset.bookThumb;
      if (thumbs.has(key)) {
        const url = thumbs.get(key);
        if (url && img.src !== url) img.src = url;
        continue;
      }
      thumbs.set(key,null);
      storage.call("preview",{key}).then(blob => {
        if (!thumbs.has(key) || thumbs.get(key)) return;
        const url = URL.createObjectURL(blob);
        thumbs.set(key,url);
        for (const el of root.querySelectorAll("img[data-book-thumb]")) {
          if (el.dataset.bookThumb === key) el.src = url;
        }
      }).catch(() => { img.hidden = true; });
    }
  }

  function draw() {
    if (!book || switching || opening) return;
    const advanced = visible();
    // In Standalone only Reference and Sequence have an Actions tool.
    find("[data-clear-control]").hidden = !host.hasCanvas && advanced && studio.mode !== "Reference";
    root.classList.toggle("has-work-tabs",advanced);
    tabs.render(group(),advanced,t => queue?.state(t) || status.get(t.id));
    historyView?.sync();
    queue?.sync();
    thumbnails();
  }

  function capture() {
    if (!book || switching || opening) return;
    const work = current();
    work.mode = studio.mode;
    if (book.space === "image") work.imageTask = studio.imageTask;
    const key = keyFor(work);
    studio.modeDrafts[key] = host.fields();
    work.drafts = clone(studio.modeDrafts);
    work.duration = studio.durationSeconds;
    work.ratio = studio.aspectRatio;
    work.media = mediaRefs(studio.assets);
    work.variants[key] = {
      baseline:studio.lastModelPrompt, meta:studio.lastModelMeta, restore:studio.refineRestore,
      instruction:find("[data-refine-instruction]").value,
    };
    if (book.space === "video") {
      work.sequence = clone(studio.sequence.state);
      work.inSequence = studio.sequence.active;
    }
    return work;
  }

  function changed(immediate = false) {
    if (!book || opening || switching || failedOpen) return;
    capture();
    draw();
    if (studio.assets.some(a => !a.version_key)) return;
    return storage.write(book,immediate);
  }

  function restoreVariant() {
    if (!book) return;
    const work = current(), saved = work.variants[keyFor({mode:studio.mode,imageTask:studio.imageTask})];
    find("[data-refine-instruction]").value = saved?.instruction || "";
    if (!saved) return;
    studio.lastModelPrompt = saved.baseline;
    studio.lastModelMeta = saved.meta;
    studio.refineRestore = saved.restore;
    find("[data-refine-restore]").hidden = !saved.restore;
    host.modified();
  }

  async function apply(space, work, install = () => {}) {
    const old = studio.sessionId;
    switching = true;
    const area = find(".h3ps-workspace");
    area.inert = true;
    try {
      // Resolve a pending save before changing which draft owns the editor.
      // On conflict, keep both Save text draft and reload recovery on that work.
      if (!opening && !await storage.flush() && storage.conflict) return false;
      const session = await storage.restore(work.media);
      historyView?.close(false);
      tabs.dismiss();
      install();
      book.space = space;
      group().active = work.id;
      studio.sessionId = session.session_id;
      studio.assets = session.assets;
      studio.mediaFilter = "all";
      studio.modeDrafts = clone(work.drafts);
      // A Direct model may have changed while Image or Music was open.
      // Keep every stored draft; choose a usable editor for Single on return.
      studio.mode = space === "video" ? availableVideoMode(studio.selectedModel,work.mode) : work.mode;
      studio.imageTask = currentWork(book,"image").imageTask;
      studio.lastVideoMode = availableVideoMode(studio.selectedModel,currentWork(book,"video").mode);
      studio.durationSeconds = work.duration;
      studio.aspectRatio = work.ratio;
      studio.aspectControl.update(work.ratio);
      // Reading a pre-limit work must not clamp and write the slider value into it.
      updateDuration(root,work.duration);
      host.refine(false);
      if (work.sequence) studio.sequence.loadDraft(clone(work.sequence), work.inSequence);
      else studio.sequence.setActive(false);
      host.refresh();
      panel.scrollTop = 0;
      output.scrollTop = 0;
      find("[data-reference-peek]").hidden = true;
      if (session.assets.some(a => a.status === "missing")) {
        toast("Missing source","Choose Replace on the marked card to relink it. Its reference number is reserved.",null,null,{durationMs:12000});
      }
      if (old && old !== studio.sessionId) await storage.release(old);
      return true;
    } catch (error) {
      if (opening) throw error;
      toast("Could not open work", error.message);
      return false;
    } finally {
      switching = false;
      area.inert = false;
      changed(true);
    }
  }

  async function activate(space,id) {
    if (!ready()) return;
    if (book.space === space && (!id || id === group().active)) return;
    const next = book.groups[space];
    const work = next.tabs.find(t => t.id === (id || next.active));
    if (!work) return;
    if (queue?.busy && (space === "music" || work.inSequence)) {
      toast("Queue active","Music 3 and Sequence become available after the Writer queue finishes.");
      return;
    }
    capture();
    await apply(space,work);
  }

  async function openWork(work) {
    if (!ready()) return;
    capture();
    if (queue?.busy && work.inSequence) {
      toast("Writer queue active","Wait for generation to finish before loading a Sequence.");
      return false;
    }
    const space = spaceFor(work.mode);
    return apply(space,work,() => { book.groups[space].next++; book.groups[space].tabs.push(work); });
  }

  function remember(work, title, detail, index = group().tabs.findIndex(t => t.id === work.id)) {
    capture();
    const after = group().tabs.find(t => t.id === work.id);
    const entry = book.undo = { space:book.space, work, index, title, after:after ? JSON.stringify(after) : null };
    // Pause the real restore deadline as well as the visible countdown.
    function onHold(held, remaining) {
      if (book.undo !== entry) return;
      clearTimeout(undoTimer);
      if (held) return;
      entry.until = Date.now() + remaining;
      undoTimer = setTimeout(() => { book.undo = null; changed(true); }, remaining);
    }
    onHold(false,15000);
    changed(true);
    toast(title,detail,null,{label:"Undo",onClick:undo},{durationMs:15000,tabClosed:!after,onHold});
  }

  async function undo() {
    if (!ready() || !book.undo || book.undo.until <= Date.now()) return;
    capture();
    const entry = book.undo, {index,replace,fork} = restoreChoice(book,entry);
    const target = book.groups[entry.space];
    const restored = clone(entry.work);
    if (fork || queue?.has(restored.id)) {
      restored.id = uid();
      restored.name = restored.name.slice(0,68) + " · restored";
    }
    if (await apply(entry.space,restored,() => {
      if (replace && restored.id === entry.work.id) target.tabs[index] = restored;
      else target.tabs.splice(index,0,restored);
      book.undo = null;
    })) {
      clearTimeout(undoTimer);
      if (fork) toast("Restored in a separate tab","Your newer edits are unchanged.");
    }
  }

  async function action(kind,id) {
    if (!ready()) return;
    capture();
    const g = group();
    if (kind === "new" || kind === "duplicate") {
      return openWork(freshWork(book,uid,kind === "duplicate" ? current() : null));
    }
    const index = g.tabs.findIndex(t => t.id === id);
    if (index < 0) return;
    const before = clone(g.tabs[index]);
    if (kind === "close") {
      if (g.tabs.length === 1) return;
      if (queue?.has(id)) {
        toast("Work in progress","Cancel the request or remove it from the queue before closing this tab.");
        return;
      }
      if (g.active === id) {
        const neighbor = g.tabs[index+1] || g.tabs[index-1];
        if (!await apply(book.space,neighbor,() => {
          book.undo = { space:book.space, work:before, index };
          g.tabs.splice(index,1);
        })) return;
      } else g.tabs.splice(index,1);
      remember(before,"Tab closed",before.name,index);
    } else {
      const ok = kind === "prompts" ? host.clearPrompts({notify:false})
        : await host.clearMedia({includePrompts:kind === "all"});
      if (!ok) return;
      remember(before,kind === "all" ? "Current mode cleared" : kind === "media" ? "Media cleared" : "Prompts cleared",before.name,index);
    }
  }

  function offerRecovery() {
    const work = storage.unsaved();
    if (!work) return;
    if (work.mode === "Music3") {
      const {brief,lyrics,prompt} = work.drafts.Music3;
      toast("Unsaved Music 3 draft","The saved version is unchanged.",null,{label:"Save text",onClick:() => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([[brief,lyrics,prompt].join("\n\n")],{type:"text/plain"}));
        link.download = "h3-music-draft.txt";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href),1000);
        storage.recovered();
      }},{sticky:true});
      return;
    }
    toast("Unsaved draft from this window","Recover the text in a new tab. Reattach any media.",null,
      {label:"Open copy",onClick:async () => {
        const copy = {...work, id:uid(), name:work.name.slice(0,68)+" · recovered"};
        if (await openWork(copy) && await storage.flush()) storage.recovered();
      }},{sticky:true});
  }

  async function open() {
    opening = true;
    failedOpen = false;
    const area = find(".h3ps-workspace");
    area.inert = true;
    try {
      const saved = await storage.open();
      book = saved || newBook(studio,localStorage,uid);
      const interrupted = [...book.jobs || [], ...book.interrupted || []];
      delete book.interrupted;
      book.jobs = [];
      book.undo = null;
      await apply(book.space,current());
      observeWriterMedia((id,run) => id === studio.sessionId ? storage.mutation(id,run) : run());
      if (interrupted.length) {
        for (const job of interrupted) status.set(job.id,{ type:"error", label:"!", title:"Interrupted · not resubmitted" });
        toast("Writer restarted","Unfinished requests were not sent again. Review marked tabs before generating.");
      }
      resolved();
    } catch (error) {
      failedOpen = true;
      problem(error);
    } finally {
      opening = false;
      area.inert = false;
      draw();
      if (!failedOpen && book) {
        capture();
        storage.opened(book);
        changed(true);
        offerRecovery();
      }
    }
  }

  root.addEventListener("input",e => {
    if (e.target.matches("[data-duration-slider], [data-refine-instruction]")) changed();
  });
  window.addEventListener("pagehide",() => changed(true));
  document.addEventListener("visibilitychange",() => {
    if (document.visibilityState === "hidden") changed(true);
  });
  return { open, activate, importDraft:value => openWork(fromTextDraft(book,value,uid)), changed, restoreVariant, draw, queue, historyView, storage, ready,
    close() { tabs.dismiss(); historyView?.close(false); changed(true); },
    escape:() => tabs.escape() || historyView?.escape(),
    resetVariants() { if (book) current().variants = {}; },
    get busy() { return switching || opening || storage.busy; },
  };
}
