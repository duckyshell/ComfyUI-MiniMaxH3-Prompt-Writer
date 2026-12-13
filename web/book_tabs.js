// A scrollable tablist with a pinned + and a menu outside the scroll clip.
export function createBookTabs({ root, icon, escape, select, action, rename }) {
  const panel = root.querySelector(".h3ps-input-panel");
  const bar = document.createElement("div");
  bar.className = "h3ps-tabline";
  bar.hidden = true;
  bar.innerHTML = `<div class="h3ps-works" role="tablist" aria-label="Prompt tabs"></div>
    <button type="button" class="h3ps-work-add" title="New tab" aria-label="New tab" data-work-add>${icon("plus",16)}</button>`;
  panel.prepend(bar);
  const strip = bar.firstElementChild, modal = root.querySelector(".h3ps-modal");
  const menu = document.createElement("div");
  menu.className = "h3ps-work-menu";
  menu.hidden = true;
  modal.append(menu);
  let group, stamp, editing, actionTarget;

  function dismiss(focus = false) {
    if (menu.hidden) return false;
    menu.hidden = true;
    actionTarget?.setAttribute("aria-expanded","false");
    if (focus) actionTarget?.focus({ preventScroll:true });
    return true;
  }

  function show(button) {
    if (dismiss()) return;
    actionTarget = button;
    const options = [["rename","Rename"],["duplicate","Duplicate tab"],null,["media","Clear media"],
      ["prompts","Clear prompts"],["all","Clear all"],...(group.tabs.length > 1 ? [null,["close","Close tab"]] : [])];
    menu.innerHTML = options.map(o => o ? `<button type="button" data-work-action="${o[0]}">${o[1]}</button>`
      : "<hr>").join("");
    menu.querySelector('[data-work-action="media"]').title = "Keep prompts in the current mode";
    menu.querySelector('[data-work-action="prompts"]').title = "Keep media in the current mode";
    menu.querySelector('[data-work-action="all"]').title = "Clear media and prompts in this mode only";
    button.setAttribute("aria-expanded","true");
    menu.hidden = false;
    const box = button.getBoundingClientRect(), parent = modal.getBoundingClientRect();
    menu.style.left = `${Math.max(6, Math.min(box.left - parent.left, parent.width - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(5,Math.min(box.bottom-parent.top+5,parent.height-menu.offsetHeight-8))}px`;
    menu.querySelector("button").focus({preventScroll:true});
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

  function render(next, visible, jobState) {
    group = next;
    bar.hidden = !visible;
    if (!visible) { dismiss(); return; }
    const html = group.tabs.map(t => {
      const active = t.id === group.active;
      const status = jobState(t);
      const thumb = t.media.find(a => a.mode === t.mode && a.type !== "audio");
      const title = escape(t.name + (status ? " · " + status.title : ""));
      return `<div class="h3ps-work-tab${active ? " is-current" : ""}">
        <button type="button" data-work-select="${escape(t.id)}" role="tab" aria-selected="${active}" title="${title}">
          ${thumb?.version_key ? `<img alt="" data-book-thumb="${escape(thumb.version_key)}">` : ""}
          <span>${escape(t.name)}</span>${status ? `<i class="h3ps-work-${status.type}" aria-label="${escape(status.title)}">${status.label}</i>` : ""}
        </button>
        ${active ? `<button type="button" data-work-menu title="Tab actions" aria-label="Tab actions" aria-expanded="false">${icon("chevron",12)}</button>` : ""}
        ${group.tabs.length > 1 ? `<button type="button" data-work-close="${escape(t.id)}" title="Close tab" aria-label="Close ${escape(t.name)}">${icon("close",12)}</button>` : ""}
      </div>`;
    }).join("");
    if (editing || stamp === html) return;
    stamp = html;
    const focused = strip.contains(document.activeElement);
    dismiss();
    strip.innerHTML = html;
    const current = strip.querySelector('[aria-selected="true"]');
    if (focused) current?.focus({ preventScroll:true });
    if (current) {
      const rect = current.parentNode.getBoundingClientRect(), viewport = strip.getBoundingClientRect();
      if (rect.left < viewport.left) strip.scrollLeft += rect.left - viewport.left;
      if (rect.right > viewport.right) strip.scrollLeft += rect.right - viewport.right;
    }
  }

  strip.addEventListener("wheel",e => {
    if (e.ctrlKey || e.shiftKey || !e.deltaY || strip.scrollWidth <= strip.clientWidth) return;
    e.preventDefault(); strip.scrollLeft += e.deltaY;
  },{ passive:false });
  bar.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.hasAttribute("data-work-add")) action("new");
    else if (b.hasAttribute("data-work-menu")) show(b);
    else if (b.dataset.workClose) action("close", b.dataset.workClose);
    else if (b.dataset.workSelect && b.dataset.workSelect !== group.active) select(b.dataset.workSelect);
  });
  strip.addEventListener("keydown", e => {
    if (!e.target.dataset.workSelect) return;
    const i = group.tabs.findIndex(t => t.id === e.target.dataset.workSelect);
    if (e.key === "F2") { e.preventDefault(); begin(group.tabs[i].id); }
    if (!["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) return;
    e.preventDefault();
    const step = e.key === "ArrowRight" ? 1 : -1;
    const j = e.key === "Home" ? 0 : e.key === "End" ? group.tabs.length-1 : (i+step+group.tabs.length)%group.tabs.length;
    select(group.tabs[j].id);
  });
  strip.addEventListener("dblclick",e => {
    const id = e.target.closest("[data-work-select]")?.dataset.workSelect;
    if (id) begin(id);
  });
  menu.addEventListener("click", e => {
    const id = e.target.closest("button")?.dataset.workAction;
    if (!id) return;
    dismiss(true);
    if (id === "rename") begin(group.active);
    else action(id,group.active);
  });
  root.addEventListener("pointerdown",e => {
    if (!menu.contains(e.target) && !e.target.closest("[data-work-menu]")) dismiss();
  },true);
  panel.addEventListener("scroll",() => dismiss());
  window.addEventListener("resize",() => dismiss());
  return { render, dismiss, escape:() => {
    if (!editing) return dismiss(true);
    editing(false);
    return true;
  } };
}
