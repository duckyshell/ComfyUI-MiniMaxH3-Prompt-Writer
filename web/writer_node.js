import { ASPECT_RATIOS, MAX_VIDEO_SECONDS, copyButtonMarkup } from "./writer_controls.js";
import { promptHighlightMarkup } from "./prompt_highlights.js";
import { generateModelSummaryMarkup } from "./settings.js";
import { createSessionId } from "./compat.js";
import { writerNodeRequest, mediaSettled } from "./api/h3studio.js";
import { bindGallery } from "./writer_node_media.js";
import { bindEditorSize } from "./writer_node_editor.js";
import { bindInstructions, nodeInstructions } from "./node_instructions.js";
import { openPicker, providerIcon } from "./writer_node_picker.js";
import { loadCustomSystemPrompts, SYSTEM_PROMPT_STORAGE_KEY } from "./studio_state.js";
import { modelForm } from "./writer_node_models.js";
import { field, value, readState, directWarning, remapText, references, activeInstructions, executionState, clearText,
  frames, dimension, newSeed, frameShape, megapixels, choosePixels, shownPrompt, lastResult, withSource, editableCopy,
  previousDraft, exchangeDraft, MEDIA_TOTAL } from "./writer_node_state.js";
import { bindPromptSources } from "./node_prompt.js";
import { api } from "/scripts/api.js";

function heightGrip(kind,label) {
  return `<div class="h3wn-grip" role="separator" aria-label="${label} height" aria-orientation="horizontal"
    tabindex="0" data-${kind}-grip title="Drag or use ↑ and ↓ to resize. Double-click or press Enter to reset height."></div>`;
}

// Canvas warnings should never resize the node or take space from the prompt.
function bindHint(container, icon, label, tip = document.createElement("span")) {
  const marker = document.createElement("span");
  marker.className = "h3wn-info";
  marker.tabIndex = 0;
  marker.setAttribute("role","img");
  marker.setAttribute("aria-label",label);
  marker.innerHTML = icon("info",18);
  tip.id = "h3wn-hint-" + createSessionId();
  tip.classList.add("h3wn-hint");
  tip.setAttribute("role","tooltip");
  marker.setAttribute("aria-describedby",tip.id);
  container.prepend(marker,tip);
  marker.onkeydown = e => { if (e.key === "Escape") marker.classList.add("is-dismissed"); };
  marker.onpointerenter = marker.onfocus = () => marker.classList.remove("is-dismissed");
  return text => {
    marker.hidden = tip.hidden = !text;
    if (tip.textContent !== text) tip.textContent = text;
  };
}

const regenerateHelp = "On: ask the prompt model again for every queue item, even with the same inputs. Off: unchanged inputs can use the cache. My prompt and Last result never call the model.";

function markup(icon) {
  return `<div class="h3wn-stack">
    <div class="h3wn-head h3wn-references">
      <strong>Media</strong><small data-count></small><span data-media-hint></span>
      <button class="h3wn-link" type="button" data-recover hidden>Use saved media</button>
    </div>
    <div data-grid></div>
    <div class="h3wn-scene">
      <div class="h3wn-time">
        <span>Duration</span>
        <div class="h3wn-number" role="group" aria-label="Duration">
          <button type="button" data-step="-1" aria-label="Decrease duration">−</button>
          <label><input aria-label="Duration in seconds" data-seconds type="number" step="1" min="1" max="${MAX_VIDEO_SECONDS}">s</label>
          <button type="button" data-step="1" aria-label="Increase duration">+</button>
        </div>
        <small data-frames title="Target frames at 24 fps, aligned for H3"></small>
      </div>
      <div class="h3wn-size">
        <span>Resolution</span>
        <div class="h3wn-number" data-resolution role="group" aria-label="Resolution in pixels" title="Output width and height in pixels. H3 uses 32 px steps.">
          <input type="number" data-width aria-label="Output width" min="32" max="8192" step="32">×
          <input type="number" data-height aria-label="Output height" min="32" max="8192" step="32">
        </div>
        <small data-megapixels></small>
      </div>
      <label class="h3wn-ratio"><span>Ratio</span>
        <select aria-label="Aspect ratio">
          <option value="custom" hidden></option>
          ${ASPECT_RATIOS.map(([v]) => `<option value="${v}">${v}</option>`).join("")}
        </select>
      </label>
    </div>
    <div class="h3wn-brief">
      <div class="h3wn-head"><strong>Creative brief</strong><small data-mode-label></small></div>
      <div class="h3wn-brief-field">
        <textarea rows="4" aria-label="Creative brief" data-brief placeholder="Describe the scene, action and camera…"></textarea>
      </div>
      ${heightGrip("brief","Creative brief")}
    </div>
    <div class="h3wn-actions">${generateModelSummaryMarkup(icon)}
      <button type="button" class="h3wn-button" data-generate></button>
      <label class="h3wn-regenerate" title="${regenerateHelp}" hidden>
        <input type="checkbox" data-regenerate aria-description="${regenerateHelp}">Regenerate each run
      </label>
    </div>
    <div class="h3wn-status">
      <div class="h3wn-note" role="status" hidden></div>
      <button type="button" class="h3ps-icon-button" data-clear-text title="Clear brief and all prompts" aria-label="Clear brief and all prompts">${icon("clearText",15)}</button>
      <div data-confirm-clear role="group" aria-label="Clear text?" hidden>
        <span>Clear the brief, My prompt and all saved results?</span>
        <button type="button" class="h3wn-link" data-cancel-clear>Cancel</button>
        <button type="button" class="h3wn-link" data-accept-clear>Clear</button>
      </div>
    </div>
    <div class="h3wn-head h3wn-output">
      <strong data-output-title>Prompt on Run</strong>
      <div data-source-picker></div>
      ${copyButtonMarkup(icon,'data-copy title="Copy prompt" aria-label="Copy prompt"',"",true)}
    </div>
  </div>
  <div class="h3wn-text">
    <textarea rows="6" aria-label="Prompt" data-prompt placeholder="Write or paste the prompt to send on Run…"></textarea>
    <div class="h3wn-mirror" aria-hidden="true"></div>
    ${heightGrip("prompt","Output prompt")}
  </div>`;
}

