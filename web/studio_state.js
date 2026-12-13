export const SYSTEM_PROMPT_STORAGE_KEY = "h3ps-system-prompts-v1";
export const EXTERNAL_SERVER_STORAGE_KEY = "h3ps-external-llama-server-v1";
export const OLLAMA_MODEL_STORAGE_KEY = "h3ps-ollama-model-v1";
export const OLLAMA_HOST_STORAGE_KEY = "h3ps-ollama-host-v1";
export const OLLAMA_ENDPOINT_MODELS_STORAGE_KEY = "h3ps-ollama-endpoint-models-v1";
export const DEFAULT_OLLAMA_HOST = "http://127.0.0.1:11434";
export const API_PROVIDER_STORAGE_KEY = "h3ps-api-provider-v1";
export const USER_PREFERENCES_STORAGE_KEY = "h3ps-preferences-v1";
export const MODE_DRAFTS_STORAGE_KEY = "h3ps-mode-drafts-v1";
export const INTERFACE_SIZES = ["100", "110", "120", "125"];

const MODES = ["T2VA", "I2VA", "FL2VA", "L2VA", "Reference", "Music3", "H3Image"];
const ASPECT_RATIOS = ["1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9", "21:9"];
const PROVIDERS = ["direct", "external", "ollama", "api"];
const CONTEXT_PROFILES = ["auto", "low", "standard", "extended", "large", "maximum", "custom"];
const KV_CACHES = ["auto", "f16", "q8"];
const GENERATION_BUDGETS = ["auto", "2048", "4096", "8192", "custom"];
const DRAFT_MODES = [...MODES, "H3ImageEdit"];

export function isPersistedDraftMode(mode) {
  return DRAFT_MODES.includes(mode);
}

export function audioWasAdded(previousAssets, nextAssets) {
  return previousAssets.every((asset) => asset.type !== "audio")
    && nextAssets.some((asset) => asset.type === "audio");
}

export function isTextOnlyDirectModel(model) {
  return model?.family === "gguf" && model?.capabilities?.images === false;
}

export function availableVideoMode(model, preferred) {
  return isGenerationModeAvailable(model, preferred) ? preferred : "T2VA";
}

// Sequence settles on success, error or cancellation. A slow status poll
// must not resurrect a model after a newer generation, unload or selection.
export async function refreshSequenceResidency(studio, getStatus, apply) {
  const { modelSelectionRevision, writerActivity, promptResidency, ollamaHost } = studio;
  let status;
  try { status = await getStatus(ollamaHost); }
  catch { return; } // A failed status poll is not a failed generation.
  if (studio.requestBusy || studio.book?.queue?.busy || studio.writerActivity !== writerActivity ||
      studio.modelSelectionRevision !== modelSelectionRevision || studio.ollamaHost !== ollamaHost ||
      studio.promptResidency !== promptResidency) return;
  apply(status);
}

export function isGenerationModeAvailable(model, mode) {
  return !isTextOnlyDirectModel(model) || mode === "T2VA" || mode === "Music3" || mode === "H3Image";
}

export function isModeDraftDirty(mode, draft, defaults) {
  return isPersistedDraftMode(mode)
    && Boolean(draft)
    && (draft.brief !== defaults.brief
      || draft.prompt !== defaults.prompt
      || (mode === "Music3" && draft.lyrics !== defaults.lyrics));
}

export function resetModeDraft(drafts, mode) {
  if (!isPersistedDraftMode(mode)) return drafts;
  const next = { ...drafts };
  delete next[mode];
  return next;
}

export function clearPromptDraft(draft = {}) {
  return { ...draft, brief: "", prompt: "" };
}

export function normalizeCustomFrameCount(value) {
  const count = Number(value);
  return Number.isInteger(count) && count >= 2 && count <= 24 ? String(count) : null;
}

function normalizeModeDraft(mode, draft) {
  if (!draft || typeof draft.brief !== "string" || typeof draft.prompt !== "string") return null;
  const normalized = { brief: mode === "Music3" ? draft.brief.slice(0, 2000) : draft.brief, prompt: draft.prompt };
  if (mode === "Music3") {
    normalized.lyrics = typeof draft.lyrics === "string" ? draft.lyrics.slice(0, 4000) : "";
  }
  return normalized;
}

