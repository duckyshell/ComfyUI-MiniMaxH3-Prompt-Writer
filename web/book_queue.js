import { clone, keyFor, snapshot } from "./writer_book.js";
import { generationButtonMarkup } from "./writer_controls.js";

const recentLimit = 50;
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));

// Completion never targets "the current tab". Even an inactive mode can receive
// a result, but only when the submitted text and the ordered references match.
export function finishJob(book, entry, owner, prompt, meta) {
  book.recent.unshift({ ...entry, prompt, time:Date.now() });
  book.recent.splice(recentLimit);
  const work = book.groups[entry.space].tabs.find(w => w.id === owner);
  const key = keyFor(entry);
  const draft = work?.drafts[key];
  if (!draft || entry.prompt !== draft.prompt || entry.brief !== draft.brief) return null;
  const versions = work.media.filter(a => a.mode === entry.mode).map(a => a.version_key);
  if (versions.length !== entry.media.length || entry.media.some((a,i)=>versions[i] !== a.version_key)) return null;
  if (entry.space === "video" && (entry.duration !== work.duration || entry.ratio !== work.ratio)) return null;
  const variant = work.variants[key] || {};
  const instruction = variant.instruction || "";
  const restore = entry.type === "refine" ? {
    prompt:draft.prompt, lastModelPrompt:variant.baseline ?? null,
    meta:variant.meta || "", lastModelMeta:variant.meta ?? null,
  } : null;
  draft.prompt = prompt;
  work.variants[key] = { baseline:prompt,meta,restore,
    instruction:entry.instruction === instruction.trim() ? "" : instruction };
  return work;
}

// Only the tab and version references are journalled. A connected provider or
// frozen payload never goes into localStorage, the book, or a retry-on-load path.
export function jobRefs(jobs) {
  return jobs.map(({ owner,entry }) => ({ id:owner, media:entry.media }));
}