const PORT_RAIL = 100;
const minWidth = 540;
const DEFAULT_SIZE = [928,624];

export function installWriterNode(nodeType, host) {
  const created = nodeType.prototype.onNodeCreated;
  nodeType.prototype.onNodeCreated = function (...args) {
    const result = created?.apply(this,args);
    mount(this,host);
    return result;
  };
}

function bindScene($, state, graphValues, change) {
  const size = $("[data-resolution]"), width = $("[data-width]"), height = $("[data-height]");
  const seconds = $("[data-seconds]"), select = $("select"), custom = select.options[0];
  let edited = false, remembered;

  function commitSize(accept) {
    if (!edited) return;
    edited = false;
    const previous = graphValues();
    const values = accept
      ? {width:dimension(width.value,previous.width), height:dimension(height.value,previous.height)}
      : {width:previous.width,height:previous.height};
    width.value = values.width;
    height.value = values.height;
    if (values.width !== previous.width || values.height !== previous.height) {
      remembered = null;
      change(values);
    }
  }

  // Treat W × H as one edit. Tabbing to H must not snap W or rewrite H.
  size.oninput = () => { edited = true; };
  size.addEventListener("focusout",e => { if (!size.contains(e.relatedTarget)) commitSize(true); });
  size.onkeydown = e => {
    if (e.key !== "Escape" && e.key !== "Enter") return;
    e.preventDefault(); commitSize(e.key === "Enter");
    e.target.select();
  };
  select.onchange = () => {
    const current = graphValues();
    const next = select.value === "custom" ? remembered : choosePixels(current.width,current.height,select.value);
    if (next) change(next);
    render();
  };
  function setDuration(n) {
    const next = Math.max(1,Math.min(MAX_VIDEO_SECONDS,Math.round(n)));
    seconds.value = next;
    if (next !== state().seconds) change({},{...state(),seconds:next});
  }
  seconds.oninput = () => {
    if (seconds.valueAsNumber > MAX_VIDEO_SECONDS) seconds.value = MAX_VIDEO_SECONDS;
  };
  seconds.onchange = () => setDuration(seconds.value ? Number(seconds.value) : state().seconds);
  seconds.onkeydown = e => {
    if (e.key === "Escape") seconds.value = state().seconds;
    if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); seconds.blur(); }
  };
  for (const step of [-1,1]) {
    const button = $('[data-step="'+step+'"]');
    button.onclick = () => setDuration(state().seconds + step);
  }

  function render() {
    const total = state().seconds, fields = graphValues();
    if (document.activeElement !== seconds) seconds.value = total;
    $('[data-step="-1"]').disabled = total === 1;
    $('[data-step="1"]').disabled = total >= MAX_VIDEO_SECONDS;
    $("[data-frames]").textContent = frames(total)+" frames";
    if (edited) return;
    if (width.value !== String(fields.width)) width.value = fields.width;
    if (height.value !== String(fields.height)) height.value = fields.height;
    const area = $("[data-megapixels]");
    area.textContent = megapixels(fields.width,fields.height);
    area.title = (fields.width * fields.height).toLocaleString("en-US")+" pixels";
    const shape = frameShape(fields.width,fields.height);
    if (!shape.standard) remembered = {width:fields.width,height:fields.height};
    custom.hidden = !remembered;
    custom.textContent = !shape.standard ? shape.label : remembered ? "Custom · "+remembered.width+" × "+remembered.height : "";
    select.value = shape.standard ? shape.preset : "custom";
    select.title = "Pixels: "+shape.exact+" · Writer: "+shape.preset+". Presets keep the longer side.";
  }
  return {render,reset(){ edited = false; remembered = null; }};
}

