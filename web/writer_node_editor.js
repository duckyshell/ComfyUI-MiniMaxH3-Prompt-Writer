const MIN_ROWS = 4;
const AUTO_ROWS = 14;
const MAX_ROWS = 48;

// Both grips work in text lines, independent of graph zoom. Height is
// workflow presentation only; never put it in a generation or cache key.
export function bindEditorSize(node, field, grip, kind, fit) {
  let drag;
  const output = kind === "prompt";
  const key = output ? "h3_prompt_rows" : "h3_brief_rows";
  const nativeSizing = CSS.supports("field-sizing","content");
  const bounded = n => Math.max(MIN_ROWS,Math.min(MAX_ROWS,Math.round(n)));
  const manual = () => {
    const n = node.properties[key];
    return Number.isInteger(n) && bounded(n) === n ? n : null;
  };
  function measure() {
    const css = getComputedStyle(field);
    const line = parseFloat(css.lineHeight);
    const padding = parseFloat(css.paddingTop) + parseFloat(css.paddingBottom);
    return {line,rows:bounded((field.clientHeight - padding) / line)};
  }
  function sync() {
    const rows = manual();
    const box = output ? field.parentElement : field;
    if (output) box.classList.toggle("is-sized",!!rows);
    if (rows) box.style.setProperty("--wn-rows",rows+"lh");
    else box.style.removeProperty("--wn-rows");
    if (!field.isConnected || !field.clientWidth) return;
    if (!output && !nativeSizing && !rows) {
      // Older browsers size rows rather than content. Preserve the reader's
      // place when going from a very long paste to a narrower node.
      const top = field.scrollTop;
      field.rows = MIN_ROWS;
      field.rows = Math.min(AUTO_ROWS,bounded(field.scrollHeight / measure().line));
      field.scrollTop = top;
    }
    const current = measure().rows;
    grip.setAttribute("aria-valuenow",current);
    grip.setAttribute("aria-valuetext",current+" lines"+(rows ? "" : " (automatic)"));
  }
  function set(rows,restoreHeight) {
    if (rows) node.properties[key] = rows;
    else delete node.properties[key];
    // Output already occupies spare height from the corner resize. Replace
    // that space with the requested rows instead of counting it twice.
    fit(output ? restoreHeight ?? 0 : undefined);
    node.setDirtyCanvas?.(true,true);
  }
  function commit(rows) {
    if (rows === manual() && (!output || rows === measure().rows)) return;
    node.graph?.beforeChange?.();
    set(rows);
    node.graph?.afterChange?.();
  }
  grip.setAttribute("aria-valuemin",MIN_ROWS);
  grip.setAttribute("aria-valuemax",MAX_ROWS);
  grip.onpointerdown = e => {
    if (e.button !== 0 || drag) return;
    e.stopPropagation();
    const {rows,line} = measure();
    const zoom = field.getBoundingClientRect().height / field.offsetHeight;
    if (!(zoom > 0)) return;
    grip.setPointerCapture(e.pointerId);
    drag = {id:e.pointerId, y:e.clientY, rows, last:rows, step:line * zoom, original:manual(), height:node.size[1]};
  };
  grip.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const rows = bounded(drag.rows + (e.clientY - drag.y) / drag.step);
    if (rows === drag.last) return;
    if (!drag.moved) node.graph?.beforeChange?.();
    drag.moved = true;
    drag.last = rows;
    set(rows);
  };
  function finish(cancel) {
    const pending = drag;
    drag = null;
    if (pending?.moved) {
      if (cancel || pending.last === pending.rows) set(pending.original,pending.height);
      node.graph?.afterChange?.();
    }
  }
  grip.onlostpointercapture = e => { if (drag?.id === e.pointerId) finish(false); };
  grip.onpointercancel = e => { if (drag?.id === e.pointerId) finish(true); };
  grip.ondblclick = e => { e.stopPropagation(); commit(null); };
  grip.onkeydown = e => {
    if (drag) { if (e.key === "Escape") finish(true); return; }
    if (!["ArrowDown","ArrowUp","Enter","Home","End"].includes(e.key)) return;
    e.preventDefault();
    const rows = measure().rows;
    if (e.key === "Enter") commit(null);
    else if (e.key === "Home" || e.key === "End") commit(e.key === "Home" ? MIN_ROWS : MAX_ROWS);
    else commit(bounded(rows + (e.key === "ArrowUp" ? -1 : 1)));
  };
  return {sync};
}