export function loadModeDrafts(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(MODE_DRAFTS_STORAGE_KEY) || "null");
    if (!value || value.version !== 1 || !value.drafts || typeof value.drafts !== "object") return {};
    return Object.fromEntries(DRAFT_MODES.flatMap((mode) => {
      const draft = normalizeModeDraft(mode, value.drafts[mode]);
      return draft ? [[mode, draft]] : [];
    }));
  } catch {
    return {};
  }
}

export function saveModeDrafts(storage, drafts) {
  const safeDrafts = Object.fromEntries(DRAFT_MODES.flatMap((mode) => {
    const draft = normalizeModeDraft(mode, drafts?.[mode]);
    return draft ? [[mode, draft]] : [];
  }));
  storage?.setItem(MODE_DRAFTS_STORAGE_KEY, JSON.stringify({ version: 1, drafts: safeDrafts }));
}

export function loadUserPreferences(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(USER_PREFERENCES_STORAGE_KEY) || "null");
    if (!value || value.version !== 1) return null;
    return {
      version: 1,
      mode: MODES.includes(value.mode) ? value.mode : "Reference",
      image_task: value.image_task === "edit" ? "edit" : "describe",
      duration_seconds: Number.isInteger(value.duration_seconds) && value.duration_seconds >= 1 && value.duration_seconds <= 20 ? value.duration_seconds : 10,
      aspect_ratio: ASPECT_RATIOS.includes(value.aspect_ratio) ? value.aspect_ratio : "16:9",
      active_provider: PROVIDERS.includes(value.active_provider) ? value.active_provider : "direct",
      direct_model_id: typeof value.direct_model_id === "string" && value.direct_model_id ? value.direct_model_id : null,
      direct_context_profile: CONTEXT_PROFILES.includes(value.direct_context_profile) ? value.direct_context_profile : "auto",
      direct_context_tokens: Number.isInteger(value.direct_context_tokens) && value.direct_context_tokens > 0 ? value.direct_context_tokens : null,
      direct_kv_cache: KV_CACHES.includes(value.direct_kv_cache) ? value.direct_kv_cache : "auto",
      direct_generation_budget: GENERATION_BUDGETS.includes(value.direct_generation_budget) ? value.direct_generation_budget : "auto",
      direct_generation_budget_tokens: Number.isInteger(value.direct_generation_budget_tokens) && value.direct_generation_budget_tokens > 0 ? value.direct_generation_budget_tokens : null,
      ollama_context_tokens: Number.isSafeInteger(value.ollama_context_tokens) && value.ollama_context_tokens > 0 ? value.ollama_context_tokens : null,
      ollama_generation_budget: GENERATION_BUDGETS.includes(value.ollama_generation_budget) ? value.ollama_generation_budget : "auto",
      ollama_generation_budget_tokens: Number.isInteger(value.ollama_generation_budget_tokens) && value.ollama_generation_budget_tokens > 0 ? value.ollama_generation_budget_tokens : null,
      direct_reasoning_effort: typeof value.direct_reasoning_effort === "string" && value.direct_reasoning_effort ? value.direct_reasoning_effort : "auto",
      music_lyrics_use_brief: value.music_lyrics_use_brief !== false,
      fullscreen: value.fullscreen === true,
      vram_handoff: value.vram_handoff === true,
      theme: value.theme === "light" ? "light" : "dark",
      interface_size: INTERFACE_SIZES.includes(value.interface_size) ? value.interface_size : "100",
    };
  } catch {
    return null;
  }
}