function mount(node,host) {
  const {icon} = host;
  const studio = host.models;
  const root = document.createElement("div");
  root.className = "h3ps-root h3wn"; root.tabIndex = 0;
  root.innerHTML = markup(icon);
  const $ = sel => root.querySelector(sel);
  const prompt = $("[data-prompt]"), brief = $("[data-brief]"), mirror = $(".h3wn-mirror");
  const button = $("[data-generate]"), model = $("[data-open-settings]"), note = $(".h3wn-note");
  const regenerate = $("[data-regenerate]");
  const graphValues = () => Object.fromEntries(["brief","prompt_text","width","height"].map(k => [k,value(node,k)]));
  // Only an opaque revision travels in the execution prompt. Never put the
  // shared Writer instructions into widget values, node properties or PNGs.
  let submitted, responseProfile;
  const profiles = () => loadCustomSystemPrompts(localStorage);
  const profileContent = s => activeInstructions(s,profiles()).content;
  async function snapshotInstructions(s) {
    const saved = profiles();
    const data = await executionState(s,saved,payload=>writerNodeRequest("instructions",payload));
    return {data,content:activeInstructions(s,saved).content};
  }
  function sameOrigin(data) {
    const origin = data?.h3_origin;
    if (!origin || ["brief","width","height"].some((k,i)=>value(node,k)!==origin[i+1])) return false;
    const raw = value(node,"media_state");
    return raw === origin[0] || (raw === submitted?.raw && JSON.stringify(submitted.data) === origin[0]
      && profileContent(state()) === submitted.content);
  }
  const authorInputs = s => JSON.stringify([s.items,s.instructions,s.generation,s.seconds,s.seed]);
  for (const name of ["media_state","brief","prompt_text","width","height"]) {
    const w = field(node,name);
    if (!w) continue;
    w.hidden = true; w.type = "hidden"; w.options = {...w.options,hidden:true};
    w.computeSize = () => [0,-4]; w.draw = () => {};
    if (w.element) w.element.hidden = true;
    if (name === "media_state") w.serializeValue = async () => {
      const current = readState(node);
      if (pending || current.pending) throw Error("H3 Prompt Writer: wait for media to finish saving, then Run again.");
      const raw = w.value;
      if (current.prompt_mode !== "auto" || !current.generation) return raw;
      await mediaSettled();
      if (dead || w.value !== raw) throw Error("H3 Prompt Writer changed. Run again to queue the latest inputs.");
      if (current.system_source !== "writer") return raw;
      const snapshot = await snapshotInstructions(current);
      if (dead || w.value !== raw || profileContent(current) !== snapshot.content)
        throw Error("H3 Prompt Writer changed. Run again to queue the latest inputs.");
      submitted = {raw, ...snapshot};
      return JSON.stringify(snapshot.data);
    };
  }
  let dead = false, operation = null, picker, message = "", noticeTimer, revision = 0, pending = null;
  let statusOnly = false;
  // Comfy compares serialized widget strings when recording history. Use the
  // same defaults on creation and restore so Undo does not create a new edit.
  function normalizeState() {
    const current = readState(node);
    if (!current.invalid) field(node,"media_state").value = JSON.stringify(current);
    return current;
  }
  normalizeState();
  const widget = node.addDOMWidget("h3_writer","h3_writer",root,{
    serialize:false, hideOnZoom:false, getMinHeight:() => 474,
  });
  widget.serialize = false;
  node.widgets_start_y = 0;
  // Measure untransformed CSS pixels, never the zoomed canvas bounding box.
  // Keep the user's extra height, and give back only space we added ourselves.
  const stack = $(".h3wn-stack"), output = $(".h3wn-text");
  let minimum = 500, automatic, extra = 0;
  const briefSize = bindEditorSize(node,brief,$("[data-brief-grip]"),"brief",fit);
  const promptSize = bindEditorSize(node,prompt,$("[data-prompt-grip]"),"prompt",fit);
  function fit(targetHeight) {
    if (dead) return;
    // Restore the saved row count before the host attaches the DOM widget.
    // Otherwise its first measurement sees the automatic cap, not the saved size.
    briefSize.sync();
    promptSize.sync();
    if (node.flags?.collapsed || !stack.offsetHeight || !root.clientWidth) return;
    const css = getComputedStyle(root);
    const padding = parseFloat(css.paddingTop) + parseFloat(css.paddingBottom);
    const promptMin = parseFloat(getComputedStyle(output).minHeight);
    // The host gives the DOM widget a 10 px inset above and below.
    const needed = Math.ceil(20 + padding + stack.offsetHeight + parseFloat(css.rowGap) + promptMin + 1);
    if (!Number.isFinite(needed)) return;
    const current = node.size[1];
    // Preserve the height the user added to Output prompt when the brief
    // grows, even after reopening a graph at its previously saved size.
    if (targetHeight != null) extra = Math.max(0,targetHeight - needed);
    else if (current !== automatic) extra = Math.max(0,current - (automatic == null ? needed : minimum));
    minimum = needed;
    automatic = minimum + extra;
    if (current !== automatic) node.setSize([node.size[0],automatic]);
  }
  const observer = new ResizeObserver(() => { fit(); syncMirror(); });
  observer.observe(stack);
  observer.observe(output);
  function layout() {
    if (node.size[0] < minWidth) node.size[0] = minWidth;
    widget.width = node.size[0]-PORT_RAIL;
    // The old layout can still require four rows while the user is making
    // room for one. Keep the requested height until the new width is measured.
    if (node.size[1] < minimum) {
      extra = 0;
      automatic = minimum;
      node.size[1] = minimum;
    }
    node.setDirtyCanvas?.(true,true);
  }
  const compute = node.computeSize, resized = node.onResize;
  node.computeSize = function(...args) {
    const [w,h] = compute.apply(this,args);
    return [Math.max(minWidth,w),Math.max(minimum,h)];
  };
  node.onResize = function(...args) { const result = resized?.apply(this,args); layout(); return result; };
  node.setSize(DEFAULT_SIZE.slice()); layout();

  const state = () => pending ? {...readState(node),pending:true} : readState(node);
  function notify(text,timeout=0,info=false) {
    statusOnly = info;
    clearTimeout(noticeTimer); message = text; draw();
    if (timeout) noticeTimer = setTimeout(() => { message = ""; draw(); },timeout);
  }
  let captureTimer;
  function capture(typing=false) {
    clearTimeout(captureTimer);
    captureTimer = setTimeout(() => { if (!dead) host.capture?.(node); },typing ? 250 : 0);
  }
  function change(values,settings,properties) {
    if (dead) return;
    if (settings) {
      if (pending?.guarded) { settings = {...settings}; delete settings.pending; }
      values.media_state = JSON.stringify(settings.seconds > MAX_VIDEO_SECONDS
        ? {...settings,seconds:MAX_VIDEO_SECONDS} : settings);
    }
    if (!properties && Object.keys(values).every(key => value(node,key) === values[key])) return;
    node.graph?.beforeChange?.();
    clearPanel.hidden = true;
    if (lastResult(node,state()) && (("brief" in values && values.brief !== value(node,"brief")) ||
        ("width" in values && values.width !== value(node,"width")) ||
        ("height" in values && values.height !== value(node,"height")) ||
        (settings && authorInputs(state()) !== authorInputs(settings)))) node.properties.h3_result_stale = true;
    // Retain legacy backups until the corresponding manual text changes.
    if (("prompt_text" in values && values.prompt_text !== value(node,"prompt_text")) ||
        (properties && "h3_generated_prompt" in properties)) delete node.properties.h3_restore_edits;
    if (properties) for (const [k,v] of Object.entries(properties)) {
      if (v === undefined) delete node.properties[k];
      else node.properties[k] = v;
    }
    for (const [key,newValue] of Object.entries(values)) field(node,key).value = newValue;
    revision++; running = false; message = ""; statusOnly = false;
    node.graph?.afterChange?.();
    node.setDirtyCanvas?.(true,true);
    draw();
    capture(!properties && ("brief" in values || "prompt_text" in values));
  }
  function commit(items, extra={}) {
    const s = state();
    const next = references(items);
    const remapped = remapText(s.items,next,{brief:value(node,"brief"),prompt_text:value(node,"prompt_text")});
    const props = remapText(s.items,next,{h3_auto_prompt:node.properties.h3_auto_prompt,
      h3_generated_prompt:node.properties.h3_generated_prompt,
      h3_restore_edits:node.properties.h3_restore_edits,
      h3_manual_backup:node.properties.h3_manual_backup});
    if (s.prompt_mode === "last") s.last_prompt = props.h3_auto_prompt =
      remapText(s.items,next,{text:s.last_prompt}).text;
    const previous = previousDraft(node);
    if (previous) props.h3_replaced_prompt = remapText(s.items,next,previous);
    delete s.pending;
    change({...remapped,...extra},{...s,items:next},props);
  }
  // Keep the previous references until the batch is durable. On hosts that
  // save synchronously, preserve an explicit recovery marker, never blob URLs.
  function markPending(on) {
    // Do not insert transient flags into Comfy's text / canvas Undo history.
    if (pending?.guarded) return;
    const s = state();
    if (on) s.pending = true; else delete s.pending;
    field(node,"media_state").value = JSON.stringify(s);
  }
  function cancelImport() {
    pending?.finish(false);
    pending = null;
    gallery.resetImports();
  }
  async function save(task,propagate=false) {
    if (dead) return;
    if (state().pending || operation) return notify("Finish the current operation before adding media.");
    const ticket = pending = host.beginImport();
    let ok = false;
    message = "";
    markPending(true);
    try {
      const result = task();
      draw();
      const {items,error} = await result;
      if (dead || ticket !== pending || !ticket.current()) return;
      markPending(false);
      pending = null;
      if (items) commit(items);
      if (error) return notify(error);
      ok = true;
    } catch (error) {
      if (!dead && (ticket === pending || pending == null)) {
        markPending(false);
        pending = null;
        notify(error.message);
      }
      if (propagate) throw error;
    } finally {
      ticket.finish(ok);
    }
  }

  const gallery = bindGallery({root, grid:$("[data-grid]"), icon, assetGrid:host.assetGrid,
    getState:state,commit,save,refresh:draw,notify,prompt,brief});
  function syncMirror() {
    if (mirror.dataset.ready !== "yes" || mirror.textContent !== prompt.value) {
      mirror.innerHTML = promptHighlightMarkup(prompt.value);
      mirror.dataset.ready = "yes";
    }
    mirror.hidden = !prompt.value || document.activeElement === prompt;
    mirror.style.right = Math.max(0,prompt.offsetWidth - prompt.clientWidth - 2)+"px";
    mirror.scrollTop = prompt.scrollTop;
  }
  const scene = bindScene($,state,graphValues,change);
  const instructions = bindInstructions($(".h3wn-brief .h3wn-head"), profile => {
    if (!operation && !recovering()) change({},{...state(),instructions:profile});
  });
  const mediaHint = bindHint($("[data-media-hint]"),icon,"Check media and prompt tags");
  const instructionHint = bindHint($(".h3wn-instructions"),icon,"Check instructions", $(".h3wn-instruction-warning"));
  const recovering = () => !pending && state().pending;
  const sourceActions = {
    select(mode) {
      const s = state();
      if (recovering() || operation || mode === s.prompt_mode) return;
      const next = withSource(s,mode,lastResult(node,s),mode === "auto" ? createSessionId() : null);
      if (next) { change({},next); prompt.scrollTop = 0; }
    },
    copy(confirmed) {
      const s = state();
      if (recovering() || operation) return;
      if (confirmed && (confirmed.mode !== s.prompt_mode || confirmed.mine !== value(node,"prompt_text") ||
          confirmed.result !== lastResult(node,s))) return;
      const copy = editableCopy(node,s,confirmed);
      if (!copy) return;
      change({prompt_text:copy.text},withSource(s,"manual"),copy.props);
      prompt.scrollTop = 0;
      prompt.focus({preventScroll:true});
    },
    restore() {
      const s = state(), swap = exchangeDraft(node);
      if (operation || recovering() || s.prompt_mode !== "manual" || !swap) return;
      change({prompt_text:swap.text},null,swap.props);
      prompt.scrollTop = 0;
    },
  };
  const chooser = bindPromptSources($("[data-source-picker]"),node,icon,sourceActions);
  const clearPanel = $("[data-confirm-clear]"), clear = $("[data-clear-text]");
  clear.onclick = () => {
    clearPanel.hidden = false; draw();
    $("[data-cancel-clear]").focus({preventScroll:true});
  };
  $("[data-cancel-clear]").onclick = () => {
    clearPanel.hidden = true; draw(); clear.focus({preventScroll:true});
  };
  clearPanel.onkeydown = e => { if (e.key === "Escape") $("[data-cancel-clear]").click(); };
  $("[data-accept-clear]").onclick = () => {
    if (operation || recovering()) return;
    const blank = clearText(state());
    submitted = responseProfile = undefined;
    change({brief:"",prompt_text:""},blank.state,blank.properties);
    brief.focus({preventScroll:true});
  };
  let running = false;
  function draw() {
    if (dead) return;
    const s = state(), auto = s.prompt_mode === "auto", config = s.generation, fields = graphValues();
    root.dataset.theme = studio.theme; root.dataset.interfaceSize = studio.interfaceSize;
    root.dataset.pending = String(!!s.pending);
    root.dataset.auto = String(auto);
    const projected = gallery.draw();
    $("[data-recover]").hidden = !s.pending || s.invalid || !!pending;
    $("[data-count]").textContent = projected.length+" / "+MEDIA_TOTAL;
    const blocked = !!operation || (!pending && !!s.pending);
    const plan = instructions.draw({...s,items:projected},blocked);
    instructionHint(plan.warning);
    if (plan.warning) $("[data-instructions][aria-pressed=true]").title = plan.warning;
    scene.render();
    if (brief.value !== fields.brief) brief.value = fields.brief;
    const result = lastResult(node,s), text = shownPrompt(node,s);
    const stale = result && (node.properties.h3_result_stale ||
      (responseProfile && responseProfile.content !== profileContent(s)));
    $("[data-output-title]").textContent = auto && stale ? "Previous result" : "Prompt on Run";
    if (prompt.value !== text) prompt.value = text;
    prompt.readOnly = s.prompt_mode !== "manual";
    prompt.placeholder = auto ? "Run the workflow to see the generated prompt here." :
      prompt.readOnly ? "No result saved. Generate a prompt or choose My prompt." :
      "Write or paste the prompt to send on Run…";
    chooser.draw(s,blocked);
    regenerate.parentElement.hidden = !auto;
    regenerate.checked = s.regenerate_each_run;
    regenerate.disabled = blocked || running;
    $("[data-copy]").disabled = !text;
    const selected = studio.find(config?.key);
    const unavailable = config && !studio.preferencesRestoring && (selected ? !selected.runtime_ready : config.family === "gguf");
    const reconnect = !selected && !studio.preferencesRestoring && config?.family !== "gguf";
    $("[data-active-model-name]").textContent = config?.name || "Choose prompt model";
    const source = config?.family === "gguf" ? "GGUF" : config?.provider;
    $("[data-active-model-source]").textContent = unavailable ? "Unavailable" : source || "";
    $("[data-active-model-source]").hidden = !config;
    $("[data-active-model-icon]").dataset.providerIcon = providerIcon(config?.family,config?.provider);
    $("[data-active-runtime-summary]").hidden = true;
    model.title = config ? (unavailable ? "Model unavailable. Reconnect or choose another model. " :
      reconnect ? "Saved selection. Reconnect if this provider session has expired. " : "")+config.provider+" · "+config.name : "Choose a prompt model";
    button.hidden = auto;
    button.textContent = operation ? "Cancel" : "Generate now";
    button.classList.toggle("is-cancel",!!operation);
    button.title = pending ? "Wait for media to finish importing." : operation ? "Cancel only this request." : "Write a new Last result now. My prompt stays unchanged. This does not run the workflow.";
    button.disabled = !!s.pending || (!operation && !!plan.warning);
    if (!operation && plan.warning) button.title = plan.warning;
    model.disabled = blocked;
    if (model.disabled) clearPanel.hidden = true;
    clear.hidden = model.disabled || !clearPanel.hidden || !(brief.value || fields.prompt_text || result || previousDraft(node));
    const warning = directWarning(node,projected);
    const missing = /<Missing (Picture|Video|Audio) \d+>/.test(brief.value+" "+prompt.value);
    mediaHint([warning,missing && "Replace or remove missing tags before using this text."].filter(Boolean).join(" "));
    note.textContent = pending && message ? message :
      s.invalid ? "Unsupported Writer data. Open with the original extension." :
      !pending && s.pending ? "Upload was unfinished. Use saved media to keep the previous files, then re-add the upload." :
      message || (operation ? "Generating prompt…" : "") ||
      (s.prompt_mode === "last" ? (stale ? "Inputs changed. Run still sends this saved result." : result ? "Run uses this saved result without calling a model." :
        "No saved result. Choose My prompt or generate a new result.") :
      !auto ? "Run sends your text. Generate now keeps it intact." :
      plan.warning ? "" :
      running ? "Writing from the queued brief…" :
      !config ? "Choose a prompt model to write from the brief on Run." :
      !brief.value.trim() ? "Add a creative brief to generate a prompt on Run." :
      stale ? "Inputs changed. Run uses the updated brief and settings." :
      s.regenerate_each_run ? "Each queued item requests a new prompt." :
      result ? "Run can reuse the result if inputs stay the same." :
      "Run writes from your brief. My prompt stays separate.");
    note.hidden = !note.textContent || !clearPanel.hidden;
    note.classList.toggle("is-error",!!(s.invalid || (!pending && s.pending) || (message && !statusOnly)));
    // A style or draft change can land between the host's layout and its
    // next paint. Fit now too, not only on the next ResizeObserver delivery.
    fit();
    syncMirror();
  }

  model.setAttribute("aria-haspopup","dialog");
  function chooseModel(initialFamily = "") {
    if (dead || !model.isConnected || model.disabled) return;
    if (model.getAttribute("aria-expanded") === "true") return picker.close();
    const apply = generation => {
      if (!generation || dead || operation || recovering()) return;
      if (JSON.stringify(generation) !== JSON.stringify(state().generation)) change({}, {...state(),generation});
    };
    picker = openPicker({trigger:model,studio,current:state().generation,visual:nodeInstructions(state()).mode !== "T2VA",
      icon,modelForm,apply,initialFamily,choose:selected => apply(studio.config(state().generation,selected)),
      openSettings:family => host.openProviderSettings(family, chooseModel)});
  }
  model.onclick = () => chooseModel();
  regenerate.onchange = () => {
    const s = state();
    if (s.prompt_mode !== "auto" || recovering() || running) return draw();
    // Changing the policy does not submit work. A result already in flight
    // belongs to the old selection, even if the user toggles twice.
    change({},{...s,regenerate_each_run:regenerate.checked,run_key:createSessionId()});
  };
  $("[data-copy]").onclick = async () => {
    try { await navigator.clipboard.writeText(prompt.value); notify("Prompt copied.",1600,true); }
    catch { prompt.focus(); prompt.select(); }
  };
  brief.oninput = () => change({brief:brief.value});
  prompt.oninput = () => { if (!prompt.readOnly) change({prompt_text:prompt.value}); };
  prompt.onfocus = prompt.onblur = prompt.onscroll = syncMirror;
  function cancel() {
    if (!operation) return;
    operation.cancelled = true;
    writerNodeRequest("cancel",{operation:operation.id}).catch(() => {});
  }
  button.onclick = async () => {
    if (operation) { cancel(); return notify("Cancelling…",0,true); }
    const s = state();
    if (s.prompt_mode === "auto" || s.pending) return;
    const {warning} = nodeInstructions(s);
    if (warning) return notify(warning);
    if (!s.generation) return model.click();
    if (!brief.value.trim()) { brief.focus(); return notify("Add a creative brief to generate a prompt."); }
    const job = operation = {id:createSessionId(),revision};
    message = ""; statusOnly = false; draw();
    try {
      await host.prepare(s.generation,() => !job.cancelled && !dead && job.revision === revision);
      await mediaSettled();
      if (job.cancelled || dead || job.revision !== revision) return;
      const snapshot = await snapshotInstructions(s);
      if (job.cancelled || dead || job.revision !== revision) return;
      const result = await host.track(writerNodeRequest("generate",{
        operation:job.id,state:{...snapshot.data,seed:newSeed()},brief:brief.value,width:value(node,"width"),height:value(node,"height"),
      }));
      if (!job.cancelled && !dead && job.revision === revision && profileContent(s) === snapshot.content) {
        if (typeof result.prompt !== "string" || !result.prompt.trim()) throw Error("The model returned no text.");
        const pinned = s.prompt_mode === "last";
        responseProfile = {content:snapshot.content};
        change({},pinned ? withSource(s,"last",result.prompt) : null,
          {h3_auto_prompt:result.prompt,h3_result_stale:undefined});
        if (pinned) prompt.scrollTop = 0;
        else notify("Ready in Last result. Run still sends My prompt.",5200,true);
      } else message = "Draft changed. The previous request was discarded.";
    } catch (error) { message = error.message; }
    finally { if (job.cancelled) message = "Cancelled. Your prompt is unchanged."; operation = null; draw(); }
  };
  root.addEventListener("keydown",event => {
    // A grip edits the graph, not textarea content. Let ComfyUI undo its drag.
    if (event.target.matches(".h3wn-grip") && (event.ctrlKey || event.metaKey) && /^[zy]$/i.test(event.key)) return;
    if ((event.ctrlKey || event.metaKey) && event.code === "KeyS") return;
    if (event.target !== root) event.stopPropagation();
  });
  root.addEventListener("wheel",event => {
    const target = event.target;
    // Keep graph zoom available over a long brief until the user edits it.
    if (!event.ctrlKey && !event.metaKey && target.matches("textarea:focus") &&
        target.scrollHeight > target.clientHeight + 1) return event.stopPropagation();
    // In ComfyUI the DOM widget sits beside the canvas rather than inside
    // it. Bubbling alone misses LiteGraph's own wheel handler and settings.
    const container = root.closest(".graph-canvas-container");
    const canvas = node.graph?.list_of_graphcanvas?.find(view =>
      view.canvas?.isConnected && (!container || container.contains(view.canvas)))?.canvas;
    if (!canvas || event.defaultPrevented || canvas.contains(root)) return;
    event.stopPropagation();
    if (!canvas.dispatchEvent(new WheelEvent("wheel",event))) event.preventDefault();
  },{passive:false});
  root.addEventListener("pointerdown",e => { if (e.target.closest("button,input,textarea,select,[data-asset-id]")) e.stopPropagation(); });

  $("[data-recover]").onclick = () => {
    const s = state();
    if (pending || s.invalid || !s.pending) return;
    delete s.pending;
    change({},s);
    notify("Previous files restored. Re-add any unfinished uploads.",5000);
  };
  // Match a card to its native output without changing the saved slot data.
  let highlighted, accent;
  function highlight(el) {
    const card = el?.closest?.("[data-port]");
    if (card?.dataset.port === highlighted) return;
    highlighted = card?.dataset.port;
    if (card) accent = getComputedStyle(card.querySelector("[data-media-tag]")).color;
    node.setDirtyCanvas?.(true);
  }
  for (const type of ["pointerover","focusin"]) root.addEventListener(type,event => highlight(event.target));
  for (const type of ["pointerleave","focusout"]) root.addEventListener(type,event => highlight(event.relatedTarget));
  const foreground = node.onDrawForeground;
  node.onDrawForeground = function(ctx,...args) {
    foreground?.call(this,ctx,...args);
    if (!highlighted || node.flags?.collapsed) return;
    const index = node.outputs.findIndex(slot=>slot.name === highlighted);
    if (index < 0) return;
    const [x,y] = node.getConnectionPos(false,index);
    ctx.save(); ctx.strokeStyle = accent; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x-node.pos[0],y-node.pos[1],8,0,Math.PI*2); ctx.stroke();
    ctx.restore();
  };
  const connected = node.onConnectionsChange;
  node.onConnectionsChange = function(...args) {
    const result = connected?.apply(this,args);
    queueMicrotask(draw);
    return result;
  };
  // Running/error indicators are transient; only a nonempty answer for this
  // exact activation and input snapshot can update the saved model result.
  const events = new AbortController();
  const listen = (event,fn) => api.addEventListener(event,fn,{signal:events.signal});
  window.addEventListener("storage",e=>{ if (e.key === SYSTEM_PROMPT_STORAGE_KEY) draw(); },{signal:events.signal});
  listen("executing",({detail}) => {
    if (dead || String(detail?.node ?? detail) !== String(node.id) || state().prompt_mode !== "auto") return;
    running = true; message = ""; draw();
  });
  const failed = ({detail,type}) => {
    if (dead || !running || (detail?.node_id != null && String(detail.node_id) !== String(node.id))) return;
    running = false;
    const reason = type !== "execution_error" ? "Generation interrupted." :
      detail?.exception_message?.startsWith("Choose a prompt model") && !state().generation
        ? "Choose a prompt model before running." : "Generation failed.";
    notify(reason +
      (lastResult(node,state()) ? " The last result is unchanged." : " No prompt was saved."));
  };
  listen("execution_error",failed);
  listen("execution_interrupted",failed);
  const executed = node.onExecuted;
  node.onExecuted = function(data) {
    const response = executed?.call(this,data);
    if (dead) return response;
    running = false;
    if (state().prompt_mode === "auto" && sameOrigin(data)) {
      const answer = data.h3_prompt?.[0];
      if (typeof answer === "string" && answer.trim()) {
        node.properties.h3_auto_prompt = answer;
        delete node.properties.h3_result_stale;
        responseProfile = {content:profileContent(state())};
        clearPanel.hidden = true;
        message = "";
        capture();
      }
    }
    draw();
    return response;
  };
  const configure = node.onConfigure;
  node.onConfigure = function(...args) {
    cancelImport();
    const result = configure?.apply(this,args);
    const s = normalizeState();
    submitted = responseProfile = undefined;
    clearPanel.hidden = true;
    if (s.generation) studio.discover().catch(()=>{});
    if (!s.invalid) {
      // A legacy one-shot keeps its selected seed, never a recurring request.
      delete node.properties.h3_reroll;
      // Old inline results were stored as h3_generated_prompt, not a Run preview.
      const answer = lastResult(node,s);
      if (answer) node.properties.h3_auto_prompt = answer;
    }
    if (node.properties.h3_tray_layout) {
      message = "Imported earlier Writer draft. Choose a model before generating.";
      delete node.properties.h3_tray_layout; node.setSize(DEFAULT_SIZE.slice());
    }
    if (!node.outputs.some(o => o.name === "length")) node.addOutput("length","INT");
    automatic = undefined; extra = 0;
    revision++; scene.reset(); layout(); draw();
    return result;
  };
  const removed = node.onRemoved;
  node.onRemoved = function(...args) {
    dead = true; cancelImport(); clearTimeout(captureTimer); events.abort(); observer.disconnect(); clearTimeout(noticeTimer); cancel(); picker?.close(false); gallery.destroy();
    host.remove(node); root.remove();
    return removed?.apply(this,args);
  };
  host.register(node,{change,notify,refresh(){picker?.render();layout();draw();}});
  draw();
}
