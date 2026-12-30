// Single-clip target only. Sequence, reference media and old drafts have separate limits.
export const MAX_VIDEO_SECONDS = 15;

export const ASPECT_RATIOS = [
  ["1:1", "Square"], ["2:3", "Portrait"], ["3:2", "Landscape"], ["3:4", "Portrait"],
  ["4:3", "Landscape"], ["9:16", "Vertical"], ["16:9", "Widescreen"], ["21:9", "Ultrawide"],
];

export function generationButtonMarkup(icon, busy, label) {
  return busy ? `<span class="h3ps-spinner"></span><span data-generate-label>Cancel</span>`
    : `${icon("generate", 16)}<span data-generate-label>${label}</span>`;
}

export function sequenceNotificationOptions(error) {
  return error.severity === "warning" ? {durationMs:8000} : {dismissOnWorkspaceClick:true};
}

export function updateDuration(root, seconds, frameCount) {
  const slider = root.querySelector("[data-duration-slider]");
  const label = seconds === 1 ? "1 second" : seconds+" seconds";
  const legacy = seconds > MAX_VIDEO_SECONDS;
  const readout = root.querySelector("[data-duration-label]");
  const fix = root.querySelector("[data-duration-fix]");
  slider.value = String(Math.min(seconds, MAX_VIDEO_SECONDS));
  slider.style.setProperty("--h3ps-range",((Number(slider.value)-1)/(MAX_VIDEO_SECONDS-1)*100)+"%");
  readout.textContent = label;
  readout.hidden = legacy;
  fix.hidden = !legacy;
  if (legacy) {
    fix.textContent = seconds+"s · Set "+MAX_VIDEO_SECONDS+"s";
    slider.title = "Saved: "+label+". Choose 1–"+MAX_VIDEO_SECONDS+" seconds before generating.";
    fix.title = slider.title;
    slider.setAttribute("aria-valuetext",slider.title);
  } else if (frameCount) {
    slider.title = label+" · "+frameCount+" frames";
    slider.setAttribute("aria-valuetext",slider.title);
  } else {
    slider.removeAttribute("title");
    slider.removeAttribute("aria-valuetext");
  }
}

export function aspectRatioMarkup(icon, key = "aspect") {
  return `<label class="h3ps-field h3ps-choice"><span>Aspect ratio</span><button type="button" aria-expanded="false" data-choice-toggle="${key}"><b data-aspect-label>16:9</b><em data-aspect-description>Widescreen</em>${icon("chevron", 13)}</button><div class="h3ps-choice-menu h3ps-aspect-menu" role="group" aria-label="Aspect ratio" data-choice-menu="${key}" hidden>${ASPECT_RATIOS.map(([value, label]) => `<button type="button" aria-pressed="false" data-aspect="${value}"><b>${value}</b><em>${label}</em></button>`).join("")}</div></label>`;
}

