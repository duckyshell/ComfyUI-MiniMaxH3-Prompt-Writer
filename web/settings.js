export function directMemoryHint({ contextProfile, contextTokens, kvCache, thinking }, model) {
  const hint = model?.memory_hint;
  if (!hint || model.family !== "gguf") return "";
  const auto = contextProfile === "auto";
  const profiles = model.context_profiles;
  const recommended = !profiles || profiles.includes(model.recommended_context) ? model.recommended_context : profiles[0];
  const tier = auto ? recommended : contextProfile;
  const tokens = tier === "custom" ? contextTokens : { low: 8, standard: 16, extended: 24, large: 32, maximum: 48 }[tier] * 1024;
  if (!Number.isInteger(tokens) || tokens < 1024) return "";
  const size = auto && thinking ? Math.max(tokens, 16384) : tokens;
  if (model.native_context_tokens && size > model.native_context_tokens) return "";
  const bytes = hint.weights + hint.projector + hint.bytes_per_token?.[kvCache === "f16" ? "f16" : "q8"] * size;
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const components = hint.projector ? "Weights, vision and KV" : "Weights and KV";
  const context = size % 1024 ? size.toLocaleString() : size / 1024 + "K";
  return components + " ≈ " + (bytes / 2**30).toFixed(1) + " GiB at " + context + ". Runtime overhead varies.";
}

export function generateModelSummaryMarkup(icon) {
  return `
    <button class="h3ps-active-model" type="button" title="Open model settings" data-open-settings>
      <span class="h3ps-active-model-icon h3ps-provider-icon" data-active-model-icon data-provider-icon="direct" aria-hidden="true"></span>
      <span><small data-active-model-source>Prompt model</small><strong data-active-model-name>Scanning models…</strong></span>
      <em data-active-runtime-summary>Runtime · Auto</em>
      ${icon("chevron", 14)}
    </button>`;
}

const pages = {
  ollama: "Ollama", direct: "Direct GGUF", external: "External llama.cpp", api: "API providers",
  prompts: "System prompts", preferences: "Preferences", storage: "Local data",
};

export function settingsProviderFor(model) {
  return model?.family === "gguf" ? "direct" : model?.family;
}

// This is view state. Visiting a Writer page must never change the generation provider.
export function syncSettingsNavigation(studio) {
  const {root, selectedModel:model, settingsProvider} = studio;
  const page = studio.settingsPane || settingsProvider;
  root.querySelectorAll("[data-settings-page]").forEach(panel => {
    panel.hidden = panel.dataset.settingsPage !== (studio.settingsPane || "providers");
  });
  root.querySelectorAll("[data-settings-tab]").forEach(button => {
    const selected = (button.dataset.providerOption || button.dataset.settingsTab) === page;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-selected", String(selected));
  });
  const provider = settingsProviderFor(model);
  const switcher = root.querySelector("[data-settings-jump]");
  switcher.value = page;
  const active = root.querySelector("[data-active-provider]");
  active.dataset.activeProvider = provider || settingsProvider;
  active.querySelector("strong").textContent = model?.name?.split("/").pop() || "No model selected";
  active.querySelector("small").textContent = pages[provider] || "Set up a provider";
  active.querySelector("[data-provider-icon]").dataset.providerIcon = provider || settingsProvider;
  active.title = model?.name || "Choose a provider";
  const label = root.querySelector("[data-settings-model-state]");
  const unavailable = model && (!model.runtime_ready || model.model_ready === false
    || (provider === "direct" && ["missing","broken"].includes(studio.ggufRuntimeDiagnostics?.onboarding?.state))
    || (provider === "ollama" && studio.ollamaStatus?.state !== "ready"));
  label.textContent = unavailable ? "Needs attention" : "Active model";
  label.dataset.tone = !model ? "idle" : unavailable ? "warn" : "ready";
}

