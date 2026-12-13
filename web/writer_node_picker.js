import { PROVIDERS } from "./writer_node_state.js";

export function filterModels(models, text, provider) {
  const tokens = text.trim().toLocaleLowerCase().split(/\s+/);
  const unique = new Map(models.filter(m => m.writer_key).map(m => [m.writer_key, m]));
  return [...unique.values()].filter(m => {
    const label = [m.name, m.remote_model, m.api_preset, PROVIDERS[m.family]].join(" ").toLocaleLowerCase();
    return (!provider || provider === m.family) && tokens.every(term => label.includes(term));
  });
}

export function providerIcon(family, preset) {
  if (family === "api") return "api-" + (preset || "custom");
  return family === "gguf" || !family ? "direct" : family;
}

// Portal: neither the zoom transform nor the node's clipping rect owns this menu.
export function openPicker({trigger, studio, current, visual, icon, choose, apply, modelForm, openSettings, initialFamily = ""}) {
  const menu = document.createElement("section"), abort = new AbortController();
  const providers = {"":"All", ...PROVIDERS};
  menu.className = "h3ps-root h3ps-model-menu h3wn-picker";
  menu.dataset.theme = studio.theme;
  menu.dataset.interfaceSize = studio.interfaceSize;
  menu.setAttribute("role","dialog");
  menu.setAttribute("aria-label","Choose prompt model");
  menu.innerHTML = `<header><span><strong>Prompt model</strong><small role="status"></small></span>
    <button type="button" aria-label="Close model chooser">${icon("close",14)}</button></header>
    <div class="h3ps-media-filters">${Object.entries(providers).map(([id,name]) =>
      `<button type="button" data-family="${id}">${name}</button>`).join("")}</div>
    <input type="search" role="combobox" aria-expanded="true" aria-controls="h3wn-list" aria-autocomplete="list"
      aria-label="Search prompt models" placeholder="Search models and providers…">
    <div class="h3ps-model-options" id="h3wn-list" role="listbox" aria-label="Prompt models"></div>
    <footer><button class="h3ps-secondary-button" type="button" data-settings>Writer Settings</button>
    <button class="h3ps-secondary-button" type="button" data-projector>Projector</button>
    <button class="h3ps-secondary-button" type="button" data-runtime>${icon("preferences",15)} Model options</button>
    <button class="h3ps-secondary-button" type="button" data-refresh title="Refresh models" aria-label="Refresh models">${icon("refresh",15)}</button></footer>
    <form class="h3wn-setup" hidden autocomplete="off">
      <fieldset></fieldset>
      <small role="status"></small>
      <div><button class="h3ps-secondary-button" type="button" data-back>${icon("back",15)} Models</button>
        <button class="h3ps-secondary-button" type="submit">Apply</button></div>
    </form>`;
  document.body.appendChild(menu);
  const $ = sel => menu.querySelector(sel), search = $("input"), list = $(".h3ps-model-options");
  let provider = "", index = -1, available = [];
  const form = $("form"), title = $("header strong");
  let page = 0;
  function showForm(options) {
    const id = ++page;
    menu.classList.add("is-setup");
    title.textContent = options ? "Model options" : "Vision projector";
    $("header small").textContent = options ? current.name : "";
    form.hidden = false;
    modelForm({form,catalog:studio,current,options,
      alive:()=>page === id && !abort.signal.aborted,
      apply(config) { close(); apply(config); },
      back});
    form.querySelector("select,input,button")?.focus({preventScroll:true});
  }
  function back(filter = provider) {
    ++page;
    form.hidden = true;
    form.querySelector("fieldset").replaceChildren();
    menu.classList.remove("is-setup");
    title.textContent = "Prompt model";
    search.value = "";
    changeFilter(filter);
  }
  function place() {
    const r = trigger.getBoundingClientRect(), w = Math.min(505, innerWidth-24), h = Math.min(505, innerHeight-24);
    Object.assign(menu.style, {width:w+"px",maxHeight:h+"px",
      left: Math.max(12, Math.min(r.left,innerWidth-w-12))+"px",
      top: Math.max(12,Math.min(r.bottom+6,innerHeight-h-12))+"px"});
  }
  function close(restore = true) {
    if (abort.signal.aborted) return;
    abort.abort(); menu.remove(); trigger.setAttribute("aria-expanded","false");
    if (restore && trigger.isConnected) trigger.focus({preventScroll:true});
  }
  function activate(i) {
    available[index]?.classList.remove("is-active");
    index = i;
    const selected = available[i];
    if (!selected) return search.removeAttribute("aria-activedescendant");
    selected.classList.add("is-active");
    search.setAttribute("aria-activedescendant",selected.id);
    selected.scrollIntoView({block:"nearest"});
  }
  function render() {
    if (abort.signal.aborted || !form.hidden) return;
    $("[data-runtime]").hidden = !studio.find(current?.key);
    const models = filterModels(studio.models, search.value, provider);
    $("[data-projector]").hidden = provider !== "gguf" || !models.some(m => m.projector_candidates?.length);
    $("header small").textContent = models.length + (models.length === 1 ? " model" : " models");
    list.replaceChildren(); available = []; index = -1;
    const fragment = document.createDocumentFragment();
    for (const [i,model] of models.entries()) {
      const row = document.createElement("button"), selected = current?.key === model.writer_key;
      row.className = "h3ps-model-option"; row.type = "button"; row.tabIndex = -1;
      row.id = "h3wn-option-"+i;
      row.setAttribute("role","option"); row.setAttribute("aria-selected",String(selected));
      row.classList.toggle("is-selected",selected);
      const reason = !model.runtime_ready ? "Needs setup" : visual && model.capabilities?.images === false ? "Text only" : "";
      row.disabled = !!reason;
      row.innerHTML = `<span class="h3ps-model-option-icon h3ps-provider-icon"></span>
        <span><strong></strong><small></small></span><span></span>${icon("check",15)}`;
      row.firstElementChild.dataset.providerIcon = providerIcon(model.family, model.api_preset);
      row.querySelector("strong").textContent = model.name;
      row.querySelector("small").textContent = [PROVIDERS[model.family],model.api_preset,reason].filter(Boolean).join(" · ");
      row.title = model.remote_model || model.name;
      row.onclick = event => { close(event.detail === 0); choose(model); };
      if (!reason) available.push(row);
      fragment.appendChild(row);
    }
    list.appendChild(fragment);
    if (!models.length) list.textContent = studio.preferencesRestoring ? "Scanning models…" : "No matching models. Try another name or open Writer Settings.";
    activate(available.findIndex(row => row.getAttribute("aria-selected") === "true"));
  }
  function changeFilter(family) {
    provider = family;
    for (const button of menu.querySelectorAll("[data-family]")) {
      button.classList.toggle("is-active",button.dataset.family === provider);
      button.setAttribute("aria-pressed",String(button.dataset.family === provider));
    }
    render(); search.focus({preventScroll:true});
  }
  menu.onkeydown = e => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); if (form.hidden) close(); else back(); }
    else if (e.target === search && ["ArrowUp","ArrowDown","Enter"].includes(e.key)) {
      e.preventDefault();
      if (e.key === "Enter") return available[Math.max(0,index)]?.click();
      if (!available.length) return;
      const next = e.key === "ArrowDown" ? index+1 : index <= 0 ? available.length-1 : index-1;
      activate(next % available.length);
    }
  };
  menu.addEventListener("focusout",e => { if (e.relatedTarget && !menu.contains(e.relatedTarget)) close(false); });
  document.addEventListener("pointerdown",e => {
    if (!menu.contains(e.target) && !trigger.contains(e.target)) close(false);
  }, {capture:true, signal:abort.signal});
  window.addEventListener("resize",place,{signal:abort.signal});
  $("header button").onclick = () => close();
  $("[data-settings]").onclick = () => {
    close();
    openSettings(provider || current?.family);
  };
  $("[data-projector]").onclick = () => showForm(false);
  $("[data-runtime]").onclick = () => showForm(true);
  $("[data-back]").onclick = () => back();
  for (const button of menu.querySelectorAll("[data-family]")) button.onclick = () => changeFilter(button.dataset.family);
  $("[data-refresh]").onclick = async () => {
    $("[data-refresh]").disabled = true;
    try { await studio.discover(true); render(); }
    catch (error) { $("header small").textContent = error.message; }
    finally { $("[data-refresh]").disabled = false; }
  };
  search.oninput = render;
  trigger.setAttribute("aria-expanded","true");
  place(); changeFilter(initialFamily);
  studio.discover(!!initialFamily).then(render, error => { $("header small").textContent = error.message; });
  return {close,render};
}
