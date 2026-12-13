import { clone, fromSnapshot, matchingEntries, snapshot } from "./writer_book.js";
import { audioWave, frameLabel, glyph, previewAsset, workContents } from "./book_ui.js";
import { promptHighlightMarkup } from "./prompt_highlights.js";

// Explicit European notation, using the browser's local time zone even on en-US hosts.
const calendar = new Intl.DateTimeFormat("de-DE",{day:"2-digit",month:"2-digit",year:"numeric"});
const timeOfDay = new Intl.DateTimeFormat("de-DE",{hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const stamp = time => calendar.format(time)+" · "+timeOfDay.format(time);
const modeName = frameLabel;
const details = entry => [modeName(entry),entry.type === "brief" ? "Brief"
  : entry.type === "refine" ? "Refine" : entry.type === "generate" ? "Generate" : "Work",
  entry.media.length ? entry.media.length+(entry.media.length === 1 ? " file" : " files") : null].filter(Boolean).join(" · ");
const size = n => !n ? "0 B" : n < 1048576 ? Math.ceil(n/1024)+" KB"
  : n < 1073741824 ? (n/1048576).toFixed(1)+" MB" : (n/1073741824).toFixed(2)+" GB";

export function createBookHistory(ctx) {
  const { host, storage, current, ready, capture, thumbnails, changed } = ctx;
  const { studio, toast, uid, icon, escape:esc, brief, copy } = host;
  const root = studio.root, q = sel => root.querySelector(sel);
  const panel = q(".h3ps-output-panel"), output = q("[data-output]");
  const view = document.createElement("section");
  view.className = "h3ps-history";
  view.setAttribute("aria-label","Prompt history");
  view.hidden = true;
  panel.append(view);
  const stack = q(".h3ps-workspace");
  new ResizeObserver(() => {
    panel.style.setProperty("--h3ps-available", stack.clientHeight + "px");
  }).observe(stack);
  const local = sel => view.querySelector(sel);
  const clock = glyph("clock"), bookmark = glyph("bookmark"), search = glyph("search");
  const button = (action,label,more = "") => `<button type="button" data-history="${action}" ${more}>${label}</button>`;
  const copyLabel = text => icon("copy",15) + `<span class="h3ps-copy-text"><span>${text}</span><span data-copy-feedback role="status"></span></span>`;
  function thumb(asset) {
    if (asset.type === "audio") {
      return `<span class="h3ps-book-preview is-audio" role="img" aria-label="Audio">${audioWave()}</span>`;
    }
    const kind = asset.type === "video" ? "video" : "image";
    const fallback = `<span class="h3ps-book-placeholder" role="img" aria-label="${kind === "video" ? "Video" : "Image"} preview unavailable">${icon(kind,22)}</span>`;
    const key = asset.version_key && esc(asset.version_key);
    return `<span class="h3ps-book-preview">${fallback}${key ?
      `<img alt="" aria-hidden="true" loading="lazy" data-book-thumb="${key}">
       <img alt="" loading="lazy" data-book-thumb="${key}">` : ""}</span>`;
  }
  // Keep the correct media glyph when the preview is missing or undecodable.
  view.addEventListener("load",e => {
    if (e.target.matches("img[data-book-thumb]:not([aria-hidden])")) {
      e.target.parentNode.classList.add("has-preview");
    }
  },true);
  view.addEventListener("error",e => {
    if (e.target.matches("img[data-book-thumb]")) e.target.hidden = true;
  },true);
  const title = () => ctx.book.space === "image" ? "H3 Image" : "H3 Video";
  const list = () => matchingEntries(ctx.book,section,query);
  let section = "recent", selected, form, confirm, opener, y, listY = 0, query = "", stampKey;
  // Keep the original label, toolbar, Undo and editor exactly where the host
  // put them. On narrow screens follow its separate mobile label instead.
  const toolbar = q(".h3ps-output-toolbar"), mobile = q(".h3ps-output-mobile-toolbar");
  const heading = document.createElement("span"), tabs = q(".h3ps-tabline");
  heading.className = "h3ps-history-heading";
  const toggle = document.createElement("button"), save = document.createElement("button");
  toggle.className = "h3ps-history-toggle";
  toggle.type = save.type = "button";
  toggle.dataset.historyToggle = "";
  save.className = "h3ps-history-save h3ps-secondary-button";
  save.dataset.historySave = "";
  save.title = "Save work";
  save.setAttribute("aria-label",save.title);
  save.innerHTML = glyph("save",17);
  q("[data-copy]").before(save);
  const compact = window.matchMedia("(max-width:920px)");
  const narrow = () => compact.matches;
  function mount(shown) {
    const target = shown && narrow() ? mobile : toolbar;
    if (target === mobile) mobile.removeAttribute("aria-hidden");
    else mobile.setAttribute("aria-hidden","true");
    if (toggle.parentElement === target) return;
    target.firstElementChild.after(heading,tabs);
    target.append(toggle);
  }
  compact.addEventListener("change",()=>mount(ctx.visible()));
  mount(false);
  const header = () => {
    toggle.setAttribute("aria-expanded",String(!view.hidden));
    toggle.title = view.hidden ? "History" : "Back to editor";
    toggle.setAttribute("aria-label",toggle.title);
    toggle.innerHTML = (view.hidden ? clock : glyph("back"))+"<span>"+toggle.title+"</span>";
    heading.textContent = form ? "Save" : "History";
    panel.classList.toggle("is-browsing",!view.hidden);
    root.classList.toggle("is-history-open",!view.hidden);
  };
  toggle.onclick = () => view.hidden ? open(storage.historySection,toggle) : close();
  save.onclick = showForm;
  header();
  const searches = new Map();
  function open(which,from,showList = true) {
    if (!ctx.visible()) return;
    if (view.hidden) y = output.scrollTop;
    opener = from;
    section = which === "saved" ? "saved" : "recent";
    searches.clear();
    query = "";
    listY = 0;
    selected = form = confirm = null;
    view.hidden = false;
    header();
    if (showList) render();
    if (narrow()) panel.scrollIntoView({block:"start"});
  }
  function close(focus = true) {
    if (view.hidden) return;
    cancelRow();
    view.hidden = true;
    view.replaceChildren();
    selected = form = confirm = null;
    header();
    output.scrollTop = y;
    if (focus) (opener?.offsetWidth ? opener : toggle).focus();
    thumbnails();
  }
  function menu() {
    return button("menu",glyph("more",18),
      'aria-label="Draft files and history actions" title="Draft files and history actions" aria-expanded="false"')+
      `<div class="h3ps-work-menu" hidden>
        <small>Text drafts · JSON</small>
        ${button("export",icon("download",16)+" Save text draft") + button("import",glyph("page")+" Load text draft")}
        ${section === "recent" && ctx.book.recent.some(e=>e.space === ctx.book.space) ? "<hr>"+button("clear",glyph("trash")+" Clear Recent") : ""}
      </div>`;
  }
  function dismissMenu(focus = false) {
    const el = local(".h3ps-work-menu:not([hidden])");
    if (!el) return false;
    el.hidden = true;
    const b = local('[data-history="menu"]');
    b.setAttribute("aria-expanded","false");
    if (focus) b.focus();
    return true;
  }
  // Keep keyboard focus on Cancel. Delete is a separate button revealed
  // under the original pointer position; only a second click activates it.
  let pendingRow = null;
  function cancelRow(focus = false) {
    if (!pendingRow) return false;
    const {trigger, label} = pendingRow;
    pendingRow = null;
    trigger.nextElementSibling.hidden = true;
    trigger.setAttribute("aria-expanded","false");
    trigger.setAttribute("aria-label",label);
    trigger.title = "Delete";
    trigger.innerHTML = glyph("trash",16);
    if (focus) trigger.focus({preventScroll:true});
    return true;
  }
  function armRow(trigger) {
    if (pendingRow?.trigger === trigger) return cancelRow(true);
    cancelRow();
    const row = trigger.closest(".h3ps-history-item").querySelector("[data-history-entry]");
    const item = list().find(e => e.id === row.dataset.historyEntry);
    if (!item) return;
    pendingRow = {trigger, item, section, label:trigger.getAttribute("aria-label")};
    trigger.title = "Cancel";
    trigger.setAttribute("aria-label","Cancel deletion");
    trigger.setAttribute("aria-expanded","true");
    trigger.innerHTML = '<span aria-hidden="true">×</span>';
    trigger.nextElementSibling.hidden = false;
    trigger.focus({preventScroll:true});
  }
  function eraseRow(button) {
    if (!pendingRow || button !== pendingRow.trigger.nextElementSibling ||
        pendingRow.section !== section || !ready()) return;
    const {item} = pendingRow;
    const index = list().findIndex(e => e.id === item.id);
    const target = ctx.book[section].indexOf(item);
    if (target < 0 || index < 0 || item.space !== ctx.book.space) return cancelRow(true);
    // Drop exactly this record. Shared media still belongs to the book;
    // only the existing storage collector may release unreferenced copies.
    ctx.book[section].splice(target,1);
    const region = local(".h3ps-history-list"), top = region.scrollTop;
    rows();
    region.scrollTop = top;
    const remaining = region.querySelectorAll("[data-history-entry]");
    (remaining[Math.min(index,remaining.length-1)] || region).focus({preventScroll:true});
    changed(true);
  }
  view.addEventListener("focusout",e => {
    const group = pendingRow?.trigger.parentElement;
    if (group?.contains(e.target) && !group.contains(e.relatedTarget)) cancelRow();
  });
  function row(e) {
    const image = previewAsset(e.media);
    const description = e.brief || e.prompt || e.media.map(a => a.filename).join(", ");
    const meta = details(e);
    const time = new Date(e.time);
    return `<div class="h3ps-history-item">
    <button type="button" class="h3ps-history-row" data-history-entry="${esc(e.id)}">
      ${image ? thumb(image) : ""}
      <span><span class="h3ps-history-row-top"><strong>${esc(e.name)}</strong>
        <time datetime="${time.toISOString()}" title="${stamp(time)}">${timeOfDay.format(time)}</time></span>
        ${description ? `<span class="h3ps-history-blurb">${esc(description.slice(0,320))}</span>` : ""}
        <small>${e.type === "brief" ? glyph("bookmark",13) : ""}${esc(meta)}</small>
      </span>
    </button>
    <div class="h3ps-inline-delete" role="group" aria-label="Delete ${esc(e.name)}">
      ${button("arm",glyph("trash",16),'aria-expanded="false" title="Delete" aria-label="Delete '+esc(e.name)+'"')}
      ${button("erase","Delete",'hidden aria-label="Confirm deletion of '+esc(e.name)+'"')}
    </div></div>`;
  }
  function rows() {
    cancelRow();
    // A settings or storage sync must not replace the list under keyboard focus.
    stampKey = ctx.book[section][0]?.id || "-";
    const entries = list();
    const target = local(".h3ps-history-list");
    const now = new Date(), today = now.toDateString();
    now.setDate(now.getDate() - 1);
    let lastDate;
    const groups = entries.map(e => {
      const dt = new Date(e.time), d = dt.toDateString();
      const label = d === today ? "Today" : d === now.toDateString() ? "Yesterday" :
        calendar.format(dt);
      const out = (d !== lastDate ? `<h4>${label}</h4>` : "") + row(e);
      lastDate = d;
      return out;
    });
    target.innerHTML = entries.length ? groups.join("") :
      `<div class="h3ps-history-empty"><div>${query.trim() ? search : section === "recent" ? clock : bookmark}</div>
        <strong>${query.trim() ? "No matches" : section === "recent" ? "No recent prompts" : "Nothing saved yet"}</strong>
        <span>${query.trim() ? "Try another name, brief or file." : section === "recent" ?
          "Generated and refined "+title()+" prompts appear here automatically." :
          "Use the bookmark beside Copy prompt in the editor to save work or just the brief."}</span></div>`;
    thumbnails();
  }
  function render() {
    if (view.hidden) return;
    cancelRow();
    header();
    if (form) return drawForm();
    if (selected) {
      const e = selected;
      const meta = [details(e), e.space === "video" && e.duration ? e.duration+"s · "+e.ratio : null, e.model,stamp(e.time)].filter(Boolean);
      view.innerHTML = `<div class="h3ps-history-bar">
        ${button("back",glyph("back")+" "+(section === "saved" ? "Saved" : "Recent"))}<i></i>
        ${button("remove",glyph("trash"),'aria-label="Delete entry" title="Delete entry"')}</div>
        <div data-history-extra></div>
        <article class="h3ps-history-detail">
          <h3>${esc(e.name)}</h3><small>${esc(meta.join(" · "))}</small>
          ${e.media.length ? `<div class="h3ps-history-media">${e.media.map(a =>
            `<figure title="${esc(a.filename)}">${thumb(a)}
            <figcaption>${esc(a.reference || a.filename)}</figcaption></figure>`).join("")}</div>` : ""}
          ${e.brief ? `<h4>Creative brief</h4><p>${esc(e.brief)}</p>` : ""}
          ${e.instruction ? `<h4>Refinement</h4><p>${esc(e.instruction)}</p>` : ""}
          ${e.prompt ? `<h4>Generated prompt</h4><p class="h3ps-history-prompt">${promptHighlightMarkup(e.prompt)}</p>` : ""}
        </article>
        <div class="h3ps-history-footer">
          ${e.brief ? button("use",glyph("edit")+" Use brief") : ""}<i></i>
          ${e.prompt ? button("copy",copyLabel("Copy prompt")) :
            e.brief ? button("copyBrief",copyLabel("Copy brief")) : ""}
          ${button("open",glyph("open")+" Open in new tab")}
        </div>`;
      thumbnails();
    } else {
      view.innerHTML = `<div class="h3ps-history-bar">
        <div class="h3ps-history-sections">${["recent","saved"].map(s=>button(s,
          s === "recent" ? clock+" Recent" : bookmark+" Saved",`aria-pressed="${s === section}"`)).join("")}</div><i></i>
        <div class="h3ps-history-tools">${menu()}</div></div>
        <div data-history-extra></div>
        <label class="h3ps-history-query">${search}<input type="search" data-history-search
          aria-label="Search ${section}" placeholder="Search ${section === "saved" ? "saved work and briefs" : "recent prompts"}"></label>
        <div class="h3ps-history-list" tabindex="0" role="region" aria-label="${section === "saved" ? "Saved work" : "Recent prompts"}"></div>`;
      const input = local("[data-history-search]");
      input.value = query;
      input.oninput = () => { query = input.value; listY = 0; rows(); };
      rows();
      local(".h3ps-history-list").scrollTop = listY;
    }
  }

  function showForm() {
    if (!view.hidden || save.disabled) return;
    const entry = ready(true) && snapshot(capture(),{uid});
    if (!entry) return;
    open("saved",save,false);
    form = { entry, checked:false };
    render();
  }

  function drawForm() {
    const { entry, checked } = form;
    const hasBrief = !!entry.brief.trim();
    view.innerHTML = `<div class="h3ps-save-wrap">
      <form class="h3ps-history-name">
        <h3>${bookmark} Save a copy</h3>
        <label>Name<input maxlength="80" aria-label="Name" required autocomplete="off"></label>
        <div>
          <label class="h3ps-save-brief">
            <input type="checkbox" name="brief-only"
              ${hasBrief ? "" : "disabled"} ${checked ? "checked" : ""}>
            Brief only</label>
          <small class="h3ps-save-contents" aria-live="polite"></small>
        </div>
        <div class="h3ps-save-foot"><small>Find it in History → Saved.</small>
          ${button("dismiss","Cancel")}<button type="submit">Save</button></div>
      </form></div>`;
    const element = local("form"), input = element.querySelector("[aria-label=Name]");
    const check = element.querySelector("[type=checkbox]");
    const contents = element.querySelector(".h3ps-save-contents");
    let suggestion;
    const refresh = () => {
      const proposed = check.checked ? entry.brief.trim().split("\n")[0].slice(0,55) : entry.name;
      if (!input.value.trim() || input.value === suggestion) input.value = proposed;
      suggestion = proposed;
      contents.textContent = check.checked ? "Brief text only. No media or prompt." :
        "Full work · " + workContents(entry);
    };
    check.onchange = refresh;
    refresh();
    input.focus({preventScroll:true}); input.select();
    element.onsubmit = async ev => {
      ev.preventDefault();
      if (!form || form.entry !== entry) return;
      if (!input.value.trim()) { input.focus(); return; }
      const updated = ready(true) && snapshot(capture(),{uid});
      if (!updated) return;
      if (updated.brief !== entry.brief || updated.prompt !== entry.prompt || updated.mode !== entry.mode ||
        updated.imageTask !== entry.imageTask || updated.duration !== entry.duration || updated.ratio !== entry.ratio ||
        JSON.stringify(updated.media) !== JSON.stringify(entry.media)) {
        const name = input.value;
        form = { entry:updated, checked:check.checked && !!updated.brief.trim() };
        drawForm();
        local("[aria-label=Name]").value = name;
        toast("Work changed","Check the updated selection, then save.");
        return;
      }
      if (check.checked && !hasBrief) return;
      const item = check.checked ? { id:entry.id, space:entry.space, mode:entry.mode,
        imageTask:entry.imageTask, type:"brief", brief:entry.brief, media:[], prompt:"" } : entry;
      item.time = Date.now();
      item.name = input.value.trim();
      ctx.book.saved.unshift(item);
      close();
      if (await changed(true)) toast("Saved", "Available in History → Saved.");
    };
  }
  function question(action) {
    form = null;
    confirm = action;
    const message = action === "clear" ? `Clear recent ${title()} prompts? Saved and open tabs stay.` :
      `Delete “${esc(selected.name)}” from ${section === "saved" ? "Saved" : "Recent"}?`;
    local("[data-history-extra]").innerHTML = `<div class="h3ps-history-confirm" role="alert">
      <span>${message} This can’t be undone.</span>${button("dismiss","Cancel")+button("yes","Delete")}</div>`;
    local('[data-history="dismiss"]').focus();
  }
  const actions = {
    arm:armRow, erase:eraseRow,
    menu(b) {
      if (dismissMenu()) return;
      const el = local(".h3ps-work-menu");
      el.hidden = false; b.setAttribute("aria-expanded","true");
      el.querySelector("button").focus();
    },
    export:() => q("[data-draft-save]").click(),
    import:() => q("[data-draft-load]").click(),
    clear:() => question("clear"), remove:() => question("remove"),
    dismiss() {
      if (form) return close();
      const action = selected ? "remove" : "menu";
      confirm = null;
      render();
      local('[data-history="'+action+'"]')?.focus({preventScroll:true});
    },
    yes() {
      if (!ready()) return;
      if (confirm === "remove") ctx.book[section] = ctx.book[section].filter(item => item.id !== selected.id);
      if (confirm === "clear") ctx.book.recent = ctx.book.recent.filter(item => item.space !== ctx.book.space);
      selected = confirm = null;
      render(); changed(true);
    },
    back() {
      const id = selected?.id;
      selected = form = confirm = null;
      render();
      Array.from(view.querySelectorAll("[data-history-entry]")).find(el=>el.dataset.historyEntry === id)?.focus({preventScroll:true});
    },
    copy:b => copy(selected.prompt,"prompt",b),
    copyBrief:b => copy(selected.brief,"brief",b),
    open:() => ctx.openWork(fromSnapshot(ctx.book,selected,uid)),
    use() {
      if (!ready()) return;
      const before = clone(capture()), field = brief();
      field.value = selected.brief;
      field.dispatchEvent(new Event("input",{bubbles:true}));
      close(false); field.focus();
      ctx.remember(before,"Brief applied","Media and generated text are unchanged.");
    },
  };
  root.addEventListener("pointerdown",e => {
    if (pendingRow && !pendingRow.trigger.parentElement.contains(e.target)) cancelRow();
    if (!view.hidden && !e.target.closest(".h3ps-history-tools")) dismissMenu();
  });
  view.onclick = e => {
    const b = e.target.closest("button"); if (!b) return;
    const action = b.dataset.history;
    if (action !== "menu") dismissMenu();
    if (b.dataset.historyEntry) {
      listY = local(".h3ps-history-list").scrollTop;
      selected = list().find(item=>item.id === b.dataset.historyEntry);
      form = confirm = null;
      render();
      if (narrow()) panel.scrollIntoView({block:"start"});
      local('[data-history="back"]')?.focus({preventScroll:true}); return;
    }
    if (["recent","saved"].includes(action)) {
      // Only a deliberate change in this control updates the next entry
      // point. Save a copy and programmatic links must not steal it.
      if (e.isTrusted) storage.historySection = action;
      if (action === section) return;
      searches.set(section,{query, y:local(".h3ps-history-list").scrollTop});
      section = action;
      query = searches.get(section)?.query || "";
      listY = searches.get(section)?.y || 0;
      form = confirm = null;
      render();
      if (!e.detail && e.isTrusted) local(`[data-history="${action}"]`)?.focus({preventScroll:true});
      return;
    }
    actions[action]?.(b);
  };

  const meter = document.createElement("div");
  meter.className = "h3ps-book-meter";
  meter.innerHTML = `${glyph("disk",20)}<span>Local Writer data <b></b>
    <small>Only unused copies are removed. Your original files, tabs, history, Undo and queued work stay.</small>
    </span>${button("cleanup","Clean unused")}`;
  const nodeMeter = document.createElement("div");
  const nodePath = "input/h3_writer_media";
  nodeMeter.className = "h3ps-node-meter";
  nodeMeter.hidden = true;
  nodeMeter.innerHTML = `${glyph("disk",20)}<span>Node media <b></b>
    <small>Shared files count once. Edit them in the node, not in this folder.</small>
    </span><button type="button" data-node-folder>Copy path</button>`;
  const folder = nodeMeter.querySelector("button");
  folder.title = nodePath;
  folder.onclick = async event => {
    if (!event.isTrusted) return;
    try { await navigator.clipboard.writeText(nodePath); toast("Path copied",nodePath); }
    catch { nodeMeter.querySelector("small").textContent = nodePath; }
  };
  meter.append(nodeMeter);
  q(".h3ps-additional-settings").append(meter);
  async function measure(clean = false) {
    try {
      if (clean && (!ready() || !await changed(true))) return;
      const result = await storage.call("storage",{clean});
      meter.querySelector("b").textContent = size(result.bytes);
      const summary = q("[data-settings-bytes]");
      if (summary) summary.textContent = result.node_bytes === null ? "" : size(result.bytes + (result.node_bytes || 0));
      nodeMeter.hidden = result.node_bytes === undefined;
      nodeMeter.querySelector("b").textContent = result.node_bytes == null ? "Unavailable" : size(result.node_bytes);
      if (clean) toast("Storage cleaned",size(result.freed)+" freed. Your work is unchanged.");
    } catch (error) { toast("Local storage",error.message); }
  }
  meter.querySelector("button").onclick = () => {
    const b = meter.querySelector("button");
    if (b.dataset.armed) { delete b.dataset.armed; b.textContent = "Clean unused"; measure(true); return; }
    b.dataset.armed = "1"; b.textContent = "Confirm cleanup";
    setTimeout(() => { delete b.dataset.armed; b.textContent = "Clean unused"; },5000);
  };
  function canReveal(entry) {
    return ctx.visible() && ctx.book.space === entry.space && !form && !confirm
      && !root.classList.contains("is-settings-open") && ctx.book.recent.some(item => item.id === entry.id);
  }
  return {
    close, measure, open, canReveal,
    reveal(entry) {
      if (!canReveal(entry)) return;
      open("recent",toggle,false);
      selected = ctx.book.recent.find(item => item.id === entry.id);
      render();
      local('[data-history="back"]')?.focus({preventScroll:true});
    },
    escape() {
      if (view.hidden || root.classList.contains("is-settings-open")) return false;
      if (cancelRow(true) || dismissMenu(true)) return true;
      if (form || confirm) actions.dismiss();
      else if (selected) actions.back();
      else close();
      return true;
    },
    sync() {
      const shown = ctx.visible();
      mount(shown);
      if (!shown) close(false);
      if (view.hidden) return;
      const token = ctx.book[section][0]?.id || "-";
      if (stampKey !== token && !selected && !form && !confirm && !pendingRow) rows();
    },
  };
}
