import { clone, fromSnapshot, matchingEntries, snapshot } from "./writer_book.js";
import { frameLabel, glyph, workContents } from "./book_ui.js";
import { promptHighlightMarkup } from "./prompt_highlights.js";

const stamp = new Intl.DateTimeFormat(undefined,{ day:"numeric",month:"short",hour:"2-digit",minute:"2-digit" });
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
  const thumb = a => `<span class="h3ps-book-preview">
    <img alt="" aria-hidden="true" loading="lazy" data-book-thumb="${esc(a.version_key)}">
    <img alt="" loading="lazy" data-book-thumb="${esc(a.version_key)}"></span>`;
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
  toggle.onclick = () => view.hidden ? open("recent",toggle) : close();
  save.onclick = showForm;
  header();
  for (const sel of ["[data-video-brief]","[data-image-brief]"]) {
    const b = document.createElement("button");
    b.className = "h3ps-brief-bookmark";
    b.type = "button";
    b.title = "Browse saved work and reuse a brief";
    b.innerHTML = bookmark+" Saved briefs";
    b.setAttribute("aria-label","Saved briefs and work");
    q(sel).parentElement.querySelector("strong").append(b);
    b.onclick = e => { e.preventDefault(); open("saved",b); };
  }
  function open(which,from,showList = true) {
    if (!ctx.visible()) return;
    if (view.hidden) y = output.scrollTop;
    opener = from;
    section = which;
    query = "";
    listY = 0;
    selected = form = confirm = null;
    view.hidden = false;
    header();
    if (showList) render();
    if (narrow()) panel.scrollIntoView({block:"start"});
    if (showList) local("[data-history-search]").focus({preventScroll:true});
  }
  function close(focus = true) {
    if (view.hidden) return;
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
  function row(e) {
    const image = e.media.find(a => a.type !== "audio" && a.version_key);
    const description = e.brief || e.prompt || e.media.map(a => a.filename).join(", ");
    const meta = details(e);
    const time = new Date(e.time);
    return `<button type="button" class="h3ps-history-row" data-history-entry="${esc(e.id)}">
      ${image ? thumb(image) : ""}
      <span><span class="h3ps-history-row-top"><strong>${esc(e.name)}</strong>
        <time title="${esc(stamp.format(time))}">${time.toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit"})}</time></span>
        ${description ? `<span class="h3ps-history-blurb">${esc(description.slice(0,320))}</span>` : ""}
        <small>${e.type === "brief" ? glyph("bookmark",13) : ""}${esc(meta)}</small>
      </span>${icon("chevron",14)}
    </button>`;
  }
  function rows() {
    const entries = list();
    const target = local(".h3ps-history-list");
    const now = new Date(), today = now.toDateString();
    now.setDate(now.getDate() - 1);
    let lastDate;
    const groups = entries.map(e => {
      const dt = new Date(e.time), d = dt.toDateString();
      const label = d === today ? "Today" : d === now.toDateString() ? "Yesterday" :
        dt.toLocaleDateString(undefined,{month:"long",day:"numeric",year:"numeric"});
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
    header();
    if (form) return drawForm();
    if (selected) {
      const e = selected;
      const meta = [details(e), e.space === "video" && e.duration ? e.duration+"s · "+e.ratio : null, e.model,stamp.format(e.time)].filter(Boolean);
      view.innerHTML = `<div class="h3ps-history-bar">
        ${button("back",glyph("back")+" "+(section === "saved" ? "Saved" : "Recent"))}<i></i>
        ${button("remove",glyph("trash"),'aria-label="Delete entry" title="Delete entry"')}</div>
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
          ${e.brief ? button("use",glyph("edit")+" Use brief") : ""}<i></i>
          ${e.prompt ? button("copy",icon("copy",15)+" Copy prompt") :
            e.brief ? button("copyBrief",icon("copy",15)+" Copy brief") : ""}
          ${button("open",glyph("open")+" Open in new tab")}
        </div>`;
      thumbnails();
    } else {
      view.innerHTML = `<div class="h3ps-history-bar">
        <div class="h3ps-history-sections">${["recent","saved"].map(s=>button(s,
          s === "recent" ? clock+" Recent" : bookmark+" Saved",`aria-pressed="${s === section}"`)).join("")}</div><i></i>
        <div class="h3ps-history-tools">
          ${menu()}</div></div>
        <div data-history-extra></div>
        <label class="h3ps-history-query">${search}<input type="search" data-history-search
          aria-label="Search ${section}" placeholder="Search ${section === "saved" ? "saved work and briefs" : "recent prompts"}"></label>
        <div class="h3ps-history-list"></div>`;
      const input = local("[data-history-search]");
      input.value = query;
      input.oninput = () => { query = input.value; listY = 0; rows(); };
      rows();
      local(".h3ps-history-list").scrollTop = listY;
    }
  }

  function showForm() {
    if (!view.hidden || !ready()) return;
    const entry = snapshot(capture(),{uid});
    open("saved",save,false);
    form = { entry,briefOnly:false };
    render();
  }

  function drawForm() {
    const { entry, briefOnly } = form;
    const hasBrief = !!entry.brief.trim();
    view.innerHTML = `<div class="h3ps-save-wrap">
      <form class="h3ps-history-name">
        <h3>${bookmark} Save a copy</h3>
        <label>Name<input maxlength="80" aria-label="Name" required autocomplete="off"></label>
        <div>
          <label class="h3ps-save-brief"><input type="checkbox" name="brief-only"
            ${hasBrief ? "" : "disabled"} ${briefOnly ? "checked" : ""}>Brief only</label>
          <small class="h3ps-save-contents" aria-live="polite"></small>
        </div>
        <div class="h3ps-save-foot"><small>Find it in History → Saved.</small>
          ${button("dismiss","Cancel")}<button type="submit">Save</button></div>
      </form></div>`;
    const element = local("form"), input = element.querySelector("[aria-label=Name]");
    const check = element.querySelector("[name=brief-only]");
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
      if (!input.value.trim() || !form || !ready()) return;
      const updated = snapshot(capture(),{uid});
      if (updated.brief !== entry.brief || updated.prompt !== entry.prompt || updated.mode !== entry.mode ||
        updated.imageTask !== entry.imageTask || updated.duration !== entry.duration || updated.ratio !== entry.ratio ||
        JSON.stringify(updated.media) !== JSON.stringify(entry.media)) {
        const name = input.value;
        form = { entry:updated, briefOnly:check.checked && !!updated.brief.trim() };
        drawForm();
        local("[aria-label=Name]").value = name;
        toast("Work changed","Check the updated selection, then save.");
        return;
      }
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
    copy:() => copy(selected.prompt),
    copyBrief:() => copy(selected.brief),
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
      render();
      if (narrow()) panel.scrollIntoView({block:"start"});
      local('[data-history="back"]')?.focus({preventScroll:true}); return;
    }
    if (["recent","saved"].includes(action)) {
      section = action; query = ""; listY = 0; form = confirm = null;
      render(); return;
    }
    actions[action]?.(b);
  };

  const meter = document.createElement("div");
  meter.className = "h3ps-book-meter";
  meter.innerHTML = `${glyph("disk",20)}<span>Local Writer data <b></b>
    <small>Only unused copies are removed. Your original files, tabs, history, Undo and queued work stay.</small>
    </span>${button("cleanup","Clean unused")}`;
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
      const shown = ctx.visible();
      mount(shown);
      if (!shown) close(false);
      if (view.hidden) return;
      const token = ctx.book[section][0]?.id || "-";
      if (stampKey !== token && !selected && !form && !confirm) rows();
      stampKey = token;
    },
  };
}