export function bindSettingsNavigation(root, visit) {
  const tabs = Array.from(root.querySelectorAll("[data-settings-tab]"));
  for (const [index, button] of tabs.entries()) {
    button.addEventListener("click", () => visit(button.dataset.providerOption || button.dataset.settingsTab));
    button.addEventListener("keydown", event => {
      const next = { ArrowDown:index + 1, ArrowUp:index - 1, Home:0, End:tabs.length - 1 }[event.key];
      if (!Number.isInteger(next)) return;
      event.preventDefault();
      tabs[(next + tabs.length) % tabs.length].focus();
    });
  }
  root.querySelector("[data-settings-jump]").addEventListener("change", event => visit(event.target.value));
  root.querySelector("[data-active-provider]").addEventListener("click", event => visit(event.currentTarget.dataset.activeProvider));
}

function settingsRail(icon) {
  return `
    <aside class="h3ps-settings-rail">
      <nav role="tablist" aria-label="Settings" aria-orientation="vertical">
        <div class="h3ps-rail-label">Providers</div>
        ${["ollama","direct","external","api"].map(key => `
          <button type="button" role="tab" data-settings-tab data-provider-option="${key}" aria-selected="${key === "ollama"}">
            <span class="h3ps-provider-icon" data-provider-icon="${key}" aria-hidden="true"></span><strong>${pages[key]}</strong>
          </button>`).join("")}
        <div class="h3ps-rail-label">Writer</div>
        <button type="button" role="tab" data-settings-tab="prompts" aria-selected="false">${icon("prompts",17)}<strong>System prompts</strong><small data-settings-prompt-count></small></button>
        <button type="button" role="tab" data-settings-tab="preferences" aria-selected="false">${icon("preferences",17)}<strong>Preferences</strong></button>
        <button type="button" role="tab" data-settings-tab="storage" aria-selected="false">${icon("storage",17)}<strong>Local data</strong><small data-settings-bytes></small></button>
      </nav>
      <select aria-label="Settings section" data-settings-jump>${Object.entries(pages).map(([id,label]) => `<option value="${id}">${label}</option>`).join("")}</select>
      <div class="h3ps-settings-active">
        <span class="h3ps-settings-state" data-settings-model-state>Active model</span>
        <button type="button" data-active-provider>
          <span class="h3ps-provider-icon" data-provider-icon="ollama" aria-hidden="true"></span>
          <span><strong></strong><small></small></span>${icon("chevron",14)}
        </button>
      </div>
    </aside>`;
}

export function setupArt(type){
 return `<span class="h3ps-setup-art"><svg aria-hidden="true" viewBox="0 0 84 80" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round">
 <circle cx="42" cy="40" r="37" stroke-dasharray="1 5" opacity=".3"/>
 ${type==='disconnected'?`<g transform="rotate(-35 42 40)"><path d="M2 40H16M68 40H82M28 34H36M28 46H36M50 32V48" stroke-width="3"/><path d="M15 33Q15 28 20 28H28V52H20Q15 52 15 47Z M50 28H62Q68 28 68 35V45Q68 52 62 52H50Z" fill="currentColor" fill-opacity=".12"/><path d="M42 20V25M42 55V60M30 19L34 23M54 19L50 23" stroke="var(--h3ps-warning)" stroke-width="2"/></g>`:
 type==='folder'?`<path d="M12 56V23Q12 18 17 18H34L42 25H66Q71 25 71 30V56Z" fill="currentColor" fill-opacity=".15"/><rect x="25" y="12" width="32" height="43" rx="3" transform="rotate(10 25 12)" fill="var(--h3ps-surface-2)"/><path d="M28 22L48 25M27 27L44 30" opacity=".6"/><path d="M11 39Q10 35 15 35H70Q75 35 74 40L70 61Q69 65 65 65H19Q15 65 14 61Z" fill="var(--h3ps-surface-2)"/><path d="M11 39Q10 35 15 35H70Q75 35 74 40L70 61Q69 65 65 65H19Q15 65 14 61Z" fill="currentColor" fill-opacity=".18"/><path d="M36 50H48M42 44V56"/>`:
 `<path d="M13 50L42 35L71 50L42 66Z M13 50V56L42 72L71 56V50M42 66V72" fill="currentColor" fill-opacity=".12"/><path d="M13 37L42 22L71 37L42 53Z M13 37V43L42 59L71 43V37M42 53V59" fill="var(--h3ps-surface-2)"/><path d="M13 37L42 22L71 37L42 53Z" fill="currentColor" fill-opacity=".21"/><path d="M42 9V35M33 26L42 35L51 26" stroke-width="3"/>`}
 </svg></span>`;
}

