import { frameLabel, glyph, tabLayout, tabPage, tabWindow } from "./book_ui.js";

// Share the prompt toolbar instead of adding a third row of selectors. Overflow
// pages between whole tabs; the count also opens a searchable list of all tabs.
export function createBookTabs({ root, icon, escape, select, action, rename, thumbnails }) {
  const panel = root.querySelector(".h3ps-output-toolbar");
  const modal = root.querySelector(".h3ps-modal");
  const bar = document.createElement("div");
  bar.className = "h3ps-tabline";
  bar.hidden = true;
  bar.innerHTML = `<div class="h3ps-works" role="tablist" aria-label="Prompt tabs"></div>
    <button type="button" class="h3ps-work-add" title="New tab" aria-label="New tab" data-work-add>${icon("plus",17)}</button>
    <div class="h3ps-tab-navigation" role="group" aria-label="More tabs" hidden>
      <button type="button" data-work-prev title="Previous tabs · Shift+click for first" aria-label="Previous tabs">${icon("chevron",16)}</button>
      <button type="button" class="h3ps-work-index" data-work-index title="View all tabs" aria-label="View all tabs" aria-expanded="false" hidden>
        ${glyph("list")}<span></span></button>
      <button type="button" data-work-next title="Next tabs · Shift+click for last" aria-label="Next tabs">${icon("chevron",16)}</button>
    </div>`;
  panel.querySelector("[data-output-label]").after(bar);
  const strip = bar.firstElementChild, nav = bar.lastElementChild;
  const indexButton = nav.querySelector("[data-work-index]");
  const prev = nav.firstElementChild, next = nav.lastElementChild;
  const menu = document.createElement("div");
  menu.className = "h3ps-work-menu";
  menu.hidden = true;
  modal.append(menu);
  let group, stamp, editing, actionTarget, jobState, first = 0, limit = 0, pageOwner;
  const selected = () => group.tabs.find(t => t.id === group.active);
  function dismiss(focus = false) {
    if (menu.hidden) return false;
    menu.hidden = true;
    menu.replaceChildren();
    actionTarget?.setAttribute("aria-expanded","false");
    if (focus) actionTarget?.focus({ preventScroll:true });
    return true;
  }

  function position() {
    if (menu.hidden) return;
    const box = actionTarget.getBoundingClientRect(), parent = modal.getBoundingClientRect();
    if (!box.width || box.top < parent.top) return dismiss();
    const zoom = parent.width / modal.offsetWidth || 1;
    const left = (actionTarget === indexButton ? box.right - menu.offsetWidth*zoom : box.left) - parent.left;
    menu.style.left = `${Math.max(7,Math.min(left/zoom,modal.clientWidth-menu.offsetWidth-8))}px`;
    const top = (box.bottom-parent.top)/zoom + 6;
    menu.style.top = `${top}px`;
    menu.style.maxHeight = `${Math.max(104,modal.clientHeight-top-12)}px`;
  }

  function openMenu(button) {
    const same = actionTarget === button;
    if (dismiss() && same) return false;
    actionTarget = button;
    button.setAttribute("aria-expanded","true");
    menu.classList.toggle("is-index",button === indexButton);
    menu.hidden = false;
    return true;
  }

  function show(button) {
    if (!openMenu(button)) return;
    const work = selected();
    const item = (id,label,symbol) => `<button type="button" data-work-action="${id}">
      ${["copy","image"].includes(symbol) ? icon(symbol,15) : glyph(symbol)}${escape(label)}</button>`;
    menu.innerHTML =
      `<strong>${escape(work.name)}</strong>` +
      item("rename","Rename","edit") + item("duplicate","Duplicate tab","copy") +
      `<hr><small>Only in ${escape(frameLabel(work))}</small>` +
      item("media","Clear media","image") +
      item("prompts","Clear prompts","text") + item("all","Clear all","erase");
    position();
    menu.querySelector("button").focus({preventScroll:true});
  }
  function preview(work) {
    const a = work.media.find(a => a.mode === work.mode && a.type !== "audio" && a.version_key);
    return a ? `<img alt="" data-book-thumb="${escape(a.version_key)}">` : glyph("page");
  }

  function overview() {
    if (!openMenu(indexButton)) return;
    menu.innerHTML = `<label class="h3ps-tab-search">${glyph("search")}
      <input type="search" aria-label="Find a tab" placeholder="Find a tab"></label>
      <div class="h3ps-all-tabs"></div>`;
    const input = menu.querySelector("input"), list = menu.lastElementChild;
    const refresh = () => {
      const term = input.value.toLocaleLowerCase().trim();
      const items = group.tabs.filter(t => (t.name+" "+frameLabel(t)).toLocaleLowerCase().includes(term));
      list.innerHTML = items.map(t => {
        const status = jobState(t);
        const info = [frameLabel(t),status?.title].filter(Boolean).join(" · ");
        return `<button type="button" data-work-go="${escape(t.id)}" aria-current="${t.id === group.active}">
          ${preview(t)}<span>${escape(t.name)}<small>${escape(info)}</small></span>${t.id === group.active ? icon("check",16) : ""}</button>`;
      }).join("") || "<small>No tabs found</small>";
      thumbnails();
    };
    input.oninput = refresh;
    refresh();
    position();
    input.focus({preventScroll:true});
    const owner = list.querySelector('[aria-current=true]');
    if (owner) list.scrollTop = Math.max(0,owner.offsetTop - list.offsetTop - list.clientHeight / 2);
  }

  function begin(id) {
    const work = group.tabs.find(t => t.id === id);
    const el = Array.from(strip.querySelectorAll("[data-work-select]")).find(b => b.dataset.workSelect === id);
    if (!work || !el) return;
    dismiss();
    const input = document.createElement("input");
    input.value = work.name;
    input.setAttribute("aria-label","Rename tab");
    input.maxLength = 80;
    const finish = apply => {
      if (!editing) return;
      editing = null;
      const name = input.value.trim();
      input.replaceWith(el);
      if (apply && name) rename(id,name);
      fit();
      if (apply !== null) strip.querySelector('[aria-selected="true"]')?.focus({preventScroll:true});
    };
    editing = finish;
    input.onkeydown = e => {
      if (e.isComposing || !["Enter","Escape"].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      finish(e.key === "Enter");
    };
    input.onblur = () => finish(true);
    el.replaceWith(input); input.focus(); input.select();
  }

  // Keep the pitch constant regardless of name, hover, selection and count.
  // Read fractional CSS pixels: clientWidth can round up and lose the last tab.
  function fit() {
    if (!bar.clientWidth || editing || !group) return;
    const tabs = Array.from(strip.children);
    if (!tabs.length) return;
    const width = el => el.getBoundingClientRect().width;
    const gap = parseFloat(getComputedStyle(bar).columnGap);
    const space = Math.floor(width(bar)-width(strip.nextElementSibling)-gap);
    const ideal = Math.floor(parseFloat(getComputedStyle(tabs[0]).maxWidth));
    const { overflow } = tabLayout(tabs.length,space,ideal,0);
    nav.hidden = indexButton.hidden = !overflow;
    const { available, slot } = tabLayout(tabs.length,space,ideal,width(nav)+gap);
    strip.style.setProperty("--h3-book-slot",slot+"px");
    if (!overflow && actionTarget === indexButton) dismiss();
    const active = group.tabs.findIndex(t=>t.id === group.active);
    const [start,end] = tabWindow(tabs.map(()=>slot),active,available,pageOwner === group.active ? active : first);
    first = start;
    limit = end;
    prev.disabled = start === 0;
    next.disabled = end === tabs.length;
    tabs.forEach((t,i) => { t.hidden = i < start || i >= end; });
    const busy = tabs.filter(t => t.hidden && t.querySelector('[aria-busy="true"]')).length;
    indexButton.classList.toggle("has-work",!!busy);
    indexButton.title = "View all " + tabs.length + " tabs" + (busy ? " · " + busy + " busy out of view" : "");
    indexButton.setAttribute("aria-label",indexButton.title);
  }
  function render(next, visible, jobStatus) {
    group = next; jobState = jobStatus;
    bar.hidden = !visible;
    if (!visible) { dismiss(); return; }
    const html = group.tabs.map(t => {
      const active = t.id === group.active;
      const status = jobState(t);
      const busy = ["running","waiting"].includes(status?.type);
      const title = escape(t.name + (status ? " · " + status.title : ""));
      return `<div class="h3ps-work-tab${active ? " is-current" : ""}">
        <button type="button" data-work-select="${escape(t.id)}" role="tab" aria-selected="${active}" aria-busy="${busy}" aria-label="${title}" tabindex="${active ? 0 : -1}" title="${title}">
          ${preview(t)}<span>${escape(t.name)}</span>${status && status.type !== "running" ? `<i class="h3ps-work-${status.type}" aria-label="${escape(status.title)}">${escape(status.label)}</i>` : ""}
        </button>
        ${active ? `<button type="button" data-work-menu title="Tab actions" aria-label="Tab actions" aria-expanded="false">${icon("chevron",14)}</button>` : ""}
        ${group.tabs.length > 1 && !busy ? `<button type="button" data-work-close="${escape(t.id)}" title="Close tab" aria-label="Close ${escape(t.name)}">${icon("close",14)}</button>` : ""}
      </div>`;
    }).join("");
    if (editing || stamp === html) return;
    stamp = html;
    const focused = strip.contains(document.activeElement);
    const keepIndex = !menu.hidden && actionTarget === indexButton;
    if (!keepIndex) dismiss();
    strip.innerHTML = html;
    indexButton.querySelector("span").textContent = group.tabs.length;
    fit();
    if (focused) strip.querySelector('[aria-selected="true"]')?.focus({ preventScroll:true });
    if (!menu.hidden && keepIndex) menu.querySelector("input")?.oninput();
  }
  new ResizeObserver(() => { fit(); position(); }).observe(bar);
  async function navigate(id, focus, page = false) {
    if (!id) return;
    if (page) pageOwner = id;
    try {
      await select(id);
      // A restore makes the workspace inert while its references load. Only
      // return keyboard focus if the user hasn't subsequently moved elsewhere.
      const current = document.activeElement;
      if (focus && (current === document.body || bar.contains(current))) {
        const owner = strip.querySelector('[aria-selected="true"]');
        (focus === true || focus.disabled ? owner : focus)?.focus({preventScroll:true});
      }
    } finally {
      if (page) pageOwner = null;
    }
  }
  bar.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b === indexButton) overview();
    else if (b === prev || b === next) {
      const i = tabPage(first,limit,group.tabs.length,b === prev ? -1 : 1,e.shiftKey);
      if (i !== null) navigate(group.tabs[i].id,!e.detail && b,true);
    }
    else if (b.hasAttribute("data-work-add")) action("new");
    else if (b.hasAttribute("data-work-menu")) show(b);
    else if (b.dataset.workClose) {
      action("close", b.dataset.workClose);
    }
    else if (b.dataset.workSelect && b.dataset.workSelect !== group.active) select(b.dataset.workSelect);
  });
  strip.addEventListener("keydown", e => {
    if (!e.target.dataset.workSelect) return;
    const i = group.tabs.findIndex(t => t.id === e.target.dataset.workSelect);
    if (e.key === "F2") { e.preventDefault(); begin(group.tabs[i].id); }
    if (!["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const step = e.key === "ArrowRight" ? 1 : -1;
    const j = e.key === "Home" ? 0 : e.key === "End" ? group.tabs.length-1 : (i+step+group.tabs.length)%group.tabs.length;
    navigate(group.tabs[j].id,true);
  });
  strip.addEventListener("dblclick",e => {
    const id = e.target.closest("[data-work-select]")?.dataset.workSelect;
    if (id) begin(id);
  });
  menu.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    const {workAction:id,workGo:target} = b.dataset;
    dismiss(true);
    if (target) {
      strip.querySelector('[aria-selected=true]')?.focus({ preventScroll:true });
      select(target);
    } else if (id === "rename") begin(group.active);
    else if (id) action(id,group.active);
  });
  menu.addEventListener("keydown",ev=>{
    if (ev.key === "Enter" && ev.target.matches("input") && !ev.isComposing) {
      ev.preventDefault(); ev.stopPropagation();
      return menu.querySelector("[data-work-go]")?.click();
    }
    if (!["ArrowDown","ArrowUp"].includes(ev.key)) return;
    ev.preventDefault(); ev.stopPropagation();
    const items = Array.from(menu.querySelectorAll("input,button:not(:disabled)"));
    const step = ev.key === "ArrowDown" ? 1 : -1;
    items[(items.indexOf(ev.target)+step+items.length)%items.length]?.focus();
  });
  root.addEventListener("pointerdown",e => {
    if (!menu.contains(e.target) && !e.target.closest("[data-work-menu],[data-work-index]")) dismiss();
  },true);
  root.addEventListener("focusin",e => {
    if (!menu.hidden && !menu.contains(e.target) && !actionTarget?.contains(e.target)) dismiss();
  });
  window.addEventListener("resize",() => dismiss());
  return { render, dismiss, escape:() => {
    if (!editing) return dismiss(true);
    editing(false);
    return true;
  } };
}