export function bindAspectRatio(field, value, onChange) {
  const toggle = field.querySelector("[data-choice-toggle]"), menu = field.querySelector("[data-choice-menu]");
  const close = () => { menu.hidden = true; toggle.setAttribute("aria-expanded", "false"); };
  const update = (value, display) => {
    const option = ASPECT_RATIOS.find(([v]) => v === value) || ASPECT_RATIOS[6];
    const label = display?.label ?? option[0];
    field.querySelector("[data-aspect-label]").textContent = label;
    field.querySelector("[data-aspect-description]").textContent = display?.description ?? option[1];
    if (display?.hint) toggle.title = display.hint;
    else if (toggle.title) toggle.removeAttribute("title");
    field.querySelectorAll("[data-aspect]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.aspect === label)));
  };
  toggle.addEventListener("click", event => {
    event.preventDefault();
    const open = menu.hidden;
    field.closest(".h3ps-root")?.querySelectorAll("[data-choice-menu]").forEach(m => { m.hidden = true; });
    field.closest(".h3ps-root")?.querySelectorAll("[data-choice-toggle]").forEach(b => b.setAttribute("aria-expanded", "false"));
    menu.hidden = !open; toggle.setAttribute("aria-expanded", String(open));
  });
  field.querySelectorAll("[data-aspect]").forEach(b => b.addEventListener("click", event => { event.preventDefault(); update(b.dataset.aspect); close(); onChange(b.dataset.aspect); }));
  update(value);
  return { close, update };
}

// Attribute strings and contents are trusted markup from the owning workspace.
export function splitMenuMarkup(icon, {label, primary, toggle, menu, contents, ariaLabel}) {
  return `<button class="h3ps-clear-primary" type="button" ${primary} aria-expanded="false">${label}</button>
    <button class="h3ps-clear-toggle" type="button" aria-label="${ariaLabel}" aria-expanded="false" ${toggle}>${icon("chevron", 12)}</button>
    <div class="h3ps-clear-menu" ${menu} hidden>${contents}</div>`;
}
export function setSplitMenuOpen(control, open) {
  if (!control) return;
  control.querySelector(".h3ps-clear-menu").hidden = !open;
  control.querySelectorAll(":scope > button").forEach(b => b.setAttribute("aria-expanded", String(open)));
}
export function copyButtonMarkup(icon, attributes, label = "", iconOnly = false) {
  return `<button class="${iconOnly ? "h3ps-icon-button" : "h3ps-secondary-button"}" type="button" ${attributes}>${icon("copy", 15)}${label ? ` ${label}` : ""}</button>`;
}

// Option labels and actions are trusted constants supplied by Writer views.
export function formatChoiceMarkup(label, options, selected) {
  return `<div class="h3ps-sequence-copy-choice" role="group" aria-label="${label}">${options.map(([action,text])=>`<button type="button" data-seq-action="${action}" aria-pressed="${action===selected}">${text}</button>`).join("")}</div>`;
}

export function fitTextarea(editor, minimumHeight, borderHeight = 0) {
  // Measuring a collapsed textarea can clamp the surrounding panel's scroll offset.
  const scroll = [];
  for (let parent = editor.parentElement; parent; parent = parent.parentElement) {
    scroll.push([parent, parent.scrollTop]);
  }
  editor.style.height = "auto";
  editor.style.height = `${Math.max(minimumHeight, editor.scrollHeight + borderHeight)}px`;
  for (const [parent, top] of scroll) parent.scrollTop = top;
}

// Writer heights are display preferences, not prompt data or node geometry.
// Measure in text lines so changing Aa or switching monitors keeps a useful size.
export function briefRowRange(line, padding, minimum, viewport) {
  const min = Math.max(3, Math.floor((minimum - padding) / line));
  const max = Math.min(48, Math.max(min + 1, Math.floor((viewport * .82 - padding) / line)));
  return { min, max };
}

export function bindCreativeBriefSize(editor, scope, storage) {
  const grip = editor.nextElementSibling;
  const panel = editor.closest(".h3ps-workspace");
  let key, manual, drag, min, max, line, current;
  const clamp = n => Math.max(min, Math.min(max, Math.round(n)));

  function layout() {
    if (!editor.clientWidth) return;
    const profile = scope();
    const next = profile && "h3ps.briefRows.v1." + profile + "." + editor.id;
    if (next && key !== next) {
      key = next;
      manual = null;
      try {
        const n = Number(storage.getItem(key));
        if (Number.isInteger(n) && n >= 3 && n <= 48) manual = n;
      } catch { /* optional preference */ }
    }
    const css = getComputedStyle(editor);
    line = parseFloat(css.lineHeight);
    const border = parseFloat(css.borderTopWidth) + parseFloat(css.borderBottomWidth);
    const padding = parseFloat(css.paddingTop) + parseFloat(css.paddingBottom) + border;
    const minimum = parseFloat(css.minHeight);
    ({ min, max } = briefRowRange(line, padding, minimum, panel.clientHeight));
    const top = editor.scrollTop;
    // An overflowing field already reports its content height. Expanding it to measure
    // an edit resets the native scroll position in Firefox, leaving the caret offscreen.
    if (!manual && editor.scrollHeight <= editor.clientHeight) {
      editor.style.overflowY = "hidden";
      fitTextarea(editor, minimum, border);
    }
    const height = manual ? padding + clamp(manual) * line :
      Math.min(editor.scrollHeight + border, padding + Math.min(14, max) * line);
    editor.style.height = Math.ceil(Math.max(minimum, height)) + "px";
    editor.style.overflowY = "auto";
    editor.toggleAttribute("data-brief-sized", !!manual);
    if (editor.scrollTop !== top) editor.scrollTop = top;
    current = clamp((editor.offsetHeight - padding) / line);
    grip.setAttribute("aria-valuemin", min);
    grip.setAttribute("aria-valuemax", max);
    grip.setAttribute("aria-valuenow", current);
    grip.setAttribute("aria-valuetext", current + " lines" + (manual ? "" : " (automatic)"));
  }
  function save() {
    if (!key) return;
    try {
      if (manual) storage.setItem(key, String(manual));
      else storage.removeItem(key);
    } catch { /* retain the in-memory size */ }
  }
  function set(value) {
    manual = value;
    layout();
    save();
  }
  grip.onpointerdown = e => {
    if (e.button !== 0 || drag) return;
    e.stopPropagation();
    grip.setPointerCapture(e.pointerId);
    drag = { id:e.pointerId, y:e.clientY, current, previous:manual,
      step:line * editor.getBoundingClientRect().height / editor.offsetHeight };
  };
  grip.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const n = clamp(drag.current + (e.clientY - drag.y) / drag.step);
    if (n === current) return;
    manual = n === drag.current ? drag.previous : n;
    layout();
  };
  function finish(id, cancel) {
    if (drag?.id !== id) return;
    if (cancel) { manual = drag.previous; layout(); }
    else if (manual !== drag.previous) save();
    drag = null;
  }
  grip.onlostpointercapture = e => finish(e.pointerId, false);
  grip.onpointercancel = e => finish(e.pointerId, true);
  grip.ondblclick = () => set(null);
  grip.onkeydown = e => {
    if (drag && e.key === "Escape") {
      e.stopPropagation(); e.preventDefault();
      finish(drag.id, true);
      return;
    }
    if (drag || !["ArrowUp","ArrowDown","Home","End","Enter"].includes(e.key)) return;
    e.stopPropagation(); e.preventDefault();
    if (e.key === "Enter") set(null);
    else if (e.key === "Home" || e.key === "End") set(e.key === "Home" ? min : max);
    else set(clamp(current + (e.key === "ArrowUp" ? -1 : 1)));
    grip.scrollIntoView({block:"nearest", inline:"nearest"});
  };
  // Width can change without window.resize, e.g. fullscreen or opening a panel.
  let previous;
  const observer = new ResizeObserver(() => {
    const size = editor.offsetWidth + ":" + panel.clientHeight;
    if (size === previous) return;
    previous = size;
    layout();
  });
  observer.observe(panel);
  observer.observe(editor, {box:"border-box"});
  return layout;
}