export function modelGlyph(provider) {
  const u = "h3ps-layers-" + provider;
  const [p,q,r,t] = provider === "ollama"
    ? ["#dcceff","#b299ff","#7764de","#5741a7"]
    : ["#c2eaff","#679fff","#4f5bcc","#32478b"];
 return `<span class="h3ps-model-glyph"><svg style="stroke:none" aria-hidden="true" viewBox="0 0 58 58" fill="none">
 <defs>
 <linearGradient id="${u}a" x1="0%" y1="0%" x2="95%" y2="100%"><stop stop-color="${p}"/><stop offset="1" stop-color="${q}"/></linearGradient>
 <linearGradient id="${u}b" x1="0%" y1="40%" x2="100%" y2="70%"><stop stop-color="${q}"/><stop offset="1" stop-color="${r}"/></linearGradient>
 <linearGradient id="${u}c" x1="20%" y1="100%" x2="95%" y2="0%"><stop stop-color="${t}"/><stop offset="1" stop-color="${r}"/></linearGradient>
 </defs>${[17,8,0].map((o,j)=>`<g transform="translate(0 ${o})">
 <path d="M4 17Q2 15 6 13L25 3Q29 .6 33 3L52 13Q56 15 54 17V21Q54 23 50 25L33 34Q29 36 25 34L7 25Q4 23 4 21Z" fill="url(#${u}c)"/>
 <path d="M4 16L29 28V35Q27 35 25 34L7 25Q4 23 4 21Z" fill="url(#${u}b)"/>
 <path d="M6 13L25 3Q29 .6 33 3L52 13Q57 15.5 52 18L33 28Q29 30 25 28L6 18Q1 15.5 6 13Z" fill="url(#${u}${j===2?'a':'b'})" stroke="${p}" stroke-opacity=".5" stroke-width=".55"/>
 </g>`).join('')}
 <path d="M14 15.4L29 7.5L44 15.4L29 23.3Z" stroke="#fff" stroke-opacity=".65" stroke-width=".9"/>
 <path d="M21 15.4L29 11.3L37 15.4L29 19.5Z" fill="#ffffffaa"/>
 </svg></span>`;
}

// Draft edits are never used for generation until explicitly saved.
const promptDrafts = new WeakMap();
export function promptEdits(overrides) {
  if (!promptDrafts.has(overrides)) promptDrafts.set(overrides, new Map());
  return promptDrafts.get(overrides);
}

function systemPromptPanel(profile, label, description, icon, hidden = false) {
  return `
    <div class="h3ps-system-prompt-panel" data-system-prompt-panel="${profile}" ${hidden ? "hidden" : ""}>
      <header class="h3ps-system-prompt-editor-heading">
        <span>${description}</span>
        <span class="h3ps-system-prompt-panel-status">${icon("check",13)}<em data-system-prompt-status="${profile}">Default</em></span>
      </header>
      <textarea aria-label="${label} system prompt" data-system-prompt="${profile}" maxlength="8000" spellcheck="true" disabled></textarea>
      <footer>
        <small data-system-prompt-count="${profile}">0 / 8,000</small>
        <button type="button" data-system-prompt-reset="${profile}" hidden>${icon("refresh",14)} Reset to default</button>
        <button type="button" data-system-prompt-cancel="${profile}" disabled>Cancel</button>
        <button type="button" data-system-prompt-save="${profile}" disabled>Save</button>
      </footer>
    </div>`;
}

