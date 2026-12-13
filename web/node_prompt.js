import { value, lastResult, previousDraft } from "./writer_node_state.js";

const sources = {
  manual:["My prompt","Run sends your own text as written. Model results never replace it."],
  auto:["From brief","Run writes a prompt from your brief. Unchanged inputs can reuse a cached result."],
  last:["Last result","Run sends the saved answer exactly as shown, without calling a model."],
};

// Changing the source never overwrites text. Copying is a separate, explicit edit.
export function bindPromptSources(container,node,icon,actions) {
  const row = document.createElement("div");
  row.className = "h3wn-sources";
  row.innerHTML = `
    <div class="h3wn-options" role="group" aria-label="Prompt on Run">
      ${Object.entries(sources).map(([id,[label]]) =>
        `<button type="button" data-prompt-source="${id}">${label}</button>`).join("")}
    </div>
    <button type="button" class="h3wn-quiet" data-edit-copy title="Make an editable copy in My prompt. The model result stays separate." hidden>Edit copy</button>
    <button type="button" class="h3ps-icon-button" data-restore hidden>${icon("restorePrompt",17)}</button>
    <div class="h3wn-replace" role="group" aria-label="Replace My prompt?" hidden>
      <span>Replace My prompt?</span>
      <button type="button" class="h3wn-quiet" data-confirm-copy>Replace</button>
      <button type="button" class="h3wn-quiet" data-cancel-copy>Cancel</button>
    </div>`;
  container.append(row);
  const group = row.querySelector(".h3wn-options"), ask = row.querySelector(".h3wn-replace");
  const buttons = [...group.children], edit = row.querySelector("[data-edit-copy]");
  const confirm = row.querySelector("[data-confirm-copy]"), cancel = row.querySelector("[data-cancel-copy]");
  const restore = row.querySelector("[data-restore]");
  let pending, current, busy;
  function draw(state,disabled=false) {
    current = state;
    busy = !!disabled;
    const mode = state.prompt_mode, result = lastResult(node,state), mine = value(node,"prompt_text");
    if (pending && (busy || pending.mode !== mode || pending.mine !== mine || pending.result !== result)) pending = null;
    group.hidden = !!pending;
    ask.hidden = !pending;
    for (const button of buttons) {
      const id = button.dataset.promptSource;
      const empty = id === "last" && !result;
      button.disabled = busy || empty;
      button.title = empty ? "Generate a prompt first. Your last model result will be saved here." :
        id === "auto" && state.regenerate_each_run ? "Run requests a prompt for every queue item." : sources[id][1];
      button.setAttribute("aria-pressed",String(mode === id));
    }
    edit.hidden = !!pending || !result || mode === "manual";
    edit.disabled = busy;
    edit.textContent = mine === result ? "Edit" : "Edit copy";
    const previous = mode === "manual" && previousDraft(node);
    restore.hidden = !previous || previous.text === mine;
    restore.disabled = busy;
    restore.dataset.redo = String(!!previous?.redo);
    restore.title = previous?.redo ? "Bring back my newer text" : "Restore my previous text";
    restore.setAttribute("aria-label",restore.title);
  }
  for (const button of buttons) button.onclick = () => {
    if (!busy && !button.disabled && current.prompt_mode !== button.dataset.promptSource)
      actions.select(button.dataset.promptSource);
  };
  group.onkeydown = event => {
    if (!["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return;
    event.preventDefault();
    const available = buttons.filter(b => !b.disabled);
    const i = available.indexOf(event.target), count = available.length;
    const target = event.key === "Home" ? 0 : event.key === "End" ? count-1 :
      (i + (event.key === "ArrowRight" ? 1 : -1) + count) % count;
    available[target]?.focus({preventScroll:true});
    available[target]?.click();
  };
  edit.onclick = () => {
    const mine = value(node,"prompt_text"), result = lastResult(node,current);
    if (busy || !result) return;
    if (!mine || mine === result) return actions.copy(false);
    pending = {mine,result,mode:current.prompt_mode};
    draw(current); cancel.focus({preventScroll:true});
  };
  confirm.onclick = () => {
    if (!pending || busy) return;
    const snapshot = pending;
    pending = null;
    actions.copy(snapshot);
  };
  cancel.onclick = () => { pending = null; draw(current,busy); edit.focus({preventScroll:true}); };
  ask.onkeydown = e => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel.click(); }
  };
  restore.onclick = () => { if (!busy) actions.restore(); };
  return {draw,remove:()=>row.remove()};
}
