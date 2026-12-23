import { currentWork } from "./writer_book.js";

// One ordered write stream. Only a short-lived text/revision recovery journal
// goes in browser storage, never thumbnails, raw media or provider settings.
const PROFILE = "h3ps.book.profile.v2";

export function createBookStorage({ storage, uid, request, onError, onSaved, session }) {
  let viewScope, sectionKey, section, profile, journal, revision, epoch, pending, inflight, timer, last, busy = 0, failed;
  let fromServer, conflictKey, conflict, savedHistory;
  const snapshot = book => {
    if (!book) return {};
    const { recent, saved, ...draft } = book;
    return { draft:JSON.stringify(draft), history:JSON.stringify({recent, saved}) };
  };
  const unpack = item => ({ ...JSON.parse(item.draft), ...JSON.parse(item.history) });
  const call = (action, data = {}) => request({ action, profile, ...data });

  function recovery() {
    try { return JSON.parse(storage.getItem(journal)); } catch { return null; }
  }

  // A stale edit belongs to one window. Never replay it over the shared
  // book. Keep the active tab's text without jobs, media or provider data.
  function textCopy(book) {
    const work = currentWork(book);
    const copy = { ...work, media:[] };
    if (work.sequence) copy.sequence = { ...work.sequence, first:null, last:null, references:[],
      chunks:work.sequence.chunks.map(c => ({ ...c, additions:[], exclusions:[] })) };
    return copy;
  }

  function readWindow(key) {
    try { return JSON.parse((session || sessionStorage).getItem(key)); }
    catch { return null; }
  }

  function keepWindow(key,value) {
    try {
      (session || sessionStorage).setItem(key,JSON.stringify(value));
      return true;
    } catch { return false; }
  }

  function clearWindow(key) {
    try { (session || sessionStorage).removeItem(key); } catch { /* optional */ }
  }

  const unsaved = () => readWindow(conflictKey);
  const recovered = () => clearWindow(conflictKey);

  async function open() {
    profile = storage.getItem(PROFILE);
    if (!profile) {
      profile = uid();
      storage.setItem(PROFILE,profile);
    }
    const result = await call("read");
    revision = result.revision;
    epoch = result.epoch;
    viewScope = result.scope || profile;
    journal = `${PROFILE}.pending.${viewScope}`;
    conflictKey = journal + ".conflict";
    // This is a local view preference, not part of an exported draft. Scope
    // it like the recovery journal so a different Comfy user starts fresh.
    sectionKey = `${PROFILE}.history.${viewScope}`;
    section = "recent";
    try { if (storage.getItem(sectionKey) === "saved") section = "saved"; } catch { /* optional */ }
    const local = recovery();
    let book = result.book;
    // A compact draft can borrow history only from the exact base revision.
    if (local?.draft && book && local.revision === revision) {
      local.book = { ...local.draft, recent:book.recent, saved:book.saved };
    }
    if (local?.book && local.token !== result.token &&
        (local.revision === revision || (local.parent && local.parent === result.token))) {
      book = local.book;
    } else if (local && local.token === result.token) storage.removeItem(journal);
    if (book && (book.version !== 2 || !book.groups?.video?.tabs?.length ||
        !book.groups.image?.tabs?.length || !book.groups.music?.tabs?.length)) {
      throw new Error("Unrecognized Writer book. The original was kept; saving is paused.");
    }
    // Reload can beat the 409 response. Only recover this window's edit;
    // another browser tab may already have replaced the shared journal.
    const own = readWindow(journal);
    if (own?.token && own.token === result.token) clearWindow(journal);
    else if (own?.work && !(book === local?.book && own.token === local?.token) &&
        keepWindow(conflictKey,own.work)) {
      clearWindow(journal);
      if (local?.token === own.token) storage.removeItem(journal);
    }
    fromServer = book && book === result.book;
    last = snapshot(result.book);
    savedHistory = last.history;
    return book;
  }

  // Restoring an editor can normalize defaults and hide stale Undo or job
  // markers. That is not an edit. A recovered journal must still be committed.
  function opened(book) {
    if (fromServer) last = snapshot(book);
    fromServer = false;
  }

  function write(book, immediate = false) {
    if (!journal) return;
    if (conflict) {
      conflict.savedLocally = keepWindow(conflictKey,textCopy(book));
      return false;
    }
    const next = snapshot(book);
    if (last.draft !== next.draft || last.history !== next.history) {
      last = next;
      const meta = { token:uid(), revision, parent:inflight?.token || null };
      pending = { ...next, ...meta };
      keepWindow(journal,{ token:pending.token, work:textCopy(book) });
      try {
        // An in-flight write may become the parent on reload. Preserve a full
        // snapshot in that case, and whenever history itself changed.
        const entry = !inflight && next.history === savedHistory
          ? { ...meta, draft:JSON.parse(next.draft) } : { ...meta, book };
        storage.setItem(journal, JSON.stringify(entry));
      } catch {
        // The server can hold larger documents than localStorage.
        immediate = true;
      }
    }
    clearTimeout(timer);
    if (immediate) return flush();
    if (pending) timer = setTimeout(flush, 190);
  }

  async function flush() {
    if (conflict) return false;
    if (inflight) {
      const ok = await inflight.promise;
      return ok && (pending || inflight) ? flush() : ok;
    }
    if (!pending) return !failed;
    const next = pending;
    pending = null;
    inflight = next;
    next.promise = call("write",{ revision, book:unpack(next), token:next.token })
      .then(result => {
        revision = result.revision;
        savedHistory = next.history;
        if (readWindow(journal)?.token === next.token) clearWindow(journal);
        if (recovery()?.token === next.token) storage.removeItem(journal);
        failed = false;
        onSaved();
        return true;
      }).catch(error => {
        if (error.code === "WORKSPACE_CONFLICT" && error.details?.reason === "revision") {
          conflict = error;
          const latest = pending || next;
          conflict.savedLocally = keepWindow(conflictKey,textCopy(unpack(latest)));
          if (conflict.savedLocally) {
            clearWindow(journal);
            if (recovery()?.token === latest.token) storage.removeItem(journal);
          }
          pending = null;
        } else pending ||= { draft:next.draft, history:next.history, token:next.token, revision };
        failed = true;
        onError(error);
        return false;
      }).finally(() => { inflight = null; });
    const ok = await next.promise;
    return ok && pending ? flush() : ok;
  }

  async function pin(sessionId, assets) {
    const fresh = assets.filter(a => !a.version_key);
    if (!fresh.length) return;
    const { keys } = await call("pin", { session_id:sessionId, ids:fresh.map(a => a.id) });
    for (const a of fresh) a.version_key = keys[a.id];
  }

  async function mutation(sessionId, run) {
    busy++;
    try {
      const result = await run();
      const items = result.assets || (result.asset ? [result.asset] : []);
      try { await pin(sessionId,items); }
      catch (error) { failed = true; onError(error); }
      if (result.asset) result.asset = items.find(a => a.id === result.asset.id) || result.asset;
      return result;
    } finally { busy--; }
  }

  return { open, opened, write, flush, pin, mutation, call, unsaved, recovered, get conflict() { return conflict; }, get busy() { return busy > 0; },
    get viewScope() { return viewScope; },
    get historySection() { return section || "recent"; },
    set historySection(value) {
      if (!sectionKey || !["recent","saved"].includes(value)) return;
      section = value;
      try { storage.setItem(sectionKey,value); } catch { /* keep the in-memory preference */ }
    },
    async restore(assets,frozen = false) {
      if (!assets.length && !frozen) return { session_id:uid(),assets:[] };
      const result = await call("restore",{ assets, frozen });
      if (frozen && result.epoch !== epoch) {
        this.release(result.session_id);
        throw Object.assign(new Error("Writer restarted. Reload before sending another prompt."),{code:"WRITER_RESTARTED"});
      }
      return result;
    },
    release: session_id => call("release",{ session_id }).catch(() => {}), // also evicted by session TTL
  };
}