function promptSettings(icon) {
  return `
    <section class="h3ps-system-prompt-card" data-settings-page="prompts" hidden>
      <header class="h3ps-settings-title"><strong>System prompts</strong>
        <small>Shared by all providers. Official MiniMax guides are applied separately.</small>
      </header>
      <div class="h3ps-profile-tabs" role="group" aria-label="Prompt profile">
        ${[["standard","Standard"],["reference","Reference"],["image","H3 Image"]].map(([key,label]) =>
          `<button type="button" data-system-prompt-profile="${key}" aria-pressed="${key === "standard"}">${label}</button>`).join("")}
      </div>
      <div data-system-prompt-editor>
        ${systemPromptPanel("standard", "Standard", "T2VA, I2VA, FL2VA and L2VA", icon)}
        ${systemPromptPanel("reference", "Reference", "Video with reference media", icon, true)}
        ${systemPromptPanel("image", "H3 Image", "Image generation and photo editing", icon, true)}
      </div>
      <div class="h3ps-draft-defaults-action" data-draft-defaults-action>
        <div><strong>Restore default drafts</strong><small>Only the current tab. Other tabs, media and saved entries are kept.</small></div>
        <button type="button" data-restore-default-drafts>${icon("refresh", 13)}<span data-restore-default-drafts-label>Restore default drafts</span></button>
      </div>
    </section>`;
}

