import { clone, fromSnapshot, matchingEntries, snapshot } from "./writer_book.js";
import { promptHighlightMarkup } from "./prompt_highlights.js";

const stamp = new Intl.DateTimeFormat(undefined,{ day:"numeric",month:"short",hour:"2-digit",minute:"2-digit" });
const modeName = entry => entry.space === "image" ? (entry.imageTask === "edit" ? "Image Edit" : "Text to Image") : entry.mode;
const details = entry => [modeName(entry),entry.type === "brief" ? "Brief"
  : entry.type === "refine" ? "Refine" : entry.type === "generate" ? "Generate" : "Work",
  entry.media.length ? entry.media.length+" files" : null].filter(Boolean).join(" · ");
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
  const local = sel => view.querySelector(sel);
  const buttons = [];
  let section = "recent", selected, form, confirm, opener, y, listY = 0, query = "", stampKey;
  const svg = (d,width = 14) => `<svg width="${width}" height="${width}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const clock = svg('<path d="M3 11a9 9 0 1 1 2.2 7M3 5v6h6M12 7v5l3 2"/>');
  const bookmark = svg('<path d="M7 3h10a1 1 0 0 1 1 1v17l-6-4-6 4V4a1 1 0 0 1 1-1z"/>');
  const search = svg('<circle cx="10" cy="10" r="6.8"/><path d="m15 15 6 6"/>',16);
  const button = (action,label,more = "") => `<button type="button" data-history="${action}" ${more}>${label}</button>`;
  const thumb = a => `<img alt="" loading="lazy" data-book-thumb="${esc(a.version_key)}">`;
  const title = () => ctx.book.space === "image" ? "H3 Image" : "H3 Video";
  const list = () => matchingEntries(ctx.book,section,query);
  const header = () => {
    for (const b of buttons) {
      b.setAttribute("aria-expanded",String(!view.hidden));
      b.innerHTML = view.hidden ? clock+" History" : icon("close",14)+" Back to editor";
    }
    panel.classList.toggle("is-browsing",!view.hidden);
    root.classList.toggle("is-history-open",!view.hidden);
  };
  for (const sel of ["[data-output-label]","[data-output-mobile-label]"]) {
    const label = q(sel), b = document.createElement("button");
    b.className = "h3ps-history-toggle";
    b.type = "button";
    b.dataset.historyToggle = "";
    label.parentElement.removeAttribute("aria-hidden");
    label.after(b);
    buttons.push(b);
    b.onclick = () => view.hidden ? open("recent",b) : close();
  }
  header();
  for (const sel of ["[data-video-brief]","[data-image-brief]"]) {
    const b = document.createElement("button");
    b.className = "h3ps-brief-bookmark";
    b.type = "button";
    b.title = "Save or use a brief";
    b.setAttribute("aria-label",b.title);
    b.innerHTML = bookmark;
    q(sel).parentElement.querySelector("strong").append(b);
    b.onclick = e => { e.preventDefault(); open("saved",b); };
  }
  function open(which,from) {
    if (!ctx.visible()) return;
    if (view.hidden) y = output.scrollTop;
    opener = from;
    section = which;
    query = "";
    listY = 0;
    selected = form = confirm = null;
    view.hidden = false;
    header();
    render();
    if (getComputedStyle(q(".h3ps-output-toolbar")).display === "none") {
      panel.scrollIntoView({block:"start"});
    }
    local("[data-history-search]").focus({preventScroll:true});
  }
  function close(focus = true) {
    if (view.hidden) return;
    view.hidden = true;
    view.replaceChildren();
    selected = form = confirm = null;
    header();
    output.scrollTop = y;
    if (focus) opener?.focus();
    thumbnails();
  }
  function menu() {
    return button("menu",svg('<path d="M5 12h.2M12 12h.2M19 12h.2" stroke-width="3"/>',17),
      'aria-label="Draft files and history actions" title="Draft files and history actions" aria-expanded="false"')+
      `<div class="h3ps-work-menu" hidden>
        ${button("export","Save text draft") + button("import","Load text draft")}
        ${section === "recent" && ctx.book.recent.some(e=>e.space === ctx.book.space) ? "<hr>"+button("clear","Clear Recent") : ""}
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
  function row(e) {
    const image = e.media.find(a => a.type !== "audio" && a.version_key);
    return `<button type="button" class="h3ps-history-row" data-history-entry="${esc(e.id)}">
      ${image ? thumb(image) : ""}
      <span><span class="h3ps-history-row-top"><strong>${esc(e.name)}</strong><time>${stamp.format(e.time)}</time></span>
        <span class="h3ps-history-blurb">${esc((e.brief || e.prompt || "Media only").slice(0,320))}</span>
        <small>${esc(details(e))}</small>
      </span>${icon("chevron",14)}
    </button>`;
  }
  function rows() {
    const entries = list();
    const target = local(".h3ps-history-list");
    target.innerHTML = entries.length ? entries.map(row).join("") :
      `<div class="h3ps-history-empty">${section === "recent" ? clock : bookmark}
        <strong>${query.trim() ? "No matches" : section === "recent" ? "No recent prompts" : "Nothing saved yet"}</strong>
        <span>${query.trim() ? "Try another name, brief or file." : section === "recent" ?
          "Generated and refined "+title()+" prompts will appear here." : "Save a work with its media or just the brief."}</span></div>`;
    thumbnails();
  }
  function render() {
    if (view.hidden) return;
    if (selected) {
      const e = selected;
      const meta = [details(e), e.space === "video" && e.duration ? e.duration+"s · "+e.ratio : null, e.model,stamp.format(e.time)].filter(Boolean);
      view.innerHTML = `<div class="h3ps-history-bar">
        ${button("back","‹ "+(section === "saved" ? "Saved" : "Recent"))}<i></i>
        ${section === "recent" ? button("keep",bookmark+" Save") : ""}
        ${button("remove","Delete")}</div>
        <div data-history-extra></div>
        <article class="h3ps-history-detail">
          <h3>${esc(e.name)}</h3><small>${esc(meta.join(" · "))}</small>
          ${e.media.length ? `<div class="h3ps-history-media">${e.media.map(a =>
            `<figure title="${esc(a.filename)}">${a.type === "audio" ? icon("audio",22) : thumb(a)}
            <figcaption>${esc(a.reference || a.filename)}</figcaption></figure>`).join("")}</div>` : ""}
          ${e.brief ? `<h4>Creative brief</h4><p>${esc(e.brief)}</p>` : ""}
          ${e.instruction ? `<h4>Refinement</h4><p>${esc(e.instruction)}</p>` : ""}
          ${e.prompt ? `<h4>Generated prompt</h4><p class="h3ps-history-prompt">${promptHighlightMarkup(e.prompt)}</p>` : ""}
        </article>
        <div class="h3ps-history-footer">
          ${e.brief ? button("use","Use brief") : ""}<i></i>
          ${e.prompt ? button("copy",icon("copy",13)+" Copy prompt") : ""}
          ${button("open","Open in new tab")}
        </div>`;
      thumbnails();
    } else {
      view.innerHTML = `<div class="h3ps-history-bar">
        <div class="h3ps-history-sections">${["recent","saved"].map(s=>button(s,s === "recent" ? "Recent" : "Saved",
          `aria-pressed="${s === section}"`)).join("")}</div><i></i>
        <div class="h3ps-history-tools">
          ${section === "saved" ? button("brief","Save brief") : ""}
          ${button("work",bookmark+" Save work") + menu()}
        </div></div>
        <div data-history-extra></div>
        <label class="h3ps-history-query">${search}<input type="search" data-history-search
          aria-label="Search ${section}" placeholder="Search ${title()} · names, text or files"></label>
        <div class="h3ps-history-list"></div>`;
      const input = local("[data-history-search]");
      input.value = query;
      input.oninput = () => { query = input.value; listY = 0; rows(); };
      rows();
      local(".h3ps-history-list").scrollTop = listY;
    }
  }
  function showForm(kind) {
    if (!ready()) return;
    capture();
    form = kind === "keep" ? { ...clone(selected), id:uid(), time:Date.now(), type:"work" }
      : snapshot(current(),{uid,type:kind});
    if (kind === "brief" && !form.brief.trim()) {
      form = null;
      toast("Add a brief first","Write in Creative brief on the left, then save it here.");
      brief().focus(); return;
    }
    confirm = null;
    const extra = local("[data-history-extra]");
    extra.innerHTML = `<form class="h3ps-history-name">
      <input maxlength="80" aria-label="Name" required autocomplete="off">
      <small>${kind === "brief" ? "Brief only" : "With media"}</small>
      ${button("dismiss","Cancel")}<button type="submit">Save</button></form>`;
    const input = extra.querySelector("input");
    input.value = kind === "brief" ? form.brief.trim().split("\n")[0].slice(0,55) : form.name;
    input.focus(); input.select();
    extra.querySelector("form").onsubmit = async ev => {
      ev.preventDefault();
      if (!input.value.trim() || !form || !ready()) return;
      form.name = input.value.trim();
      ctx.book.saved.unshift(form);
      form = selected = null;
      section = "saved"; query = ""; listY = 0;
      render();
      if (await changed(true)) toast("Saved", "Available in History → Saved.");
    };
  }
  function question(action) {
    form = null;
    confirm = action;
    const message = action === "clear" ? `Clear recent ${title()} prompts? Saved and open tabs stay.` :
      `Delete “${esc(selected.name)}” from ${section === "saved" ? "Saved" : "Recent"}?`;
    local("[data-history-extra]").innerHTML = `<div class="h3ps-history-name">
      <span>${message} This can’t be undone.</span>${button("dismiss","Cancel")+button("yes","Delete")}</div>`;
    local('[data-history="dismiss"]').focus();
  }
  const actions = {
    menu(b) {
      if (dismissMenu()) return;
      const el = local(".h3ps-work-menu");
      el.hidden = false; b.setAttribute("aria-expanded","true");
      el.querySelector("button").focus();
    },
    export:() => q("[data-draft-save]").click(),
    import:() => q("[data-draft-load]").click(),
    work:() => showForm("work"), brief:() => showForm("brief"), keep:() => showForm("keep"),
    clear:() => question("clear"), remove:() => question("remove"),
    dismiss() { form = confirm = null; local("[data-history-extra]").replaceChildren(); },
    yes() {
      if (!ready()) return;
      if (confirm === "remove") ctx.book[section] = ctx.book[section].filter(item => item.id !== selected.id);
      if (confirm === "clear") ctx.book.recent = ctx.book.recent.filter(item => item.space !== ctx.book.space);
      selected = confirm = null;
      render(); changed(true);
    },
    back() { selected = form = confirm = null; render(); },
    copy:() => copy(selected.prompt),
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
      render(); local('[data-history="back"]')?.focus(); return;
    }
    if (["recent","saved"].includes(action)) {
      section = action; query = ""; listY = 0; form = confirm = null;
      render(); return;
    }
    actions[action]?.(b);
  };

  const meter = document.createElement("div");
  meter.className = "h3ps-book-meter";
  meter.innerHTML = `<span>Local Writer data <b></b></span>${button("cleanup","Clean unused")}
    <small>Removes unreferenced media only. Tabs, Saved, Recent, Undo and queued work stay.</small>`;
  q(".h3ps-additional-settings").append(meter);
  async function measure(clean = false) {
    try {
      if (clean && (!ready() || !await changed(true))) return;
      const result = await storage.call("storage",{clean});
      meter.querySelector("b").textContent = size(result.bytes);
      if (clean) toast("Storage cleaned",size(result.freed)+" freed. Your work is unchanged.");
    } catch (error) { toast("Local storage",error.message); }
  }
  meter.querySelector("button").onclick = () => {
    const b = meter.querySelector("button");
    if (b.dataset.armed) { delete b.dataset.armed; b.textContent = "Clean unused"; measure(true); return; }
    b.dataset.armed = "1"; b.textContent = "Confirm cleanup";
    setTimeout(() => { delete b.dataset.armed; b.textContent = "Clean unused"; },5000);
  };
  return {
    close, measure, open,
    escape() {
      if (view.hidden || root.classList.contains("is-settings-open")) return false;
      if (dismissMenu(true)) return true;
      if (form || confirm) actions.dismiss();
      else if (selected) actions.back();
      else close();
      return true;
    },
    sync() {
      if (!ctx.visible()) close(false);
      if (view.hidden) return;
      const token = ctx.book[section][0]?.id || "-";
      if (stampKey !== token && !selected && !form && !confirm) rows();
      stampKey = token;
    },
  };
}