export function saveUserPreferences(storage, state) {
  const safe = {
    version: 1,
    mode: MODES.includes(state.mode) ? state.mode : "Reference",
    image_task: state.imageTask === "edit" ? "edit" : "describe",
    duration_seconds: Number.isInteger(state.durationSeconds) && state.durationSeconds >= 1 && state.durationSeconds <= 20 ? state.durationSeconds : 10,
    aspect_ratio: ASPECT_RATIOS.includes(state.aspectRatio) ? state.aspectRatio : "16:9",
    active_provider: PROVIDERS.includes(state.settingsProvider) ? state.settingsProvider : "direct",
    direct_model_id: typeof state.preferredDirectModelId === "string" && state.preferredDirectModelId ? state.preferredDirectModelId : null,
    direct_context_profile: CONTEXT_PROFILES.includes(state.directContextProfile) ? state.directContextProfile : "auto",
    direct_context_tokens: Number.isInteger(state.directContextTokens) && state.directContextTokens > 0 ? state.directContextTokens : null,
    direct_kv_cache: KV_CACHES.includes(state.directKvCache) ? state.directKvCache : "auto",
    direct_generation_budget: GENERATION_BUDGETS.includes(state.directGenerationBudget) ? state.directGenerationBudget : "auto",
    direct_generation_budget_tokens: Number.isInteger(state.directGenerationBudgetTokens) && state.directGenerationBudgetTokens > 0 ? state.directGenerationBudgetTokens : null,
    ollama_context_tokens: state.ollamaContextTokens ?? null,
    ollama_generation_budget: GENERATION_BUDGETS.includes(state.ollamaGenerationBudget) ? state.ollamaGenerationBudget : "auto",
    ollama_generation_budget_tokens: Number.isInteger(state.ollamaGenerationBudgetTokens) && state.ollamaGenerationBudgetTokens > 0 ? state.ollamaGenerationBudgetTokens : null,
    direct_reasoning_effort: typeof state.directReasoningEffort === "string" && state.directReasoningEffort ? state.directReasoningEffort : "auto",
    music_lyrics_use_brief: state.musicLyricsUseBrief !== false,
    fullscreen: state.fullscreen === true,
    vram_handoff: state.vramHandoff === true,
    theme: state.theme === "light" ? "light" : "dark",
    interface_size: INTERFACE_SIZES.includes(state.interfaceSize) ? state.interfaceSize : "100",
  };
  storage?.setItem(USER_PREFERENCES_STORAGE_KEY, JSON.stringify(safe));
}

export const API_SAMPLING_FIELDS = [
  { name: "temperature", label: "Temperature", min: 0, max: 2, step: "any" },
  { name: "top_p", label: "Top P", min: 0, max: 1, step: "any" },
  { name: "top_k", label: "Top K", min: 0, step: "1" },
  { name: "frequency_penalty", label: "Frequency penalty", min: -2, max: 2, step: "any" },
  { name: "presence_penalty", label: "Presence penalty", min: -2, max: 2, step: "any" },
];

export function safeApiSampling(value, allowed = API_SAMPLING_FIELDS.map(({ name }) => name)) {
  return Object.fromEntries(API_SAMPLING_FIELDS.filter(({ name, min, max }) => {
    const number = value?.[name];
    return allowed.includes(name) && typeof number === "number" && Number.isFinite(number)
      && number >= min && (max == null || number <= max) && (name !== "top_k" || Number.isSafeInteger(number));
  }).map(({ name }) => [name, value[name]]));
}

export function loadApiProviderConfig(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(API_PROVIDER_STORAGE_KEY) || "null");
    if (!value || !["openai", "gemini", "openrouter", "custom"].includes(value.preset)) return null;
    return {
      preset: value.preset,
      base_url: typeof value.base_url === "string" ? value.base_url : "",
      model_id: typeof value.model_id === "string" ? value.model_id : "",
      gemini_reasoning_effort: ["minimal", "low", "medium", "high"].includes(value.gemini_reasoning_effort) ? value.gemini_reasoning_effort : "minimal",
      custom_images: value.custom_images === true,
      sampling: safeApiSampling(value.sampling),
      custom_context_tokens: Number.isInteger(value.custom_context_tokens) ? value.custom_context_tokens : null,
    };
  } catch {
    return null;
  }
}

export function saveApiProviderConfig(storage, config) {
  if (!config) {
    storage?.removeItem(API_PROVIDER_STORAGE_KEY);
    return;
  }
  const safe = {
    preset: config.preset,
    base_url: String(config.base_url || ""),
    model_id: String(config.model_id || ""),
    gemini_reasoning_effort: ["minimal", "low", "medium", "high"].includes(config.gemini_reasoning_effort) ? config.gemini_reasoning_effort : "minimal",
    custom_images: config.custom_images === true,
    sampling: safeApiSampling(config.sampling),
    custom_context_tokens: Number.isInteger(config.custom_context_tokens) ? config.custom_context_tokens : null,
  };
  storage?.setItem(API_PROVIDER_STORAGE_KEY, JSON.stringify(safe));
}

export function normalizeOllamaHost(value) {
  const host = typeof value === "string" ? value.trim().replace(/\/+$/, "") : "";
  if (/^http:\/\/(localhost|\[::1\])(?::11434)?$/i.test(host)) return DEFAULT_OLLAMA_HOST;
  return host || DEFAULT_OLLAMA_HOST;
}

