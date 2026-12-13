// File.type can be empty, especially for video dragged from Explorer.
// Type here is only for the immediate local preview; the server verifies it.
export function mediaKind(file) {
  if (/^video\//.test(file.type) || /\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(file.name)) return "video";
  if (/^audio\//.test(file.type) || /\.(wav|mp3|flac|m4a|ogg|aac|opus)$/i.test(file.name)) return "audio";
  return "image";
}

export function place(previous,added,replace) {
  return replace ? previous.map(item => item.id === replace
    ? {...added[0],id:replace} : item) : [...previous,...added];
}

// Comfy 1.49 captures the workflow *before* awaiting serializeValue. Delaying
// the widget would let an old PNG graph and a new execution prompt disagree.
// Scope these two waits to one active workflow, only while importing files.
export function mediaBarrier(app, revision, events = window) {
  let group;
  const active = () => app.extensionManager?.workflow?.activeWorkflow;
  const rootGraph = () => app.rootGraph ?? app.graph;
  function start() {
    const workflow = active(), root = rootGraph(), stamp = revision();
    const current = () => workflow === active() && root === rootGraph() && stamp === revision();
    let release, count = 0, failed = false;
    const ready = new Promise(resolve => { release = resolve; });
    const restore = [];
    function defer(host, name, relevant, before) {
      const original = host?.[name];
      if (typeof original !== "function") return;
      const own = Object.hasOwn(host,name);
      async function delayed(...args) {
        if (!count || !current() || !relevant(...args)) return original.apply(this,args);
        await ready;
        if (!current() || group)
          throw Error("The workflow changed while importing media. Try again on the current workflow.");
        if (failed) throw Error("H3 Prompt Writer: media import failed. Check the files and try again.");
        before?.();
        return original.apply(this,args);
      }
      // Never replace a later extension's hook, or depend on these optional
      // host APIs for correctness: the serialized pending flag is the fallback.
      if (!Reflect.set(host,name,delayed) || host[name] !== delayed) return;
      restore.push(() => {
        if (host[name] !== delayed) return;
        if (own) host[name] = original;
        else delete host[name];
      });
    }
    defer(app,"graphToPrompt", graph => !graph || graph === root || graph === app.graph);
    defer(workflow,"save", () => true, () => workflow.changeTracker?.prepareForSave?.());
    const warn = event => {
      if (current()) { event.preventDefault(); event.returnValue = true; }
    };
    events.addEventListener("beforeunload",warn);
    return {
      current,
      enter() {
        count++;
        let done = false;
        return {
          current,
          guarded: restore.length === 2,
          finish(ok) {
            if (done) return;
            done = true;
            if (!ok) failed = true;
            if (--count) return;
            events.removeEventListener("beforeunload",warn);
            for (const undo of restore) undo();
            if (group?.current === current) group = null;
            release();
          },
        };
      },
    };
  }
  return () => {
    if (!group?.current()) group = start();
    return group.enter();
  };
}