export function settingsMarkup(icon) {
  return `
    <section class="h3ps-settings-view" data-settings-view hidden>
      ${settingsRail(icon)}
      <div class="h3ps-settings-scroll" data-settings-scroll>
      <div class="h3ps-settings-content">
      <div data-settings-page="providers">
        <section class="h3ps-provider-detail" data-provider-detail>
          <div class="h3ps-provider-panel" data-provider-panel="direct" hidden>
            <header class="h3ps-settings-section-heading h3ps-settings-title">
              <span><strong>Direct GGUF</strong> <em class="h3ps-settings-state" data-direct-state></em><small data-direct-description>Installed models</small></span>
              <button class="h3ps-secondary-button" type="button" data-model-refresh>${icon("refresh", 14)} Refresh</button>
            </header>
            <div data-direct-runtime-status></div>
            <div class="h3ps-model-subhead"><strong data-installed-model-heading>Prompt model</strong><div data-verified-models-slot></div></div>
            <div class="h3ps-installed-model-control h3ps-model-choice">
              ${modelGlyph("direct")}
              <span class="h3ps-choice-copy"><strong data-direct-name></strong><small data-direct-meta></small></span>
              <span class="h3ps-model-lifecycle" data-model-lifecycle hidden><em data-model-lifecycle-label>Model loaded</em></span>
              <span class="h3ps-choice-badge" data-direct-vision></span>${icon("swap",17)}
              <select data-installed-model aria-label="Installed model"><option>Scanning models…</option></select>
            </div>
            <div class="h3ps-direct-meta">
              <p class="h3ps-installed-model-source" data-model-source-label></p>
              <div data-model-scan-slot></div>
            </div>
            <div data-direct-model-status></div>
            <div data-direct-projector></div>
          </div>
          <div class="h3ps-provider-panel" data-provider-panel="external" hidden>
            <header class="h3ps-settings-title"><strong>External llama.cpp</strong><small>Use an existing local llama-server.</small></header>
            <div data-external-provider-control></div>
          </div>
          <div class="h3ps-provider-panel" data-provider-panel="ollama"><div data-ollama-provider-control></div></div>
          <div class="h3ps-provider-panel" data-provider-panel="api" hidden><div data-api-provider-control></div></div>
        </section>

        <section class="h3ps-runtime-settings">
          <div class="h3ps-model-subhead"><strong>Runtime</strong><button type="button" data-runtime-defaults hidden>${icon("refresh",13)} Reset to Auto</button></div>
          <div class="h3ps-runtime-settings-grid">
            <label class="h3ps-runtime-control" data-ollama-context hidden><span>Context window<small data-ollama-context-help>Leave blank for Auto.</small></span><span class="h3ps-runtime-custom"><input type="number" min="1024" step="1" inputmode="numeric" placeholder="Auto" data-ollama-context-input></span></label>
            <div class="h3ps-runtime-control"><span>Context window<small>Total tokens available for input and reply.</small></span><span class="h3ps-runtime-picker"><button type="button" aria-haspopup="true" aria-expanded="false" data-runtime-toggle="context"><b data-runtime-label="context">Auto</b>${icon("chevron", 12)}</button><span class="h3ps-runtime-menu" data-runtime-menu="context" hidden><button type="button" data-runtime-option="context" data-value="auto">Auto</button><button type="button" data-runtime-option="context" data-value="low">8K</button><button type="button" data-runtime-option="context" data-value="standard">16K</button><button type="button" data-runtime-option="context" data-value="extended">24K</button><button type="button" data-runtime-option="context" data-value="large">32K</button><button type="button" data-runtime-option="context" data-value="maximum">48K</button><button type="button" data-runtime-option="context" data-value="custom">Custom</button></span></span><label class="h3ps-runtime-custom" data-custom-context hidden><input type="number" min="1024" step="1" inputmode="numeric" placeholder="Enter tokens" data-custom-context-input><span>tokens</span></label></div>
          </div>
          <details class="h3ps-direct-advanced" data-direct-runtime-advanced>
            <summary><strong>Advanced<small data-advanced-description></small></strong><em data-direct-advanced-summary>Auto</em>${icon("chevron", 12)}</summary>
            <div class="h3ps-direct-advanced-body">
              <div class="h3ps-runtime-control"><span>KV cache<small>Q8 uses less memory than F16.</small></span><span class="h3ps-runtime-picker"><button type="button" aria-haspopup="true" aria-expanded="false" data-runtime-toggle="kv"><b data-runtime-label="kv">Auto</b>${icon("chevron", 12)}</button><span class="h3ps-runtime-menu" data-runtime-menu="kv" hidden><button type="button" data-runtime-option="kv" data-value="auto">Auto</button><button type="button" data-runtime-option="kv" data-value="q8">Q8</button><button type="button" data-runtime-option="kv" data-value="f16">F16</button></span></span></div>
              <div class="h3ps-runtime-control"><span>Generation budget<small>Maximum tokens in the reply.</small></span><span class="h3ps-runtime-picker"><button type="button" aria-haspopup="true" aria-expanded="false" data-runtime-toggle="budget"><b data-runtime-label="budget">Auto</b>${icon("chevron", 12)}</button><span class="h3ps-runtime-menu" data-runtime-menu="budget" hidden><button type="button" data-runtime-option="budget" data-value="auto">Auto</button><button type="button" data-runtime-option="budget" data-value="2048">2K</button><button type="button" data-runtime-option="budget" data-value="4096">4K</button><button type="button" data-runtime-option="budget" data-value="8192">8K</button><button type="button" data-runtime-option="budget" data-value="custom">Custom</button></span></span><label class="h3ps-runtime-custom" data-custom-generation-budget hidden><input type="number" min="1" step="1" inputmode="numeric" placeholder="Enter tokens" data-custom-generation-budget-input><span>tokens</span></label></div>
              <div class="h3ps-runtime-control" data-reasoning-effort-control hidden><span>Reasoning effort<small>Levels supported by this model.</small></span><span class="h3ps-runtime-picker"><button type="button" aria-haspopup="true" aria-expanded="false" data-runtime-toggle="reasoning"><b data-runtime-label="reasoning">Auto</b>${icon("chevron", 12)}</button><span class="h3ps-runtime-menu" data-runtime-menu="reasoning" hidden></span></span></div>
            </div>
          </details>
          <p data-runtime-management>Direct GGUF runtime settings are applied to the next request.</p>
        </section>
      </div>
      ${promptSettings(icon)}
      <section data-settings-page="preferences" hidden>
        <header class="h3ps-settings-title"><strong>Preferences</strong><small>Choose how Prompt Writer appears and notifies you.</small></header>
        <label class="h3ps-toggle-control" data-launcher-settings hidden>
          <div><strong>Hide H3 button</strong><small>Hide the floating launcher in ComfyUI.</small></div>
          <input type="checkbox" data-hide-launcher><span></span>
        </label>
        <label class="h3ps-toggle-control" data-desktop-notifications-hint>
          <div><strong>Desktop notifications</strong><small>Get notified when a generation finishes.</small></div>
          <input type="checkbox" data-desktop-notifications><span></span>
        </label>
        <label class="h3ps-settings-appearance"><div><strong>Appearance</strong><small>Use a light or dark interface.</small></div>
          <select data-settings-theme><option value="dark">Dark</option><option value="light">Light</option></select>
        </label>
      </section>
      <section class="h3ps-additional-settings" data-settings-page="storage" hidden>
        <header class="h3ps-settings-title"><strong>Local data</strong><small>Manage local copies used by Prompt Writer.</small></header>
      </section>
      </div>
      </div>
    </section>`;
}