export function loadOllamaHost(storage = globalThis.localStorage) {
  return normalizeOllamaHost(storage?.getItem(OLLAMA_HOST_STORAGE_KEY));
}

export function saveOllamaHost(storage, host) {
  const normalized = normalizeOllamaHost(host);
  if (normalized === DEFAULT_OLLAMA_HOST) storage?.removeItem(OLLAMA_HOST_STORAGE_KEY);
  else storage?.setItem(OLLAMA_HOST_STORAGE_KEY, normalized);
}

function loadEndpointModels(storage) {
  try {
    const value = JSON.parse(storage?.getItem(OLLAMA_ENDPOINT_MODELS_STORAGE_KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function loadOllamaModel(storage = globalThis.localStorage, host = DEFAULT_OLLAMA_HOST) {
  const endpoint = normalizeOllamaHost(host);
  if (endpoint === DEFAULT_OLLAMA_HOST) {
    const value = storage?.getItem(OLLAMA_MODEL_STORAGE_KEY);
    return typeof value === "string" && value.trim() ? value.trim() : null;
  }
  const value = loadEndpointModels(storage)[endpoint];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function saveOllamaModel(storage, modelName, host = DEFAULT_OLLAMA_HOST) {
  const endpoint = normalizeOllamaHost(host);
  if (endpoint === DEFAULT_OLLAMA_HOST) {
    if (modelName) storage?.setItem(OLLAMA_MODEL_STORAGE_KEY, modelName);
    else storage?.removeItem(OLLAMA_MODEL_STORAGE_KEY);
    return;
  }
  const models = loadEndpointModels(storage);
  if (modelName) models[endpoint] = modelName;
  else delete models[endpoint];
  if (Object.keys(models).length) storage?.setItem(OLLAMA_ENDPOINT_MODELS_STORAGE_KEY, JSON.stringify(models));
  else storage?.removeItem(OLLAMA_ENDPOINT_MODELS_STORAGE_KEY);
}

export function loadExternalServerConfig(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(EXTERNAL_SERVER_STORAGE_KEY) || "null");
    if (value && typeof value.url === "string") {
      return { url: value.url, model: String(value.model || "") };
    }
  } catch {}
  return null;
}

export function saveExternalServerConfig(storage, config) {
  if (config) storage?.setItem(EXTERNAL_SERVER_STORAGE_KEY, JSON.stringify(config));
  else storage?.removeItem(EXTERNAL_SERVER_STORAGE_KEY);
}

export function loadCustomSystemPrompts(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(SYSTEM_PROMPT_STORAGE_KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function saveCustomSystemPrompts(storage, prompts) {
  storage?.setItem(SYSTEM_PROMPT_STORAGE_KEY, JSON.stringify(prompts));
}

export function systemPromptProfile(mode) {
  if (mode === "H3Image") return "image";
  if (mode === "Music3Lyrics") return "music3_lyrics";
  if (mode === "Music3") return "music3";
  return mode === "Reference" || mode === "reference" ? "reference" : "standard";
}

export function currentSystemPromptOverride(state, mode = state.mode) {
  const profile = systemPromptProfile(mode);
  return systemPromptOverride(state, profile);
}

export function systemPromptOverride(state, profile) {
  return Object.hasOwn(state.customSystemPrompts, profile)
    ? state.customSystemPrompts[profile]
    : null;
}

export function selectedExternalServer(state) {
  return state.selectedModel?.family === "external" ? state.externalServerConfig : null;
}

export function selectedOllamaModel(state) {
  return state.selectedModel?.family === "ollama" ? state.selectedModel.remote_model : null;
}

export function selectedOllamaHost(state) {
  return state.selectedModel?.family === "ollama" ? state.ollamaHost : null;
}

export function selectedApiProvider(state) {
  if (state.selectedModel?.family !== "api") return null;
  return {
    connection_id: state.selectedModel.api_connection_id,
    model_id: state.selectedModel.remote_model,
  };
}

export function selectModelState(state, model, { preserveSettingsProvider = false } = {}) {
  const settingsProvider = state.settingsProvider;
  state.selectedModel = model || null;
  state.audioSupported = model?.capabilities?.audio === true;
  if (!preserveSettingsProvider) {
    if (model?.family === "external") state.settingsProvider = "external";
    else if (model?.family === "ollama") state.settingsProvider = "ollama";
    else if (model?.family === "api") state.settingsProvider = "api";
    else if (model?.family === "gguf") state.settingsProvider = "direct";
  } else {
    state.settingsProvider = settingsProvider;
  }
  if (["external", "api"].includes(model?.family)) {
    state.keepModelLoaded = false;
  }
  return state;
}

export function restoredModelAfterDiscovery(state) {
  const preferredDirect = state.models.find((model) => model.family === "gguf" && model.id === state.preferredDirectModelId && model.runtime_ready);
  const preferredProviderModel = state.preferredProvider === "direct"
    ? preferredDirect
    : state.preferredProvider === "external"
      ? state.externalModel
      : state.preferredProvider === "ollama"
        ? state.models.find((model) => model.family === "ollama" && model.remote_model === state.ollamaModelName && model.runtime_ready)
          || state.models.find((model) => model.family === "ollama" && model.runtime_ready)
        : null;
  return preferredProviderModel
    || preferredDirect
    || state.models.find((model) => model.runtime_ready)
    || state.models[0]
    || null;
}

function sharedInferencePayload(state) {
  const mode = state.mode;
  const directRuntime = state.selectedModel?.family === "gguf";
  const customOllamaContext = state.selectedModel?.family === "ollama" && state.ollamaContextTokens != null;
  const thinking = state.selectedModel?.family === "external" ? false : state.thinking;
  const generationBudgetMode = state.generationBudget || "auto";
  const generationBudget = generationBudgetMode === "custom"
    ? (state.generationBudgetTokens ?? 0)
    : generationBudgetMode === "auto" ? null : Number(generationBudgetMode);
  return {
    session_id: state.sessionId,
    mode,
    ...(state.mode === "H3Image" ? {
      image_task: state.imageTask || "describe",
      image_asset_ids: state.assets.filter(asset => asset.mode === "H3Image").map(asset => asset.id),
    } : {}),
    model_id: state.selectedModel?.id,
    ...(directRuntime && state.selectedModel.selected_projector ? { gguf_projector: state.selectedModel.selected_projector } : {}),
    external_server: selectedExternalServer(state),
    ollama_model: selectedOllamaModel(state),
    ollama_host: selectedOllamaHost(state),
    api_provider: selectedApiProvider(state),
    ...(state.selectedModel?.family === "api" ? {
      api_sampling: safeApiSampling(state.apiProviderConfig?.sampling, state.selectedModel.sampling_parameters || []),
    } : {}),
    thinking,
    context_profile: directRuntime ? state.contextProfile : customOllamaContext ? "custom" : "auto",
    ...(customOllamaContext ? { context_tokens: state.ollamaContextTokens } : {}),
    kv_cache: directRuntime ? state.kvCache : "auto",
    ...(directRuntime ? {
      context_tokens: state.contextProfile === "custom" ? state.contextTokens : null,
    } : {}),
    ...(["gguf", "ollama"].includes(state.selectedModel?.family) ? { generation_budget: generationBudget } : {}),
    ...(directRuntime && thinking ? { reasoning_effort: state.reasoningEffort || "auto" } : {}),
    system_prompt_override: currentSystemPromptOverride(state, mode),
    unload_after: !state.keepModelLoaded,
  };
}

export function buildGeneratePayload(state, { creativeBrief, lyrics = "", seed }) {
  const payload = {
    ...sharedInferencePayload(state),
    ...(state.mode === "H3Image" ? {} : { duration_seconds: state.durationSeconds, aspect_ratio: state.aspectRatio }),
    creative_brief: creativeBrief,
    seed,
  };
  if (state.mode === "Music3") payload.lyrics = lyrics;
  return payload;
}

export function buildRefinePayload(state, { currentPrompt, instruction, creativeBrief, lyrics = "", seed }) {
  const payload = {
    ...sharedInferencePayload(state),
    current_prompt: currentPrompt,
    instruction,
    ...(state.mode === "H3Image" ? {} : { duration_seconds: state.durationSeconds, aspect_ratio: state.aspectRatio }),
    creative_brief: creativeBrief,
    seed,
  };
  if (state.mode === "Music3") payload.lyrics = lyrics;
  return payload;
}

export function buildLyricsRefinePayload(state, {
  currentLyrics,
  instruction,
  useMusicBrief,
  creativeBrief,
  seed,
}) {
  return {
    ...sharedInferencePayload(state),
    target: "lyrics",
    current_lyrics: currentLyrics,
    instruction,
    use_music_brief: useMusicBrief,
    creative_brief: useMusicBrief ? creativeBrief : "",
    system_prompt_override: systemPromptOverride(state, "music3_lyrics"),
    seed,
  };
}

export function createStudioState({ sessionId, storage = globalThis.localStorage }) {
  const preferences = loadUserPreferences(storage);
  const ollamaHost = loadOllamaHost(storage);
  return {
    mode: preferences?.mode || "Reference",
    imageTask: preferences?.image_task || "describe",
    lastVideoMode: preferences?.mode && !["Music3", "H3Image"].includes(preferences.mode) ? preferences.mode : "Reference",
    mediaFilter: "all",
    durationSeconds: preferences?.duration_seconds || 10,
    aspectRatio: preferences?.aspect_ratio || "16:9",
    contextProfile: "auto",
    contextTokens: null,
    kvCache: "auto",
    generationBudget: "auto",
    generationBudgetTokens: null,
    reasoningEffort: "auto",
    thinking: false,
    keepModelLoaded: false,
    vramHandoff: preferences?.vram_handoff === true,
    settingsProvider: preferences?.active_provider || "ollama",
    preferencesRestoring: true,
    preferredProvider: preferences?.active_provider || "ollama",
    preferredDirectModelId: preferences?.direct_model_id || null,
    directContextProfile: preferences?.direct_context_profile || "auto",
    directContextTokens: preferences?.direct_context_tokens || null,
    directKvCache: preferences?.direct_kv_cache || "auto",
    ollamaContextTokens: preferences?.ollama_context_tokens ?? null,
    ollamaGenerationBudget: preferences?.ollama_generation_budget || "auto",
    ollamaGenerationBudgetTokens: preferences?.ollama_generation_budget_tokens || null,
    directGenerationBudget: preferences?.direct_generation_budget || "auto",
    directGenerationBudgetTokens: preferences?.direct_generation_budget_tokens || null,
    directReasoningEffort: preferences?.direct_reasoning_effort || "auto",
    musicLyricsUseBrief: preferences?.music_lyrics_use_brief !== false,
    fullscreen: preferences?.fullscreen === true,
    theme: preferences?.theme === "light" ? "light" : "dark",
    interfaceSize: INTERFACE_SIZES.includes(preferences?.interface_size) ? preferences.interface_size : "100",
    settingsPromptProfile: "standard",
    musicSystemPromptProfile: "music3",
    musicSystemPromptExpanded: false,
    ollamaAddModelOpen: false,
    promptResidency: { direct: null, ollama: [] },
    activeRequestFamily: null,
    activeRequestModelId: null,
    activeRequestOllamaHost: null,
    requestBusy: false,
    comfyVramReleaseInFlight: false,
    vramHandoffInFlight: false,
    lyricsRequestBusy: false,
    toastTimer: null,
    statusTimer: null,
    lifecycleDotCount: 0,
    generationDotCount: 0,
    sessionId,
    assets: [],
    audioSupported: false,
    models: [],
    modelSetup: [],
    modelDirectory: "ComfyUI/models/LLM/",
    modelDiscovery: null,
    gpuMemory: null,
    selectedModel: null,
    externalServerConfig: loadExternalServerConfig(storage),
    externalModel: null,
    externalServerError: null,
    ollamaStatus: null,
    ollamaHost,
    ollamaModelName: loadOllamaModel(storage, ollamaHost),
    ollamaError: null,
    ollamaPollTimer: null,
    ollamaRefreshBusy: false,
    ollamaHostSettingsOpen: false,
    ollamaStorageHelpOpen: false,
    apiProviderConfig: loadApiProviderConfig(storage) || {
      preset: "gemini",
      base_url: "",
      model_id: "",
      gemini_reasoning_effort: "minimal",
      custom_images: false,
      custom_context_tokens: null,
    },
    apiProviderConnection: null,
    apiProviderModels: [],
    apiProviderPresets: [],
    apiProviderError: null,
    ggufRuntimeDiagnostics: null,
    ggufRuntimeDiagnosticsLoading: false,
    runtimeWarningShown: false,
    refineRestore: null,
    lyricsRestore: null,
    lastModelPrompt: null,
    lastModelMeta: null,
    guides: [],
    draggedAssetId: null,
    dragGhost: null,
    customSystemPrompts: loadCustomSystemPrompts(storage),
    systemPromptDefaults: {},
    modeDrafts: loadModeDrafts(storage),
  };
}
