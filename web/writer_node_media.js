import { mediaKind, place } from "./writer_node_imports.js";
import { editMedia, uploadMedia, writerNodeRequest, writerMediaJob } from "./api/h3studio.js";
import { createSessionId, insertReferenceAtCaret, moveOntoTarget } from "./compat.js";
import { availableMedia, MEDIA_CAPS, MEDIA_TOTAL } from "./writer_node_state.js";

const names = {image:"pictures",video:"videos",audio:"audio tracks"};
const cardId = target => target.closest("[data-asset-id]")?.dataset.assetId;
const discard = session_id => writerNodeRequest("discard",{session_id}).catch(() => {});

export function checkCapacity(items) {
  if (items.length > MEDIA_TOTAL) throw Error("Reference accepts up to 12 files. Remove a file first.");
  for (const [kind,limit] of Object.entries(MEDIA_CAPS)) {
    if (items.filter(item => item.type === kind).length > limit)
      throw Error(`Use up to ${limit} ${names[kind]} in Reference.`);
  }
}

// A node owns immutable snapshots, not the global Studio session. Only an edit
// materializes a working copy. Rearranging, typing and zooming need no server.
export function bindGallery({root, grid, icon, assetGrid, getState, commit, save, refresh, notify, prompt, brief}) {
  let editor, portal, session, stamp, target = brief, cleared = false, client;
  const items = () => getState().items;
  const get = id => items().find(i => i.id === id);
  const card = id => grid.querySelector('[data-asset-id="'+id+'"]');
  for (const field of [prompt,brief]) field.addEventListener("focus",() => { if (!field.readOnly) target = field; });

  let buffer = null;
  function resetImports() {
    for (const job of buffer ?? []) {
      clearTimeout(job.timer);
      for (const file of job.previews) if (file.preview_url) URL.revokeObjectURL(file.preview_url);
    }
    buffer = null;
  }
  const projected = () => (buffer ?? []).reduce((list,job) => place(list,job.previews,job.replace),items());
  async function importFiles(batch) {
    let next = items(), changed = false;
    const failures = [], cleanup = [];
    try {
      // A FileList travels together. Another drop while awaiting the first
      // joins the same ordered transaction, not a race against stale items.
      for (const job of batch) {
        if (buffer !== batch) break;
        const session_id = createSessionId();
        cleanup.push(session_id);
        try {
          await writerMediaJob(() => uploadMedia(session_id,"Reference",job.files));
          if (buffer !== batch) break;
          const {items:added} = await writerNodeRequest("export",{session_id});
          if (added.length !== job.files.length) throw Error("Incomplete upload. Select the files again.");
          const result = place(next,added,job.replace);
          checkCapacity(result);
          next = result;
          changed = true;
        } catch (error) {
          const reason = error.code === "MEDIA_DECODE_FAILED"
            ? "Couldn’t read the file. Check its format or try another copy." : error.message;
          const label = job.files.length === 1 ? job.files[0].name : job.files.length+" files not imported";
          failures.push(label+": "+reason);
        }
      }
      return {items:changed ? next : null, error:failures.join(" · ")};
    } finally {
      // Do not delay a second upload or the first paint for temporary files.
      for (const id of cleanup) void discard(id);
      if (buffer === batch) resetImports();
    }
  }
  function upload(files, replace) {
    if (!files.length || cleared) return;
    // A drop on an in-flight placeholder is an addition, never a replacement
    // of an unknown slot. Only a real existing card can be a drop target.
    if (!get(replace)) replace = null;
    if (replace && files.length !== 1) return notify("Choose one file to replace this reference.");
    const previews = files.map(file => ({
      id:createSessionId(), type:mediaKind(file), filename:file.name, importing:true,
    }));
    try { checkCapacity(place(projected(),previews,replace)); }
    catch (error) { return notify(error.message); }
    function enqueue() {
      for (const [i,preview] of previews.entries()) {
        if (preview.type !== "audio") preview.preview_url = URL.createObjectURL(files[i]);
      }
      const job = {files,replace,previews};
      buffer.push(job);
      job.timer = setTimeout(() => {
        if (!buffer?.includes(job)) return;
        for (const preview of previews) {
          preview.slow = true;
          card(job.replace || preview.id)?.classList.add("is-slow");
        }
      },650);
    }
    if (buffer) { enqueue(); return refresh(); }
    return save(() => {
      buffer = [];
      enqueue();
      return importFiles(buffer);
    });
  }
  function browse(replace) {
    const input = document.createElement("input");
    const allowed = availableMedia(projected().filter(i => i.id !== replace));
    if (!allowed.length) return;
    input.type = "file"; input.multiple = !replace;
    input.accept = allowed.map(type => type+"/*").join(",");
    input.onchange = () => upload([...input.files],replace);
    input.click();
  }

  function dispose() {
    editor?.destroy(); editor = null;
    portal?.remove(); portal = null;
    if (session) discard(session.session_id);
    session = null;
  }
  async function edit(id) {
    if (session || getState().pending) return;
    if (get(id)?.type === "audio") return browse(id);
    const original = JSON.stringify(items()), trigger = card(id);
    try {
      const [{createMediaEditor}, restored] = await Promise.all([
        import("./media_editor.js"),writerNodeRequest("restore",{items:items()})]);
      if (cleared || !root.isConnected || original !== JSON.stringify(items()) || session) return discard(restored.session_id);
      session = restored;
      const session_id = session.session_id;
      portal = document.createElement("div");
      portal.className = "h3ps-root is-open h3wn-editor";
      portal.dataset.theme = root.dataset.theme; portal.dataset.interfaceSize = root.dataset.interfaceSize;
      document.body.appendChild(portal);
      const add = (blob,filename) => save(async () => {
        await writerMediaJob(() => uploadMedia(session_id,"Reference",[new File([blob],filename,{type:blob.type})]));
        return writerNodeRequest("export",{session_id});
      });
      editor = createMediaEditor({
        root:portal,icon,onAddFrame:add,onAddAudio:add,
        request(asset,opts) {
          if (opts.action !== "save") return editMedia(session_id,asset,opts);
          let response;
          return save(async () => {
            response = await writerMediaJob(() => editMedia(session_id,asset,opts));
            return writerNodeRequest("export",{session_id});
          },true).then(() => response);
        },
        onSaved() { notify("Applied. Original preserved."); },
        onOpenChange(open) {
          if (!open) queueMicrotask(() => { dispose(); card(id)?.focus({preventScroll:true}); });
        },
        notify(message) {
          if (!portal) return;
          let status = portal.querySelector("[role=status]");
          if (!status) {
            status = document.createElement("div");
            status.setAttribute("role","status"); portal.appendChild(status);
          }
          status.textContent = message;
        },
      });
      await editor.open(restored.assets.find(a => a.id === id),trigger);
    } catch (error) { dispose(); notify(error.message); }
  }
  function move(id,to) {
    if (!get(id) || id === to || !get(to)) return;
    commit(moveOntoTarget(items(),id,to));
    card(id)?.focus({preventScroll:true});
  }
  function draw() {
    const assets = projected(), locked = !!getState().pending && !buffer;
    const key = JSON.stringify([locked,assets]);
    if (stamp === key) return assets;
    stamp = key;
    const visible = assets.map(item => item.importing
      ? {...item,preview_url:item.type === "video" ? null : item.preview_url}
      : {...item,preview_url:"/api/h3studio/writer-node/preview/"+item.snapshot});
    const allowed = availableMedia(assets);
    grid.innerHTML = assetGrid(visible,visible,true,!!allowed.length,"Add media");
    const add = grid.querySelector("[data-add-media]");
    if (add) {
      // Use the ordinary Writer card even in an empty tray, not its full-width dropzone.
      add.className = "h3ps-add-asset";
      add.innerHTML = icon("plus",20)+"<span>Add media</span><small>Drop files here</small>";
      add.title = "Add "+allowed.map(type => names[type]).join(", ");
      add.setAttribute("aria-label","Add media");
      add.disabled = locked;
    }
    for (const item of assets) {
      const el = card(item.id);
      if (item.importing) {
        el.classList.add("is-importing");
        el.classList.toggle("is-slow",!!item.slow);
        el.draggable = false;
        el.setAttribute("aria-busy","true");
        el.title = "Importing "+item.filename;
        el.setAttribute("aria-label",el.title);
        el.querySelector(".h3ps-asset-copy strong").textContent = item.filename;
        el.querySelectorAll("button").forEach(button => button.remove());
        const img = el.querySelector("img");
        if (img) img.onerror = () => img.remove(); // e.g. TIFF: wait for the prepared JPEG
        if (item.type === "video") {
          const thumb = document.createElement("video");
          thumb.muted = true; thumb.preload = "metadata"; thumb.playsInline = true;
          thumb.className = "h3ps-real-thumb";
          thumb.src = item.preview_url;
          el.querySelector(".h3ps-thumb-art")?.replaceWith(thumb);
        }
        continue;
      }
      el.draggable = !buffer;
      if (buffer) {
        el.querySelectorAll("[data-replace-asset],[data-remove-asset]").forEach(button => button.disabled = true);
      }
      const label = item.reference || "Trim required";
      const operation = item.type === "audio" ? "Replace" : "Edit";
      el.setAttribute("aria-label",operation+" "+label+" · "+item.filename);
      el.title = operation+" "+item.filename+" · "+label;
      if (item.reference) {
        const port = label.slice(1,-1).toLowerCase().replace(" ","_");
        el.dataset.port = port;
        el.title += " → "+port;
        el.querySelector("[data-media-tag]").title = "Insert "+label+" · Output: "+port;
      }
      const img = el.querySelector("img");
      if (img) img.onerror = () => {
        if (el.isConnected) { el.classList.add("is-missing"); notify("Restore or replace "+item.filename+"."); }
      };
      if (assets.length > 1) {
        el.title += " · Drag to reorder, or use Shift + Left / Right";
        el.setAttribute("aria-keyshortcuts","Shift+ArrowLeft Shift+ArrowRight");
      }
    }
    return assets;
  }
  grid.addEventListener("pointerdown",e => { if (e.target.closest("[data-media-tag]")) e.preventDefault(); });
  grid.onclick = e => {
    const id = cardId(e.target), item = get(id), button = e.target.closest("button");
    if (button?.hasAttribute("data-add-media") && !button.disabled) return browse();
    if (getState().pending) return;
    if (!item) return;
    if (button?.hasAttribute("data-remove-asset")) return commit(items().filter(it => it.id !== id));
    if (button?.hasAttribute("data-replace-asset")) return browse(id);
    if (button?.hasAttribute("data-media-tag")) {
      if (target.readOnly) target = brief;
      insertReferenceAtCaret(target,item.reference,target.selectionStart);
      return;
    }
    edit(id);
  };
  grid.onkeydown = e => {
    if (!e.target.matches("[data-asset-id]") || getState().pending) return;
    if (e.shiftKey && ["ArrowLeft","ArrowRight"].includes(e.key)) {
      e.preventDefault();
      const id = cardId(e.target), list = items(), index = list.findIndex(it => it.id === id);
      move(id,list[index+(e.key === "ArrowRight" ? 1 : -1)]?.id);
    } else if (["Enter"," "].includes(e.key)) { e.preventDefault(); e.target.click(); }
  };
  grid.ondragstart = e => {
    client = cardId(e.target);
    if (!client || getState().pending) return e.preventDefault();
    card(client)?.classList.add("is-dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("application/x-h3ps-asset",client);
  };
  function reset() {
    root.classList.remove("is-file-drop");
    for (const el of grid.querySelectorAll(".is-drop-before,.is-drop-after,.is-file-replace-target"))
      el.classList.remove("is-drop-before","is-drop-after","is-file-replace-target");
  }
  root.ondragover = e => {
    if (!client && !e.dataTransfer.types.includes("Files")) return;
    e.preventDefault(); e.stopPropagation(); reset();
    const el = e.target.closest("[data-asset-id]");
    if (client) {
      const ids = items().map(item => item.id);
      if (el && cardId(el) !== client) el.classList.add(ids.indexOf(cardId(el)) < ids.indexOf(client) ? "is-drop-before" : "is-drop-after");
    }
    else if (el && !el.classList.contains("is-importing") && e.dataTransfer.items.length === 1) el.classList.add("is-file-replace-target");
    else root.classList.add("is-file-drop");
    e.dataTransfer.dropEffect = client ? "move" : "copy";
  };
  root.ondragleave = e => { if (!root.contains(e.relatedTarget)) reset(); };
  function endDrag() {
    grid.querySelector(".is-dragging")?.classList.remove("is-dragging");
    client = null; reset();
  }
  root.ondragend = endDrag;
  root.ondrop = e => {
    e.preventDefault(); e.stopPropagation(); reset();
    const id = cardId(e.target), files = [...e.dataTransfer.files];
    if (client) { const from = client; endDrag(); if (!getState().pending) move(from,id); }
    else upload(files,files.length === 1 && !e.target.closest(".is-importing") ? id : null);
  };
  root.onpaste = e => {
    if (e.target.matches("input,textarea,[contenteditable=true]")) return;
    const files = [...e.clipboardData.files].filter(file => file.type.startsWith("image/"));
    if (files.length) { e.preventDefault(); e.stopPropagation(); upload(files); }
  };
  return {draw, resetImports, destroy(){ cleared = true; dispose(); }};
}
