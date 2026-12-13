// One ordered write stream. Only a short-lived text/revision recovery journal
// goes in browser storage, never thumbnails, raw media or provider settings.
const PROFILE = "h3ps.book.profile.v2";

export function createBookStorage({ storage, uid, request, onError, onSaved }) {
  let profile, journal, revision, pending, inflight, timer, last = "", busy = 0, failed;
  const call = (action, data = {}) => request({ action, profile, ...data });

  function recovery() {
    try { return JSON.parse(storage.getItem(journal)); } catch { return null; }
  }

  async function open() {
    profile = storage.getItem(PROFILE);
    if (!profile) {
      profile = uid();
      storage.setItem(PROFILE,profile);
    }
    const result = await call("read");
    revision = result.revision;
    journal = `${PROFILE}.pending.${result.scope || profile}`;
    const local = recovery();
    let book = result.book;
    if (local?.book && local.token !== result.token &&
        (local.revision === revision || (local.parent && local.parent === result.token))) {
      book = local.book;
    } else if (local && local.token === result.token) storage.removeItem(journal);
    if (book && (book.version !== 2 || !book.groups?.video?.tabs?.length ||
        !book.groups.image?.tabs?.length || !book.groups.music?.tabs?.length)) {
      throw new Error("Unrecognized Writer book. The original was kept; saving is paused.");
    }
    return book;
  }

  function write(book, immediate = false) {
    if (!journal) return;
    const json = JSON.stringify(book);
    if (last !== json) {
      last = json;
      pending = { book:JSON.parse(json), token:uid(), revision, parent:inflight?.token || null };
      try {
        storage.setItem(journal, JSON.stringify(pending));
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
    if (inflight) return inflight.promise;
    if (!pending) return !failed;
    const next = pending;
    pending = null;
    inflight = next;
    next.promise = call("write",{ revision, book:next.book, token:next.token })
      .then(result => {
        revision = result.revision;
        if (recovery()?.token === next.token) storage.removeItem(journal);
        failed = false;
        onSaved();
        return true;
      }).catch(error => {
        pending ||= { book:next.book, token:next.token, revision };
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

  return { open, write, flush, pin, mutation, call, get busy() { return busy > 0; },
    restore: (assets,frozen = false) => assets.length || frozen ? call("restore",{ assets, frozen })
      : Promise.resolve({ session_id:uid(), assets:[] }),
    release: session_id => call("release",{ session_id }).catch(() => {}), // also evicted by session TTL
  };
}