export function createBookQueue(ctx) {
  const { host, current, storage, ready, capture, changed, status } = ctx;
  const { studio, toast, uid, icon, inference:api } = host;
  const q = sel => studio.root.querySelector(sel);
  const button = q("[data-generate]"), refine = q("[data-refine-submit]");
  const memory = q("[data-comfy-memory-action]"), progress = q("[data-status]");
  const jobs = [];
  let running, stamp, wasActive = false;
  const has = owner => jobs.some(j => j.owner === owner);

  function state(work) {
    const index = jobs.findIndex(j => j.owner === work.id);
    if (index < 0) return status.get(work.id);
    return index === 0 ? {type:"running",title:jobs[0].phase,label:"●"}
      : {type:"waiting",title:`Waiting · ${index} in queue`,label:`#${index}`};
  }

  function sync() {
    if (!ctx.visible() || studio.requestBusy) return;
    const active = jobs.length > 0;
    const job = jobs.find(j=>j.owner === current().id);
    const first = jobs[0], inProgress = job && job === first;
    const label = inProgress ? "Cancel" : job ? "Remove from queue" : active ? "Add to queue" : "Generate prompt";
    if (stamp !== label || q("[data-generate-label]")?.textContent !== label) {
      stamp = label;
      button.innerHTML = generationButtonMarkup(icon,!!inProgress,label);
      button.classList.toggle("is-cancel",!!job);
    }
    button.disabled = !!job?.cancelled;
    refine.disabled = !!job;
    const next = active && !job ? "Queue refinement" : "Refine";
    if (refine.textContent.trim() !== next) refine.innerHTML = icon("write",13)+" "+next;
    if (active || wasActive) {
      progress.hidden = !active;
      if (active) {
        progress.querySelector("strong").textContent = first.phase;
        q("[data-status-detail]").textContent = first.entry.name + (jobs.length > 1 ? ` · ${jobs.length-1} waiting` : "");
      }
      memory.disabled = active || !api.memory || !!studio.comfyVramReleaseInFlight;
      for (const b of studio.root.querySelectorAll('[data-workspace="music"],[data-seq-selector],[data-seq-selector-caret]')) {
        b.disabled = active;
        b.title = active ? "Available when the Writer queue finishes" : "";
        b.setAttribute("aria-disabled",String(active));
      }
      if (active !== wasActive) api.lifecycle();
    }
    wasActive = active;
  }
  // A navigation can reject a fetch before the old document is torn down.
  // Never replace the durable interruption markers or start the next job then.
  let leaving = false;
  window.addEventListener("pagehide",event => {
    if (event.persisted) {
      // The host may have an unsaved graph. Never reload it on BFCache restore.
      if (jobs.length) interrupt("Interrupted · not resubmitted");
      return;
    }
    leaving = true;
    for (const job of jobs) job.cancelled = true;
  });
  function persist() {
    if (leaving) return;
    ctx.book.jobs = jobRefs(jobs);
    return changed(true);
  }
  function show(job,phase) {
    job.phase = phase;
    ctx.draw();
  }
  async function remove(job) {
    if (job.cancelled) return;
    job.cancelled = true;
    if (job !== running) {
      jobs.splice(jobs.indexOf(job),1);
      persist();
      toast("Removed from queue",job.entry.name);
      return;
    }
    show(job,"Cancelling");
    if (job.sent) {
      try { await api.cancel(job.session); }
      catch (error) { toast("Cancel not confirmed",error.message); }
    }
  }
  function interrupt(reason) {
    for (const job of jobs.splice(running ? 1 : 0)) {
      status.set(job.owner,{type:"error",label:"!",title:reason});
      (ctx.book.interrupted ||= []).push({id:job.owner});
    }
    persist();
  }
  async function waitForEditor() {
    while (ctx.switching || storage.busy) await sleep(30);
  }
  async function pump() {
    if (running) return;
    while (jobs.length && !leaving) {
      const job = running = jobs[0];
      const { owner,entry } = job;
      let completed = false;
      try {
        await waitForEditor();
        // Changes made while a write was in flight must also be acknowledged.
        if (!await persist()) throw Object.assign(new Error("Save the work before sending it."),{code:"WRITE_FAILED"});
        if (job.cancelled) continue;
        const session = await storage.restore(entry.media,true);
        job.session = session.session_id;
        job.payload.session_id = job.session;
        job.payload.writer_epoch = session.epoch;
        if (job.cancelled) continue;
        const prepared = await api.prepare(job);
        if (!prepared || job.cancelled) {
          if (!job.cancelled) status.set(owner,{type:"error",title:"Preparation stopped",label:"!"});
          continue;
        }
        await waitForEditor();
        if (job.cancelled) continue;
        show(job,entry.type === "refine" ? "Refining" : "Generating");
        job.sent = true;
        const result = await api.run(job);
        job.sent = false;
        await waitForEditor();
        if (job.cancelled) continue;
        if (!result?.prompt) throw new Error("The provider returned no prompt.");
        capture();
        const work = finishJob(ctx.book,entry,owner,result.prompt,api.meta(result));
        completed = true;
        status.set(owner,{type:"done",title:work ? "Ready" : "New result in History",label:work ? "Ready" : "History"});
        if (work === current()) {
          studio.modeDrafts = clone(work.drafts);
          if (keyFor(work) === keyFor(entry)) {
            const v = work.variants[keyFor(entry)];
            q("[data-output]").value = result.prompt;
            q("[data-refine-instruction]").value = v.instruction;
            q("[data-refine-restore]").hidden = !v.restore;
            q(".h3ps-editor-meta span:last-child").textContent = v.meta;
            studio.lastModelPrompt = v.baseline;
            studio.lastModelMeta = v.meta;
            studio.refineRestore = v.restore;
            host.modified();
            api.paint(result,job);
          }
        }
        api.notice(job,result,!!work);
      } catch (error) {
        if (error.code === "GENERATION_CANCELLED") job.cancelled = true;
        if (!job.cancelled) {
          status.set(owner,{type:"error",label:"!",title:error.message});
          if (!error.code || ["WRITER_RESTARTED","WRITE_FAILED","GENERATION_BUSY","WORKSPACE_IO","WORKSPACE_CONFLICT"].includes(error.code)) {
            interrupt("Stopped · not resubmitted");
          }
          api.error(job,error);
        }
      } finally {
        if (job.cancelled && !completed) toast("Request cancelled",entry.name);
        job.sent = false;
        await api.settle(job);
        await waitForEditor();
        if (job.session) await storage.release(job.session);
        await waitForEditor();
        jobs.shift();
        persist();
      }
    }
    running = null;
  }
  function submit(type) {
    if (!ctx.visible() || studio.requestBusy || ctx.switching) return;
    const job = jobs.find(j=>j.owner === current().id);
    if (job) return type === "generate" ? remove(job) : undefined;
    if (!ready()) return;
    if (studio.comfyVramReleaseInFlight) return toast("Memory busy","Wait for the VRAM release to finish.");
    const work = capture();
    const settings = api.build(type);
    if (!settings) return;
    const entry = snapshot(work,{uid,type,model:settings.model.name,instruction:settings.payload.instruction});
    const item = { owner:work.id,entry,phase:"Preparing",...settings };
    status.delete(work.id);
    if (ctx.book.interrupted) ctx.book.interrupted = ctx.book.interrupted.filter(t => t.id !== work.id);
    jobs.push(item);
    persist();
    // The tab position and footer already reflect the queue.
    pump();
  }
  return { sync, has, state, submit, interrupt,
    owns:job => ctx.visible() && current().id === job.owner && keyFor(current()) === keyFor(job.entry) && studio.selectedModel?.id === job.model.id,
    handles:ctx.visible, get busy() { return jobs.length > 0; },
    get usesApi() { return jobs.some(job => job.model.family === "api"); } };
}
