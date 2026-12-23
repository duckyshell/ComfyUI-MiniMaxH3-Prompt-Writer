import { audioWave } from "./book_ui.js";
import { createBookQueue } from "./book_queue.js";
import { createBookHistory } from "./book_history.js";
import { createWriterWorkspace } from "./writer_workspace.js";
import { createCanvasCopy } from "./writer_node_copy.js";
import { createNodeModels } from "./writer_node_models.js";
import { installWriterNode } from "./writer_node.js";
import { mediaBarrier } from "./writer_node_imports.js";
import { referenceTextRemapper } from "./reference_labels.js";
import { draftFile, draftFilename, parseDraft } from "./draft_files.js";
import { createDesktopNotifications } from "./desktop_notifications.js";
import { promptHighlightMarkup } from "./prompt_highlights.js";
import { MAX_VIDEO_SECONDS, fitTextarea, bindCreativeBriefSize, generationButtonMarkup, sequenceNotificationOptions, aspectRatioMarkup, bindAspectRatio, updateDuration, splitMenuMarkup, setSplitMenuOpen, copyButtonMarkup } from "./writer_controls.js";
import { mediaVisualDescriptor } from "./media_visual.js";
import { createSequenceWorkspace } from "./sequence_workspace.js";
import { generateSequence, cancelSequence } from "./api/sequence.js";
import { app } from "/scripts/app.js";
import { selectProjector, cancel, clearMedia, diagnoseGGUFRuntime, disconnectApiProvider, freeComfyVram, generate, getApiProviderModels, getApiProviderPresets, getGuides, getModels, getOllamaStatus, getStatus, getSystemPrompt, probeApiProvider, probeExternalServer, refine, removeMedia, reorderMedia, unloadModel, uploadMedia } from "./api/h3studio.js";
import { comfyVramIsAlreadyEmpty, createSessionId, fileCountFromDataTransfer, insertReferenceAtCaret, isChoiceMenuInteraction, isGuideMenuInteraction, isRuntimeMenuInteraction, moveOntoTarget, replacementTargetForFileDrop, replaceEventListener, vramReleaseReachedTarget } from "./compat.js";
import { bindSettingsNavigation, directMemoryHint, generateModelSummaryMarkup, modelGlyph, promptEdits, settingsMarkup, settingsProviderFor, setupArt, syncSettingsNavigation } from "./settings.js";
import {
  buildGeneratePayload,
  API_SAMPLING_FIELDS,
  safeApiSampling,
  buildLyricsRefinePayload,
  buildRefinePayload,
  audioWasAdded,
  clearPromptDraft,
  createStudioState,
  isGenerationModeAvailable,
  refreshSequenceResidency,
  availableVideoMode,
  isPersistedDraftMode,
  isTextOnlyDirectModel,
  DEFAULT_OLLAMA_HOST,
  INTERFACE_SIZES,
  loadOllamaModel,
  loadOllamaHost,
  loadUserPreferences,
  normalizeOllamaHost,
  saveApiProviderConfig,
  saveCustomSystemPrompts,
  saveExternalServerConfig,
  saveOllamaHost,
  saveOllamaModel,
  saveModeDrafts,
  saveUserPreferences,
  restoredModelAfterDiscovery,
  selectModelState,
} from "./studio_state.js";
import { autoVramControlMarkup, createVramHandoffCoordinator, installVramHandoff, isLocalOllamaHost, releaseComfyVramWhenIdle, unloadWriterModels } from "./vram_handoff.js";
import { createLazyMediaTool } from "./media_tools.js";

import { editMedia } from "./api/h3studio.js";

const EXTENSION_NAME = "minimax.h3.prompt.studio";
const LAUNCHER_SCHEMA_VERSION = "2";
const HIDE_LAUNCHER_SETTING = "H3PromptWriter.General.HideButton";
const VRAM_HANDOFF_SUPPORTED = typeof app?.queuePrompt === "function";
const HOST_CAPABILITIES = { windowed: true, comfyMemory: VRAM_HANDOFF_SUPPORTED, workflowMedia: true, ...app.h3psHost };
const vramHandoffCoordinator = createVramHandoffCoordinator();
const INSTALLATION_GUIDE_URL = "https://github.com/duckyshell/ComfyUI-MiniMaxH3-Prompt-Writer/blob/main/docs/INSTALLATION.md";
const TROUBLESHOOTING_GUIDE_URL = "https://github.com/duckyshell/ComfyUI-MiniMaxH3-Prompt-Writer/blob/main/docs/TROUBLESHOOTING.md";
const MUSIC3_GUIDE_URL = "https://github.com/MiniMax-AI/MiniMax-Music3/tree/main/skills/music-caption-rewriter";

const MODES = {
  T2VA: {
    title: "Text to video",
    hint: "Describe the scene. No reference media is required.",
    assets: [],
  },
  I2VA: {
    title: "Image to video",
    hint: "The opening image anchors subject, framing and visual style.",
    assets: [],
    limit: 1,
  },
  FL2VA: {
    title: "First & last frame",
    hint: "Define the visual transition between the opening and closing frames.",
    assets: [],
    limit: 2,
  },
  L2VA: {
    title: "Last frame",
    hint: "The final image defines where the generated shot must arrive.",
    assets: [],
    limit: 1,
  },
  Reference: {
    title: "Images, video & audio",
    tabTitle: "",
    hint: "Add up to 9 images, 3 videos and 3 audio files.",
    assets: [],
  },
};

const MODE_DEFAULT_DRAFTS = {
  T2VA: {
    brief: "At blue hour, a bicycle courier arrives at a quiet rooftop greenhouse, sets down a softly glowing parcel and watches the city lights switch on below. Use one continuous tracking shot, realistic motion and restrained sound.",
    prompt: `integrated_multimodal_description: [Shot 1] Live-action, cinematic, a wide tracking shot follows a bicycle courier across a rain-dark rooftop toward a glass greenhouse at blue hour. The courier brakes beside the doorway, steps down and places a softly glowing parcel on a wooden bench. The camera arcs with small amplitude at slow speed as the courier turns toward the skyline and rows of city lights switch on across the distance. Reflections travel over the greenhouse glass while the courier remains still beside the parcel.

overall_soundscape: Bicycle tires hiss across wet concrete, the chain clicks as the rider stops, and low rooftop wind moves through the greenhouse frame. Distant traffic continues below.

non_diegetic_music: Sparse electronic pulses at a slow tempo with a low sustained synth tone, fading during the final skyline view.`,
  },
  I2VA: {
    brief: "Preserve the person, wardrobe, setting and framing from the uploaded first frame. A small paper bird drifts into view; the person notices it, follows it with their eyes and slowly reaches toward it while the camera gently pushes in.",
    prompt: `For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.

integrated_multimodal_description: [Shot 1] Live-action, cinematic, the person shown in <Picture 1> remains in the same setting, preserving identity, wardrobe, lighting, spatial relationships and opening composition. A small folded paper bird drifts into the frame on a light current of air. The subject notices it, follows its path with their eyes and slowly raises one hand as the camera pushes in with small amplitude at slow speed. The paper bird settles just above the open palm while the original background remains stable.

overall_soundscape: Soft room ambience continues beneath a faint rustle of paper and fabric movement.

non_diegetic_music: A restrained pattern of widely spaced piano notes, ending on a sustained note as the paper bird reaches the hand.`,
  },
  FL2VA: {
    brief: "Create one continuous, physically believable transition from the uploaded opening frame to the uploaded ending frame. A cyclist releases the handlebar, raises and opens an umbrella, then settles precisely into the final pose and composition.",
    prompt: `How the reference pictures align with the target video: Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot 1) aligns with the final moment of the target video.

integrated_multimodal_description: [Shot 1] Live-action, cinematic, the cyclist begins in the identity, clothing, pose, setting and framing established by <Picture 1>, holding a closed umbrella beside the bicycle. The camera pulls out with small amplitude at slow speed as the cyclist releases the handlebar, raises the umbrella and presses the runner upward until the canopy opens. Water rolls from the expanding fabric while the cyclist steps beneath it, rotates the handle and gradually settles into the exact pose, spacing, object positions, camera angle and final composition established by <Picture 2>.

overall_soundscape: Steady rain falls on the pavement, followed by the metallic click of the umbrella runner and the soft snap of the canopy opening. Water drips from the bicycle as distant traffic passes.

non_diegetic_music: N/A`,
  },
  L2VA: {
    brief: "Build a plausible action that lands exactly on the uploaded final frame. Begin with an intact ceramic cup near the table edge; a hand knocks it down, it breaks on the floor, and every fragment settles into the final arrangement.",
    prompt: `How the reference picture aligns with the target video: <Picture 1> (from [Shot 1]) aligns with the final moment of the target video.

integrated_multimodal_description: [Shot 1] Live-action, cinematic, a close shot begins with an intact ceramic cup near the edge of a dark wooden table. The same hand and sleeve visible in <Picture 1> approach from the right. The camera pushes in with small amplitude at slow speed as the fingertips strike the cup. It tips, falls and breaks against the floor; fragments slide outward and gradually lose momentum. The hand lowers into view while every piece settles into the exact arrangement, lighting, focus, camera angle and final composition established by <Picture 1>.

overall_soundscape: Fingertips tap the ceramic before it scrapes across the tabletop, falls and breaks with a sharp impact. Small fragments scatter and then stop sliding across the floor.

non_diegetic_music: A low electronic pulse at a slow tempo stops immediately when the cup breaks.`,
  },
};
const REFERENCE_DEFAULT_BRIEF = "Use identity and wardrobe from Picture 1 and the slow lateral camera movement from Video 1. A solitary character waits at a rain-soaked tram stop at blue hour, notices an approaching light and turns into the wind. End on a quiet, unresolved look; keep the shot cinematic, realistic and restrained.";
const MUSIC3_DEFAULT_DRAFT = {
  brief: "A reflective indie pop song that grows from close, fragile verses into a bright final chorus. Use warm piano, clean electric guitar, restrained drums, subtle analog texture, an intimate lead vocal and natural modern production.",
  lyrics: `[Verse]
Streetlights soften before dawn
I breathe in and carry on

[Chorus]
A quiet spark becomes a flame
I step ahead and speak my name`,
  prompt: `### Global Metadata

A reflective indie pop song at a steady mid-tempo pace, moving from tender uncertainty toward clear-eyed optimism. The production is modern and natural, led by warm piano, clean electric guitar, restrained live-feeling drums, rounded bass, and subtle analog texture. Dynamics should remain open and human rather than heavily compressed, with the final chorus providing the widest and brightest moment.

### Vocal Details

An intimate lead vocal begins close and lightly breathy in the verses, with precise phrasing and a vulnerable tone. The delivery gains confidence as the song develops without becoming theatrical. Soft doubles may reinforce selected phrases, while compact harmony layers open around the chorus and expand modestly in the final repeat. Reverb stays warm and controlled so the words remain present.

### Arrangement

[Intro] Warm piano establishes the harmony alone before a faint analog pad and clean guitar harmonics enter at the edges.

[Verse] The lead vocal arrives over piano and sparse guitar arpeggios. Bass enters gradually, while percussion is limited to quiet pulse and texture.

[Chorus] Restrained drums settle into a complete groove as bass, wider guitar voicings, and vocal harmonies lift the arrangement. The transition should feel earned rather than abrupt.

[Final Chorus] The same core palette reaches its fullest scale with brighter piano octaves, broader harmonies, and a subtle sustained texture behind the band. End by letting the drums and bass fall away, leaving the opening piano color to resolve naturally.`,
};

const SAMPLE_PROMPT = `subject_definitions:
<Subject 1> is the coffee shop in <Picture 1>, with a brick wall, orange sofa, neon sign, and wooden table.
<Subject 2> is the white Samoyed in <Picture 2> and <Picture 3>, with pointed ears and a curved tail.
<Subject 3> is the blonde woman in <Video 1>, wearing a pink shirt.
<Subject 4> is the brown-haired man in a grey hoodie from <Video 2>.
<Audio 1> is the voice-timbre reference for <Subject 3> (S1), containing a spoken English vocal layer.

summary:
[reference generation + audio reference] In a three-shot sitcom scene, <Subject 3> eats a cookie inside <Subject 1>. <Subject 4> enters with <Subject 2>, which lunges toward the cookie. <Audio 1> guides <Subject 3>'s voice timbre, and a canned audience laugh ends the exchange.

retention_analysis:
<Subject 1> (appears in all shots): fully_preserved - its layout and key furniture are retained.
<Subject 2> (appears in [Shot 1], [Shot 2]): fully_preserved - its white fur and silhouette are retained.
<Subject 3> (appears in all shots): fully_preserved - her identity and wardrobe are retained.
<Subject 4> (appears in [Shot 1], [Shot 2]): fully_preserved - his identity and wardrobe are retained.
<Audio 1>: reference - its vocal timbre guides <Subject 3> without copying the signal.

detailed_description:
The target video uses a realistic multi-camera sitcom style with warm indoor lighting.
[Shot 1] A medium shot establishes <Subject 1>. <Subject 3> (S1) sits on the sofa holding a cookie. <Subject 4> enters holding <Subject 2>'s leash. The Samoyed lunges toward the cookie. <Subject 3> jerks it back and, using the voice timbre from <Audio 1>, exclaims, <d>[English] Hey! Watch your dog!</d> She guards the cookie while <Subject 4> pulls the dog back.
[Shot 2] At 00:03.000, cut to <Subject 4> (S2) holding <Subject 2> securely. In a playful tone he says, <d>[English] He just likes cookies more than me.</d> He smiles apologetically and strokes the dog's fur.
[Shot 3] At 00:05.000, cut to <Subject 3> (S1). Her annoyance softens. Using <Audio 1>'s timbre, she replies, <d>[English] Well, he has good taste at least.</d> She raises the cookie as a canned audience laugh continues to the final frame.

overall_soundscape:
Soft indoor coffee-shop room tone continues throughout the scene.

non_diegetic_music:
N/A`;

let studio;
let workflowRevision = 0;
let mediaPanelRequest = 0;
let ggufRuntimeDiagnosticsPromise = null;
let referenceInsertTarget = null;
let studioReturnFocus = null;
let studioFocusEpoch = 0;

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;",
  })[character]);
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds)) return null;
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
}

function countWords(value) {
  return String(value).trim().match(/\S+/gu)?.length || 0;
}

function promptLengthMeta(value) {
  return `${value.length.toLocaleString()} characters · ${countWords(value).toLocaleString()} words`;
}

function formatGenerationMeta(result) {
  const peakVram = result.peak_vram_mb ? ` · ${(result.peak_vram_mb / 1024).toFixed(1)} GB peak` : "";
  const load = Number(result.model_load_seconds || 0).toFixed(1);
  const media = Number(result.media_processing_seconds || 0).toFixed(1);
  const llm = Number(result.generation_seconds || 0).toFixed(1);
  const fallback = result.thinking_fallback ? " · Thinking fallback" : "";
  const memory = result.context_tokens ? ` · ${Math.round(result.context_tokens / 1024)}K/${String(result.kv_cache).toUpperCase()}` : "";
  const timing = result.api_provider
    ? `${result.total_seconds.toFixed(1)}s total (${media}s media · ${llm}s provider)`
    : result.external_server
    ? `${result.total_seconds.toFixed(1)}s total (${media}s media · ${llm}s server)`
    : `${result.total_seconds.toFixed(1)}s total (${load}s load · ${media}s media · ${llm}s LLM)`;
  const speed = Number.isFinite(result.tokens_per_second) ? ` · ${result.tokens_per_second.toFixed(1)} tok/s` : "";
  const apiRequests = result.api_provider ? ` · ${result.provider_request_count || 1} API request${result.provider_request_count === 1 ? "" : "s"}` : "";
  const cost = Number.isFinite(result.provider_cost_usd) ? ` · $${result.provider_cost_usd.toFixed(4)} reported` : "";
  const usage = result.api_provider && result.usage_source ? ` · usage ${result.usage_source}` : "";
  return `${promptLengthMeta(result.prompt)} · ${timing}${speed}${apiRequests}${cost}${usage}${peakVram}${memory}${fallback}`;
}

function syncOutputLengthMeta() {
  if (!studio) return;
  const output = studio.root.querySelector("[data-output]");
  const meta = studio.root.querySelector(".h3ps-editor-meta span:last-child");
  const suffix = meta.textContent.replace(/^[\d,.]+ (?:chars|characters)(?: · [\d,.]+ words)?(?: · )?/i, "");
  meta.textContent = `${promptLengthMeta(output.value)}${suffix ? ` · ${suffix}` : ""}`;
}

function newGenerationSeed() {
  return crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
}

const settingsPromptProfiles = ["standard", "reference", "image"];
const loadingPrompts = new Set();

function savedSystemPrompt(profile) {
  return (studio.customSystemPrompts[profile] ?? studio.systemPromptDefaults[profile] ?? "").replace(/\r\n?/g, "\n");
}

function updateSystemPromptState(textarea) {
  const {root, customSystemPrompts:overrides} = studio;
  const profile = textarea.dataset.systemPrompt;
  const staged = textarea.closest("[data-settings-view]");
  const drafts = promptEdits(overrides);
  const dirty = staged && drafts.has(profile);
  const custom = Object.hasOwn(overrides, profile);
  const status = dirty ? "Unsaved" : custom ? "Custom" : "Default";
  const panel = textarea.closest(".h3ps-system-prompt-panel");
  panel.querySelector("[data-system-prompt-status]").textContent = status;
  panel.querySelector("[data-system-prompt-count]").textContent = `${textarea.value.length.toLocaleString()} / 8,000`;
  const reset = panel.querySelector("[data-system-prompt-reset]");
  reset.hidden = !staged && !custom;
  reset.disabled = textarea.disabled || (staged && textarea.value === studio.systemPromptDefaults[profile]?.replace(/\r\n?/g, "\n"));
  const summary = root.querySelector(`[data-system-prompt-summary-status="${profile}"]`);
  if (summary) summary.textContent = status;
  if (settingsPromptProfiles.includes(profile)) {
    panel.classList.toggle("is-unsaved", !!dirty);
    for (const control of panel.querySelectorAll("[data-system-prompt-save], [data-system-prompt-cancel]")) {
      control.hidden = !staged;
      control.disabled = !dirty || textarea.disabled;
    }
    const tab = root.querySelector(`[data-system-prompt-profile="${profile}"]`);
    tab.dataset.promptStatus = drafts.has(profile) ? "Unsaved" : status;
    tab.title = tab.dataset.promptStatus;
    const count = settingsPromptProfiles.filter(key => Object.hasOwn(overrides, key)).length;
    root.querySelector("[data-settings-prompt-count]").textContent = drafts.size ? "Unsaved" : count ? `${count} custom` : "";
  } else syncMusicSystemPromptSummary();
}

function editSystemPrompt(textarea) {
  const profile = textarea.dataset.systemPrompt;
  const drafts = promptEdits(studio.customSystemPrompts);
  drafts.delete(profile);
  if (textarea.closest("[data-settings-view]")) {
    if (textarea.value !== savedSystemPrompt(profile)) drafts.set(profile, textarea.value);
    updateSystemPromptState(textarea);
  } else {
    // Music and the inline Image editor retain their immediate-save behavior.
    commitSystemPrompt(textarea);
  }
}

function commitSystemPrompt(textarea) {
  if (!textarea || textarea.disabled) return;
  const profile = textarea.dataset.systemPrompt;
  const overrides = studio.customSystemPrompts;
  const previous = overrides[profile];
  if (textarea.value === studio.systemPromptDefaults[profile]?.replace(/\r\n?/g, "\n")) delete overrides[profile];
  else overrides[profile] = textarea.value;
  try {
    saveCustomSystemPrompts(localStorage, overrides);
    refreshWriterNodes();
  } catch (error) {
    if (previous === undefined) delete overrides[profile];
    else overrides[profile] = previous;
    showToast("System Prompt not saved", error.message);
    return;
  }
  promptEdits(overrides).delete(profile);
  updateSystemPromptState(textarea);
}

function syncMusicSystemPromptSummary() {
  if (!studio) return;
  const summary = studio.root.querySelector("[data-music-system-prompt-summary]");
  if (!summary) return;
  summary.textContent = Object.hasOwn(studio.customSystemPrompts, "music3")
    || Object.hasOwn(studio.customSystemPrompts, "music3_lyrics")
    ? "Custom"
    : "Default";
}

async function syncSystemPromptEditor(profile) {
  if (!studio) return;
  const textarea = studio.root.querySelector(`[data-system-prompt="${profile}"]`);
  if (!textarea) return;
  const status = studio.root.querySelector(`[data-system-prompt-status="${profile}"]`);
  const summaryStatus = studio.root.querySelector(`[data-system-prompt-summary-status="${profile}"]`);
  const requestMode = { music3_lyrics: "Music3Lyrics", music3: "Music3", image: "H3Image", reference: "Reference" }[profile] || "T2VA";
  textarea.disabled = true;
  if (!studio.systemPromptDefaults[profile]) {
    // Initialization, opening Settings and changing profiles may overlap.
    if (loadingPrompts.has(profile)) return;
    loadingPrompts.add(profile);
    try {
      const result = await getSystemPrompt(requestMode);
      studio.systemPromptDefaults[result.profile] = result.system_prompt;
    } catch (error) {
      textarea.value = "";
      if (status) status.textContent = "Unavailable";
      if (summaryStatus) summaryStatus.textContent = "Unavailable";
      showToast(error.code || "System Prompt unavailable", error.message, error.details);
      return;
    } finally {
      loadingPrompts.delete(profile);
    }
  }
  const draft = textarea.closest("[data-settings-view]") ? promptEdits(studio.customSystemPrompts).get(profile) : undefined;
  const value = draft ?? savedSystemPrompt(profile);
  if (textarea.value !== value) textarea.value = value;
  textarea.disabled = false;
  updateSystemPromptState(textarea);
}

function syncSystemPromptEditors() {
  return Promise.all([
    syncSystemPromptEditor("standard"),
    syncSystemPromptEditor("image"),
    syncSystemPromptEditor("reference"),
    syncSystemPromptEditor("music3"),
    syncSystemPromptEditor("music3_lyrics"),
  ]);
}

function setSystemPromptProfile(profile) {
  if (!studio) return;
  studio.settingsPromptProfile = profile === "image" ? "image" : profile === "reference" ? "reference" : "standard";
  studio.root.querySelectorAll("[data-system-prompt-profile]").forEach((button) => {
    const selected = button.dataset.systemPromptProfile === studio.settingsPromptProfile;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  studio.root.querySelectorAll("[data-system-prompt-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.systemPromptPanel !== studio.settingsPromptProfile;
  });
  syncSystemPromptEditor(studio.settingsPromptProfile);
}

function visitSettings(page) {
  closeRuntimeMenus();
  setOtherModelsPopover(false);
  studio.root.querySelector("[data-settings-scroll]").scrollTop = 0;
  if (["prompts", "preferences", "storage"].includes(page)) {
    studio.settingsPane = page;
    syncSettingsNavigation(studio);
    syncOllamaAutoDetection();
    if (page === "prompts") setSystemPromptProfile(studio.settingsPromptProfile);
    return;
  }
  studio.settingsPane = null;
  if (page !== studio.settingsProvider || page !== settingsProviderFor(studio.selectedModel)) {
    selectSettingsProvider(page);
  } else {
    syncSettingsNavigation(studio);
    syncOllamaAutoDetection();
  }
}

function renderPromptHighlights() {
  if (!studio) return;
  const editor = studio.root.querySelector("[data-output]");
  const layer = studio.root.querySelector("[data-prompt-highlights]");
  if (!editor || !layer) return;
  // The textarea scrollbar consumes layout width; the mirror has no scrollbar.
  layer.style.right = `${editor.offsetWidth - editor.clientWidth}px`;
  layer.innerHTML = promptHighlightMarkup(editor.value) + "\n";
  layer.scrollTop = editor.scrollTop;
  layer.scrollLeft = editor.scrollLeft;
}

function syncModifiedState() {
  if (!studio) return;
  const output = studio.root.querySelector("[data-output]");
  const hasBaseline = typeof studio.lastModelPrompt === "string";
  const modified = hasBaseline ? output.value !== studio.lastModelPrompt : true;
  studio.outputModified = modified;
  studio.root.querySelector("[data-undo-edits]").hidden = !modified || !hasBaseline;
}

const STYLE_MODULES = [
  "tokens",
  "themes/dark",
  "themes/light",
  "foundation",
  "shell",
  "workbench",
  "media",
  "composer",
  "editor",
  "floating-media",
  "settings",
  "models",
  "providers",
  "prompts",
  "overlays",
  "music",
  "responsive",
  "sequence",
  "workspace",
  "history",
  "writer_node",
];

function injectStyles() {
  for (const name of STYLE_MODULES) {
    if (document.querySelector(`link[data-h3ps-style="${name}"]`)) continue;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = new URL(`./styles/${name}.css`, import.meta.url).href;
    link.dataset.h3psStyle = name;
    document.head.appendChild(link);
  }
}

function icon(name, size = 16) {
  const paths = {
    prompts: '<path d="M14 3H6Q4 3 4 5V19Q4 21 6 21H18Q20 21 20 19V9L14 3M14 3V9H20M8 12H16M8 16H13"/>',
    preferences: '<path d="M3 7H6M10 7H21M6 7A2 2 0 1 0 10 7A2 2 0 1 0 6 7M3 17H14M18 17H21M14 17A2 2 0 1 0 18 17A2 2 0 1 0 14 17"/>',
    storage: '<path d="M3 14L5 5Q5.5 3.5 7 3.5H17Q19 3.5 19 5L21 14M6 13H18Q21 13 21 16V18Q21 21 18 21H6Q3 21 3 18V16Q3 13 6 13M7 17H7.1M11 17H11.1"/>',
    swap: '<path d="M7 9L12 4L17 9M7 15L12 20L17 15"/>',
    layers: '<path d="M2 7L12 2L22 7L12 12L2 7M2 12L12 17L22 12M2 17L12 22L22 17"/>',
    pulse: '<path d="M2 12H7L10 4L14 20L17 12H22"/>',
    scan: '<path d="M4 8V5Q4 3 6 3H9M15 3H18Q20 3 20 5V8M4 16V19Q4 21 6 21H9M15 21H18Q20 21 20 19V16M2 12H22"/>',
    back: '<path d="M20 12H4M11 5L4 12L11 19"/>',
    generate: '<path d="M4 12h16m-7-7 7 7-7 7"/>',
    addMedia: '<path d="M9 3H5a2 2 0 0 0-2 2v4m12-6h4a2 2 0 0 1 2 2v4M3 15v4a2 2 0 0 0 2 2h4m12-6v4a2 2 0 0 1-2 2h-4M8 12h8m-4-4v8"/>',
    write: '<path d="M4 20l4.25-1.1L20 7.15a2.1 2.1 0 0 0 0-3L19.85 4a2.1 2.1 0 0 0-3 0L5.1 15.75 4 20Zm10-13 3 3M13 20h7"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    clearText: '<path d="M3 6h18m-12 0V3h6v3m-10 0 1 13q0 2 2 2h8q2 0 2-2l1-13M10 10v7m4-7v7"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 15-4-4L5 20"/>',
    video: '<rect x="3" y="5" width="14" height="14" rx="2"/><path d="m17 10 4-2v8l-4-2v-4Z"/>',
    audio: '<path d="M4 12h2m2-4v8m4-12v16m4-13v10m4-7v4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    restorePrompt: '<path d="M8 4 3 9l5 5M3 9h11a6 6 0 0 1 0 12h-2"/>',
    chevron: '<path d="m9 18 6-6-6-6"/>',
    copy: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    play: '<path d="m9 7 8 5-8 5V7Z" fill="currentColor" stroke="none"/>',
    pause: '<path d="M8 6v12M16 6v12" stroke-width="3"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.35 5.65L20 14"/><path d="M20 7v4h-4"/>',
    memory: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
    expand: '<path d="M8 3H3v5m13-5h5v5M8 21H3v-5m13 5h5v-5"/>',
    collapse: '<path d="M8 8H3V3m13 5h5V3M8 16H3v5m13-5h5v5"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
    moon: '<path d="M20.2 15.3A8.5 8.5 0 0 1 8.7 3.8 8.5 8.5 0 1 0 20.2 15.3Z"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    download: '<path d="M12 3v12m0 0 4-4m-4 4-4-4"/><path d="M5 19h14"/>',
    crop: '<path d="M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2"/>',
  };
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" style="--h3ps-icon-size:${size}px" aria-hidden="true">${paths[name] || paths.info}</svg>`;
}

function renderAsset(asset, index, busy) {
  const destructiveDisabled = busy ? "disabled" : "";
  const tagDisabled = busy ? "disabled" : "";
  const draggable = busy ? "false" : "true";
  const visual = asset.status === "missing" ? `<span class="h3ps-book-missing">Missing · Replace</span>` : asset.type === "audio"
    ? audioWave()
    : asset.preview_url
      ? `<span class="h3ps-thumb-backdrop" style="background-image:url('${asset.preview_url}')"></span><img class="h3ps-real-thumb" src="${asset.preview_url}" alt="">`
      : `<div class="h3ps-thumb-art h3ps-tone-${asset.tone || "blue"}"><span></span></div>`;
  const overlay = asset.type === "video" && asset.status !== "missing" ? `<span class="h3ps-play">${icon("play", 18)}</span>` : "";
  const duration = formatDuration(asset.duration);
  return `
    <div class="h3ps-asset" tabindex="0" role="group" aria-label="Media inspector" draggable="${draggable}" data-asset-index="${index}" data-asset-id="${asset.id}" data-replace-label="Replace ${escapeHtml(asset.reference || asset.filename)}">
      <span class="h3ps-asset-preview h3ps-${asset.type}">${visual}${overlay}</span>
      <span class="h3ps-asset-copy">
        <strong>${asset.reference ? `<button type="button" class="h3ps-media-tag is-${asset.type}" data-media-tag="${escapeHtml(asset.reference)}" ${tagDisabled} title="Insert reference at text cursor">${escapeHtml(asset.reference || asset.filename)}</button>` : "Trim required"}</strong>
        <small>${escapeHtml(asset.filename)}</small>
      </span>
      ${duration ? `<span class="h3ps-duration">${duration}</span>` : ""}
      <button class="h3ps-replace-asset" type="button" data-replace-asset="${asset.id}" title="Replace ${escapeHtml(asset.reference || asset.filename)}" aria-label="Replace ${escapeHtml(asset.reference || asset.filename)}" ${destructiveDisabled}>${icon("refresh", 12)}</button>
      <button class="h3ps-remove-asset" type="button" data-remove-asset="${asset.id}" title="Remove ${escapeHtml(asset.reference || asset.filename)}" aria-label="Remove ${escapeHtml(asset.reference || asset.filename)}" ${destructiveDisabled}>${icon("close", 12)}</button>
    </div>`;
}

function referenceComposerAssets() {
  return studio.assets.filter((asset) => asset.mode === "Reference" && mediaVisualDescriptor(asset));
}

function composerAddState() {
  const assets = studio.assets.filter((asset) => asset.mode === "Reference");
  const pictureCount = assets.filter((asset) => asset.type === "image").length;
  if (studio.requestBusy) return { allowed: false, message: "Wait for the current Writer request to finish." };
  if (pictureCount >= 9) return { allowed: false, message: "Remove a Picture before adding the composition." };
  if (assets.length >= 12) return { allowed: false, message: "Remove a reference before adding the composition." };
  return { allowed: true, reference: `<Picture ${pictureCount + 1}>` };
}

function syncComposerControl(mode = studio.mode) {
  const panel = studio.root.querySelector("[data-media-panel-action]");
  if (panel) {
    panel.disabled = !studio.assets.some(asset => ["image", "video", "audio"].includes(asset.type) && asset.content_url);
    panel.title = panel.disabled ? "Add media first" : "Open Media panel";
  }
  const button = studio.root.querySelector("[data-open-composer]");
  if (!button) return;
  const sources = mode === "Reference" ? referenceComposerAssets() : [];
  button.disabled = studio.requestBusy || !sources.length;
  button.title = mode !== "Reference" ? "Switch to Reference mode"
    : studio.requestBusy ? "Wait for the current request to finish"
    : sources.length ? `Compose a new Picture from ${sources.length} media source${sources.length === 1 ? "" : "s"}`
    : "Add a Picture or Video first";
}

async function addComposedPicture({ blob, width, height, mimeType, filename, sources }) {
  const file = new File([blob], filename, { type: mimeType });
  const action = () => uploadMedia(studio.sessionId, "Reference", [file]);
  const result = await action();
  studio.sessionId = result.session_id;
  studio.assets = [...studio.assets, ...result.assets];
  studio.mediaFilter = studio.mediaFilter === "image" ? "image" : "all";
  renderMedia("Reference");
  const added = result.assets[0];
  showToast(
    `${added.reference} added`,
    `Composed from ${sources.length} source${sources.length === 1 ? "" : "s"} · ${width}×${height} PNG.`,
  );
}

function openMediaComposer(trigger) {
  if (studio.mode !== "Reference" || studio.requestBusy) return;
  const assets = referenceComposerAssets();
  if (!assets.length) return;
  setClearMenuOpen(false);
  studio.mediaComposer.open({ assets, trigger: studio.root.querySelector("[data-actions-menu-toggle]") });
}

function notifyMediaCompatibility() {
  const pending=studio.assets.filter(a=>a.status==="needs_edit");
  const total=studio.assets.filter(a=>a.mode==="Reference"&&a.type==="video"&&a.status!=="needs_edit").reduce((sum,a)=>sum+(a.duration||0),0);
  const signature=pending.map(a=>a.id).join("|")+":"+(total>15);
  if(signature===studio.mediaCompatibilityNotice)return;
  studio.mediaCompatibilityNotice=signature;
  const messages=[];
  if(pending.length)messages.push("Trim the video source to 2–15 seconds and Apply to use it as a reference.");
  if(total>15)messages.push("Reference videos exceed 15 seconds in total. Prompt generation is still available; check H3 compatibility.");
  if (!messages.length) {
    hideToast("media-compatibility");
    return;
  }
  const asset = pending[0];
  const action = asset && !studio.requestBusy ? { label:"Open editor", onClick() {
    const source = studio.assets.find(item => item.id === asset.id && item.status === "needs_edit");
    if (source && !studio.requestBusy) {
      const trigger = Array.from(studio.root.querySelectorAll("[data-asset-index]")).find(el => el.dataset.assetId === source.id);
      studio.mediaEditor.open(source, trigger || studio.root.querySelector("[data-actions-menu-toggle]"));
    }
  } } : null;
  showToast(asset ? "Trim the video" : "Reference media", messages.join(" "), null, action,
    {sticky:true, tone:"warning", owner:"media-compatibility"});
}

function assetGrid(assets, visibleAssets, isReference, canAdd, addLabel, busy = studio?.requestBusy) {
  return `<div class="h3ps-assets ${isReference ? "is-reference" : ""}">${visibleAssets.map((asset) => renderAsset(asset, assets.indexOf(asset), busy)).join("")}
        ${canAdd ? `<button class="${assets.length ? "h3ps-add-asset" : "h3ps-empty-drop"}" type="button" data-add-media ${busy ? "disabled" : ""}>${icon("addMedia", 18)}<span>${addLabel}</span><small>Drop files here</small></button>` : ""}
      </div>`;
}

function renderImageInput() {
  const assets = studio.assets.filter(asset => asset.mode === "H3Image");
  const editing = studio.imageTask === "edit";
  const media = studio.root.querySelector("[data-image-media]");
  media.innerHTML = assetGrid(assets, assets, true, assets.length < 16, "Add image");
  studio.root.querySelectorAll("[data-image-task]").forEach(button => {
    const selected = button.dataset.imageTask === studio.imageTask;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-selected", String(selected));
    button.disabled = studio.requestBusy;
  });
  studio.root.querySelector("[data-image-hint]").textContent = editing
    ? "Add the image to edit first, then any references."
    : "Optional · Use photos to guide the prompt.";
  const brief = studio.root.querySelector("[data-image-brief]");
  if (editing) brief.placeholder = "What should change? Mention what to keep.";
  else if (assets.length > 1) brief.placeholder = "Leave blank to combine the images, or say what to take from each.";
  else if (assets.length) brief.placeholder = "Leave blank to describe the image, or say what to take from it.";
  else brief.placeholder = "Describe the image you want to create.";
  bindMediaActions("H3Image", media, media);
}

function renderMedia(mode) {
  studio.book?.changed();
  mode = studio.sequence?.mediaMode(mode) ?? mode;
  const send = studio.root.querySelector("[data-create-node]");
  if (send) send.hidden = !!studio.sequence?.active || !["T2VA","Reference"].includes(mode);
  studio.floatingMedia?.refresh();
  if (mode === "H3Image") renderImageInput();
  else studio.root.querySelector("[data-image-media]").replaceChildren();
  if (mode === "Music3" || mode === "H3Image") {
    studio.root.querySelectorAll("[data-mode]").forEach((button) => button.classList.remove("is-active"));
    syncComposerControl(mode);
    syncModeAvailability();
    return;
  }
  const data = MODES[mode];
  const assets = studio.assets.filter((asset) => asset.mode === mode);
  const media = studio.root.querySelector("[data-h3ps-media]");
  studio.root.querySelector("[data-h3ps-mode-title]").textContent = data.title;
  studio.root.querySelector("[data-h3ps-mode-hint]").textContent = data.hint;
  studio.root.querySelectorAll("[data-mode]").forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
  });

  if (mode === "T2VA") {
    media.innerHTML = `
      <div class="h3ps-empty-drop is-static">
        <span class="h3ps-empty-icon">${icon("write", 20)}</span>
        <strong>Start from a text description</strong>
        <small>T2VA does not use reference media</small>
      </div>`;
  } else {
    const isReference = mode === "Reference";
    const filter = isReference ? studio.mediaFilter : "all";
    const visibleAssets = filter === "all" ? assets : assets.filter((asset) => asset.type === filter);
    const counts = assets.reduce((result, asset) => ({ ...result, [asset.type]: (result[asset.type] || 0) + 1 }), {});
    const filters = isReference ? `
      <div class="h3ps-media-filters" aria-label="Reference type">
        <button type="button" data-media-filter="all" class="${filter === "all" ? "is-active" : ""}">All <b>${assets.length}/12</b></button>
        <button type="button" data-media-filter="image" class="${filter === "image" ? "is-active" : ""}">${icon("image", 13)} Images <b>${counts.image || 0}/9</b></button>
        <button type="button" data-media-filter="video" class="${filter === "video" ? "is-active" : ""}">${icon("video", 13)} Video <b>${counts.video || 0}/3</b></button>
        <button type="button" data-media-filter="audio" class="${filter === "audio" ? "is-active" : ""}">${icon("audio", 13)} Audio <b>${counts.audio || 0}/3</b></button>
      </div>` : "";
    const addLabel = !isReference || filter === "image" ? "Add image" : filter === "video" ? "Add video" : filter === "audio" ? "Add audio" : "Add media";
    const canAdd = isReference || assets.length < data.limit;
    media.innerHTML = filters + assetGrid(assets, visibleAssets, isReference, canAdd, addLabel);
  }
  notifyMediaCompatibility();
  bindMediaActions(mode);
  syncComposerControl(mode);

  syncModeAvailability();
  studio.sequence?.refresh();
}

function setMusicSystemPromptProfile(profile) {
  if (!studio) return;
  studio.musicSystemPromptProfile = profile === "music3_lyrics" ? "music3_lyrics" : "music3";
  studio.root.querySelectorAll("[data-music-system-prompt-profile]").forEach((button) => {
    const selected = button.dataset.musicSystemPromptProfile === studio.musicSystemPromptProfile;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  studio.root.querySelectorAll("[data-music-system-prompt-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.musicSystemPromptPanel !== studio.musicSystemPromptProfile;
  });
  syncSystemPromptEditor(studio.musicSystemPromptProfile);
}

function setMusicSystemPromptEditorOpen(open) {
  if (!studio) return;
  studio.root.querySelector("[data-music-system-prompt-overview]").hidden = open;
  studio.root.querySelector("[data-music-system-prompt-editor]").hidden = !open;
}

function setMusicSystemPromptExpanded(open) {
  if (!studio) return;
  studio.musicSystemPromptExpanded = open;
  const toggle = studio.root.querySelector("[data-music-system-prompt-toggle]");
  toggle.setAttribute("aria-expanded", String(open));
  toggle.classList.toggle("is-open", open);
  studio.root.querySelector("[data-music-system-prompt-details]").hidden = !open;
  if (!open) setMusicSystemPromptEditorOpen(false);
}

function rememberReferenceInsertTarget(editor) {
  if (!studio || studio.mode === "Music3" || !editor) return;
  referenceInsertTarget = { editor, caret: editor.selectionStart ?? editor.value.length };
}

function insertSelectedReference(reference, assetId) {
  if (studio.sequence?.insert(assetId)) return;
  if (studio.mode === "Music3") return;
  const fallback = studio.mode === "H3Image" ? currentBriefTextarea() : studio.root.querySelector("[data-output]");
  const editor = referenceInsertTarget?.editor?.isConnected ? referenceInsertTarget.editor : fallback;
  const target = editor.readOnly ? { editor: currentBriefTextarea(), caret: currentBriefTextarea().selectionStart }
    : editor === referenceInsertTarget?.editor ? referenceInsertTarget : { editor, caret: editor.selectionStart };
  target.editor.setSelectionRange(target.caret, target.caret);
  if (insertReferenceAtCaret(target.editor, reference, target.caret)) {
    rememberReferenceInsertTarget(target.editor);
  }
}

function acceptMediaAssets(assets) {
  const remappers = Object.fromEntries(["Reference", "H3Image"].map(mode =>
    [mode, referenceTextRemapper(studio.assets, assets, mode)]));
  const rewrite = remappers[studio.mode] || remappers.Reference;
  let missing = false;
  const remap = text => {
    const next = rewrite(text);
    if (next !== text && /<Missing (Picture|Video|Audio) [1-9]\d*>/.test(next)) missing = true;
    return next;
  };
  for (const key of ["Reference", "H3Image", "H3ImageEdit"]) {
    const saved = studio.modeDrafts[key];
    if (!saved) continue;
    const rewriteDraft = key === "Reference" ? remappers.Reference : remappers.H3Image;
    studio.modeDrafts[key] = {...saved, brief: rewriteDraft(saved.brief), prompt: rewriteDraft(saved.prompt)};
  }
  if (studio.mode === "Reference" || studio.mode === "H3Image") {
    const brief = studio.mode === "Reference" ? "[data-video-brief]" : "[data-image-brief]";
    for (const selector of [brief, "[data-output]", "[data-refine-instruction]"]) {
      const input = studio.root.querySelector(selector), next = remap(input.value);
      if (next !== input.value) input.value = next;
    }
    studio.lastModelPrompt = remap(studio.lastModelPrompt);
    if (studio.lastModelPrompt != null) studio.lastModelMeta = promptLengthMeta(studio.lastModelPrompt);
    if (studio.refineRestore) {
      studio.refineRestore.prompt = remap(studio.refineRestore.prompt);
      studio.refineRestore.lastModelPrompt = remap(studio.refineRestore.lastModelPrompt);
      studio.refineRestore.meta = promptLengthMeta(studio.refineRestore.prompt);
      if (studio.refineRestore.lastModelPrompt != null) studio.refineRestore.lastModelMeta = promptLengthMeta(studio.refineRestore.lastModelPrompt);
    }
    studio.root.querySelector(".h3ps-editor-meta span:last-child").textContent = promptLengthMeta(studio.root.querySelector("[data-output]").value);
    updateBriefLayout(); renderPromptHighlights(); syncModifiedState(); saveCurrentModeDraft();
  } else if (!studio.book) saveModeDrafts(localStorage, studio.modeDrafts);
  studio.assets = assets;
  if (missing) showToast("Reference removed", "Removed references are marked in your text. Replace or remove them before Generate or Refine.");
}

function bindMediaActions(mode, media = studio.root.querySelector("[data-h3ps-media]"), scope = studio.root) {
  scope.querySelectorAll("[data-media-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      studio.mediaFilter = button.dataset.mediaFilter;
      renderMedia(mode);
    });
  });
  scope.querySelectorAll("[data-asset-index]").forEach((button) => {
    button.addEventListener("keydown",event=>{
      if(event.target===button && ["Enter"," "].includes(event.key)){event.preventDefault();button.click();}
    });
    button.addEventListener("click", (event) => {
      if (event.target.closest("button")) return;
      const asset = studio.assets.find((item) => item.id === button.dataset.assetId);
      if (asset.status === "missing") return chooseMedia(mode,asset.id);
      if(asset.type === "image" || asset.type === "video"){if(!studio.requestBusy)studio.mediaEditor.open(asset,button);}
      else previewAsset(asset);
    });
  });
  scope.querySelectorAll("[data-replace-asset]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      button.blur();
      chooseMedia(mode, button.dataset.replaceAsset);
    });
  });
  scope.querySelectorAll("[data-media-tag]").forEach(button=>{
    button.addEventListener("pointerdown",e=>e.preventDefault());
    button.addEventListener("click",e=>{e.stopPropagation();if(!studio.requestBusy)insertSelectedReference(button.dataset.mediaTag,button.closest("[data-asset-id]")?.dataset.assetId);});
  });
  scope.querySelectorAll("[data-remove-asset]").forEach((button) => {
    button.addEventListener("click", async (event) => {
      event.stopPropagation();
      try {
        const action = () => removeMedia(studio.sessionId, button.dataset.removeAsset);
        const result = await action();
        acceptMediaAssets(result.assets);
        renderMedia(studio.mode);
      } catch (error) {
        showToast(error.code || "Remove failed", error.message, error.details);
      }
    });
  });
  scope.querySelectorAll("[data-add-media]").forEach((button) => {
    button.addEventListener("click", () => chooseMedia(mode));
  });
  scope.querySelectorAll("[data-asset-id]").forEach((card) => {
    card.addEventListener("dragstart", (event) => {
      if (studio.requestBusy) {
        event.preventDefault();
        return;
      }
      studio.draggedAssetId = card.dataset.assetId;
      media.classList.add("is-reordering");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-h3ps-asset", card.dataset.assetId);
      const ghost = document.createElement("canvas");
      ghost.width = ghost.height = 1;
      ghost.style.cssText = "position:fixed;left:-10px;top:-10px;width:1px;height:1px;pointer-events:none";
      studio.root.appendChild(ghost);
      studio.dragGhost = ghost;
      event.dataTransfer.setDragImage(ghost, 0, 0);
      requestAnimationFrame(() => card.classList.add("is-dragging"));
    });
    card.addEventListener("dragend", () => {
      studio.draggedAssetId = null;
      media.classList.remove("is-reordering");
      studio.dragGhost?.remove();
      studio.dragGhost = null;
      scope.querySelectorAll(".is-dragging, .is-drop-before, .is-drop-after, .is-file-replace-target").forEach((item) => item.classList.remove("is-dragging", "is-drop-before", "is-drop-after", "is-file-replace-target"));
    });
    card.addEventListener("dragover", (event) => {
      if (!studio.draggedAssetId && [...(event.dataTransfer.types || [])].includes("Files")) {
        event.preventDefault();
        scope.querySelectorAll(".is-file-replace-target").forEach((item) => item.classList.remove("is-file-replace-target"));
        if (replacementTargetForFileDrop(card.dataset.assetId, fileCountFromDataTransfer(event.dataTransfer))) {
          card.classList.add("is-file-replace-target");
        }
        event.dataTransfer.dropEffect = "copy";
        return;
      }
      if (!studio.draggedAssetId || studio.draggedAssetId === card.dataset.assetId) return;
      scope.querySelectorAll(".is-drop-before, .is-drop-after").forEach((item) => item.classList.remove("is-drop-before", "is-drop-after"));
      const modeAssets = studio.assets.filter((asset) => asset.mode === mode);
      const sourceIndex = modeAssets.findIndex((asset) => asset.id === studio.draggedAssetId);
      const targetIndex = modeAssets.findIndex((asset) => asset.id === card.dataset.assetId);
      const after = sourceIndex < targetIndex;
      card.classList.add(after ? "is-drop-after" : "is-drop-before");
    });
    card.addEventListener("dragleave", (event) => {
      if (!card.contains(event.relatedTarget)) card.classList.remove("is-file-replace-target");
    });
  });
  replaceEventListener(media, "dragover", "media", (event) => {
    event.preventDefault();
    if (studio.draggedAssetId) event.dataTransfer.dropEffect = "move";
  });
  replaceEventListener(media, "drop", "media", async (event) => {
    event.preventDefault();
    if (studio.requestBusy) return;
    const sourceId = event.dataTransfer.getData("application/x-h3ps-asset") || studio.draggedAssetId;
    const targetId = event.target.closest("[data-asset-id]")?.dataset.assetId;
    scope.querySelectorAll(".is-file-replace-target").forEach((item) => item.classList.remove("is-file-replace-target"));
    if (sourceId) {
      if (!targetId || sourceId === targetId) return;
      const modeAssets = studio.assets.filter((asset) => asset.mode === mode);
      const reorderedAssets = moveOntoTarget(modeAssets, sourceId, targetId);
      try {
        const action = () => reorderMedia(studio.sessionId, mode, reorderedAssets.map((asset) => asset.id));
        const result = await action();
        acceptMediaAssets(result.assets);
        renderMedia(studio.mode);
      } catch (error) {
        showToast(error.code || "Reorder failed", error.message, error.details);
      }
      return;
    }
    const files = [...event.dataTransfer.files];
    uploadFiles(mode, files, replacementTargetForFileDrop(targetId, files.length));
  });
}

function previewAsset(asset) {
  if (!asset) return;
  showToast(asset.reference, `${formatDuration(asset.duration)} audio reference loaded.`);
}

function chooseMedia(mode, replaceAssetId = null) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = !replaceAssetId && ["Reference", "FL2VA", "H3Image"].includes(mode);
  input.accept = mode === "Reference" ? "image/*,video/*,audio/*" : "image/*";
  input.addEventListener("change", () => uploadFiles(mode, [...input.files], replaceAssetId));
  input.click();
}

async function uploadFiles(mode, files, replaceAssetId = null) {
  if (!files.length || studio.requestBusy) return;
  const existing = studio.assets.filter((asset) => asset.mode === mode);
  if (mode !== "Reference" && !replaceAssetId && existing.length + files.length > (mode === "H3Image" ? 16 : MODES[mode].limit)) {
    showToast("Image limit reached", mode === "H3Image" ? "Use up to 16 images. Remove a picture or select fewer files." : "Use Replace on the existing image.");
    return;
  }
  const upload = Symbol("upload");
  const message = mode === "H3Image" ? "Preparing image preview…" : "Preparing previews and the ordered contact sheet…";
  showToast("Processing media", message, null, null, {owner:upload, sticky:true, tone:"loading"});
  const session = studio.sessionId;
  const previousAssets = [...studio.assets];
  try {
    const action = () => uploadMedia(studio.sessionId, mode, files, replaceAssetId);
    const result = await action();
    if (studio.sessionId !== session) return;
    studio.sessionId = result.session_id;
    if (replaceAssetId) acceptMediaAssets(result.assets);
    else studio.assets = [...studio.assets, ...result.assets];
    if (audioWasAdded(previousAssets, studio.assets)) {
      showToast(
        "Audio added",
        "The prompt model can't hear audio files. Describe how the audio references should be used in the Creative Brief.",
        null,
        null,
        { durationMs: 6000 },
      );
    }
    renderMedia(studio.mode);
  } catch (error) {
    if (studio.sessionId !== session || error.name === "AbortError") return;
    renderMedia(studio.mode);
    showToast(error.code || "Upload failed", error.message, error.details, null, {tone:"error"});
  } finally {
    hideToast(upload);
  }
}

// The single bottom notice is outside the scrolling editor. An asynchronous
// operation can clear its own notice, but never a newer one (e.g. a failed save).
function bindToast(toast) {
  const update = () => studio.toastClock?.hold(
    toast.matches(":hover, :focus-within") || toast.querySelector("details").open,
  );
  toast.addEventListener("pointerenter", update);
  toast.addEventListener("pointerleave", update);
  toast.addEventListener("focusin", event => {
    if (!toast.contains(event.relatedTarget)) studio.toastReturnFocus = event.relatedTarget;
    update();
  });
  toast.addEventListener("focusout", () => queueMicrotask(update));
  toast.querySelector("details").addEventListener("toggle", update);
  toast.querySelector("[data-toast-dismiss]").onclick = () => hideToast();
}

function showToast(title, message, details = null, action = null, options = {}) {
  const toast = studio.root.querySelector("[data-h3ps-toast]");
  if (options.passive && toast.classList.contains("is-visible")) return;
  studio.toastClock?.stop();
  studio.toastClock = null;
  studio.toastOwner = options.owner;
  const durationMs = Number.isFinite(options.durationMs) ? options.durationMs : null;
  const dismissOnWorkspaceClick = options.dismissOnWorkspaceClick === true
    || (!options.sticky && details != null && durationMs == null);
  const dismissGeneration = (studio.toastDismissGeneration || 0) + 1;
  studio.toastDismissGeneration = dismissGeneration;
  studio.toastDismissOnWorkspaceClick = false;
  setTimeout(() => {
    if (
      studio.toastDismissGeneration === dismissGeneration
      && toast.classList.contains("is-visible")
    ) {
      studio.toastDismissOnWorkspaceClick = dismissOnWorkspaceClick;
    }
  }, 0);
  toast.dataset.tone = options.tone || (details != null ? "warning" : "neutral");
  toast.querySelector("[data-toast-title]").textContent = title;
  toast.querySelector("[data-toast-message]").textContent = message || "";
  const technical = toast.querySelector("[data-toast-details]");
  technical.hidden = details == null;
  technical.open = false;
  technical.querySelector("pre").textContent = details == null ? "" : typeof details === "string" ? details : JSON.stringify(details, null, 2);
  toast.classList.toggle("has-details", details != null);
  toast.classList.toggle("is-tab-undo", options.tabClosed === true);
  const actionButton = toast.querySelector("[data-toast-action]");
  actionButton.hidden = !action;
  actionButton.textContent = action?.label || "";
  // Close first: synchronous actions may immediately show another message.
  actionButton.onclick = action ? () => { hideToast(); action.onClick(); } : null;
  toast.classList.toggle("has-action", Boolean(action));
  toast.classList.toggle("is-persistent", dismissOnWorkspaceClick || !!options.sticky);
  toast.inert = false;
  toast.classList.add("is-visible");
  toast.scrollTop = 0;
  if (options.sticky || (dismissOnWorkspaceClick && durationMs == null)) return;

  const counter = options.tabClosed && toast.querySelector("[data-toast-clock]");
  let remaining = durationMs ?? (action ? 12000 : 2800);
  let deadline, tick, held = false;
  function paint() {
    counter.textContent = String(Math.max(1, Math.ceil((deadline - Date.now()) / 1000)));
  }
  function start() {
    deadline = Date.now() + remaining;
    studio.toastTimer = setTimeout(() => {
      if (studio.toastDismissGeneration === dismissGeneration) hideToast();
    }, remaining);
    if (counter) {
      paint();
      tick = setInterval(paint, 250);
    }
  }
  function stop() {
    clearTimeout(studio.toastTimer);
    clearInterval(tick);
    if (held) options.onHold?.(false, remaining);
  }
  studio.toastClock = {
    stop,
    hold(pause) {
      if (pause === held) return;
      if (pause) {
        remaining = Math.max(0, deadline - Date.now());
        clearTimeout(studio.toastTimer);
        clearInterval(tick);
      } else start();
      held = pause;
      options.onHold?.(held, remaining);
    },
  };
  start();
  studio.toastClock.hold(toast.matches(":hover, :focus-within"));
}

function hideToast(owner) {
  if (!studio || (owner !== undefined && owner !== studio.toastOwner)) return;
  studio.toastClock?.stop();
  studio.toastClock = null;
  studio.toastOwner = null;
  studio.toastDismissOnWorkspaceClick = false;
  const toast = studio.root.querySelector("[data-h3ps-toast]");
  const restore = toast.contains(document.activeElement);
  const actionButton = toast.querySelector("[data-toast-action]");
  actionButton.onclick = null;
  actionButton.textContent = "";
  actionButton.hidden = true;
  toast.classList.remove("is-visible", "is-persistent", "has-action");
  toast.inert = true;
  if (restore && !focusAvailableControl(studio.toastReturnFocus)) focusAvailableControl(studio.root.querySelector(".h3ps-modal"));
  studio.toastReturnFocus = null;
}

function defaultModeDraft(mode) {
  if (mode === "H3Image") return { brief: "", prompt: "" };
  if (mode === "Music3") return MUSIC3_DEFAULT_DRAFT;
  if (mode === "Reference") {
    return { brief: REFERENCE_DEFAULT_BRIEF, prompt: SAMPLE_PROMPT };
  }
  return MODE_DEFAULT_DRAFTS[mode] || MODE_DEFAULT_DRAFTS.T2VA;
}

function currentDraftFields() {
  return {
    brief: currentBriefTextarea().value,
    lyrics: studio.mode === "Music3" ? studio.root.querySelector("[data-music-lyrics]").value : "",
    prompt: studio.root.querySelector("[data-output]").value,
  };
}

function currentBriefTextarea() {
  if (studio.mode === "H3Image") return studio.root.querySelector("[data-image-brief]");
  return studio.root.querySelector(studio.mode === "Music3" ? "[data-music-brief]" : "[data-video-brief]");
}

async function copyPromptText(text, kind = "prompt", button = studio.root.querySelector("[data-copy]")) {
  const field = kind === "sequence" ? null : studio.root.querySelector("[data-output]");
  try {
    await navigator.clipboard.writeText(text);
  } catch (error) {
    const canSelect = field?.value === text && field.getClientRects().length;
    const action = canSelect ? { label:"Select text", onClick() {
      if (field.value === text && focusAvailableControl(field)) field.select();
    } } : null;
    showToast("Copy failed", "Clipboard access was denied. You can still copy the text manually.",
      error.message, action, {sticky:true, tone:"error", owner:"clipboard"});
    return;
  }
  hideToast("clipboard");
  const feedback = button?.querySelector("[data-copy-feedback]");
  if (!feedback) {
    // Icon-only Sequence controls have no label to swap. Keep Undo and errors.
    showToast("Copied", "Sequence text is on your clipboard.", null, null, {passive:true});
    return;
  }
  clearTimeout(feedback.copyTimer);
  feedback.textContent = "Copied";
  feedback.copyTimer = setTimeout(() => { feedback.textContent = ""; }, 2800);
}

function setClearMenuOpen(open) {
  if (!studio) return;
  setSplitMenuOpen(studio.root.querySelector("[data-clear-control]"), open);
}

function clearCurrentPrompts({ notify = true } = {}) {
  if (!studio || studio.requestBusy) return false;
  const draft = clearPromptDraft(currentDraftFields());
  const output = studio.root.querySelector("[data-output]");
  currentBriefTextarea().value = draft.brief;
  output.value = draft.prompt;
  studio.lastModelPrompt = null;
  studio.lastModelMeta = null;
  studio.refineRestore = null;
  studio.root.querySelector("[data-refine-restore]").hidden = true;
  toggleRefine(false);

  studio.root.querySelector(".h3ps-editor-meta span:last-child").textContent = promptLengthMeta(output.value);
  updateBriefLayout();
  renderPromptHighlights();
  syncModifiedState();

  saveCurrentModeDraft();
  if (notify) {
    const detail = studio.mode === "Music3"
      ? "The Music Brief and generated caption were cleared. Lyrics and media were kept."
      : "The Creative Brief and generated prompt were cleared. Media was kept.";
    showToast("Prompts cleared", detail);
  }
  return true;
}

async function clearCurrentMedia({ includePrompts = false } = {}) {
  if (!studio || studio.requestBusy) return false;
  const mode = studio.sequence?.mediaMode(studio.mode) ?? studio.mode;
  const workspace = draftKey(studio.mode);
  const sequence = studio.sequence?.active;
  const submitted = includePrompts ? currentDraftFields() : null;
  try {
    const action = () => clearMedia(studio.sessionId, mode);
    const result = await action();
    const current = includePrompts ? currentDraftFields() : null;
    const clearPrompts = includePrompts && workspace === draftKey(studio.mode) && sequence === studio.sequence?.active
      && current.brief === submitted.brief && current.prompt === submitted.prompt;
    acceptMediaAssets(result.assets);
    renderMedia(studio.mode);
    if (clearPrompts) {
      clearCurrentPrompts({ notify: false });
      const detail = studio.mode === "Music3"
        ? "Media, Music Brief and generated caption were removed. Lyrics were kept."
        : "Media, Creative Brief and generated prompt were removed.";
      showToast("Everything cleared", detail);
    } else {
      showToast("Media cleared", includePrompts ? "Your current prompts were kept because the workspace changed."
        : "The temporary session files were removed.");
    }
    return true;
  } catch (error) {
    showToast(error.code || "Clear failed", error.message, error.details);
    return false;
  }
}

function saveCurrentModeDraft() {
  if (!studio || !isPersistedDraftMode(studio.mode)) return;
  studio.modeDrafts[draftKey(studio.mode)] = currentDraftFields();
  if (studio.book) studio.book.changed();
  else saveModeDrafts(localStorage, studio.modeDrafts);
}

function stashCurrentModeDraft() {
  if (!studio) return;
  saveCurrentModeDraft();
}

function saveTextDraft() {
  if (studio.requestBusy) return;
  try {
    const sequence = studio.sequence.active;
    const mode = sequence ? "Reference" : studio.mode;
    const media = studio.assets.filter(a => a.mode === mode).map(a => `${a.reference || a.type}: ${a.filename}`);
    if (sequence) {
      const state = studio.sequence.state, name = id => studio.assets.find(a => a.id === id)?.filename || "Missing media";
      if (state.first) media.push(`First frame: ${name(state.first)}`);
      if (state.last) media.push(`Last frame: ${name(state.last)}`);
      state.references.forEach(id => media.push(`Sequence reference: ${name(id)}`));
      state.chunks.forEach((c,i) => {
        c.additions.forEach(id => media.push(`Chunk ${i+1} reference: ${name(id)}`));
        c.exclusions.forEach(id => media.push(`Chunk ${i+1} excludes: ${name(id)}`));
      });
    }
    const profile = mode === "Reference" ? "reference" : mode === "H3Image" ? "image" : "standard";
    const value = draftFile(sequence ? "sequence" : "single", sequence ? studio.sequence.state : {
      mode, imageTask:studio.imageTask, ...currentDraftFields(), duration:studio.durationSeconds, aspectRatio:studio.aspectRatio,
      instructions:studio.customSystemPrompts[profile] ?? null,
    }, media);
    const blob = new Blob([JSON.stringify(value,null,2)], {type:"application/json"});
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href=url; link.download=draftFilename(value.kind); link.click();
    setTimeout(()=>URL.revokeObjectURL(url), 1000);
  } catch(error) { showToast("Save draft", error.message); }
}

async function loadTextDraft(value) {
  if (studio.requestBusy) return;
  try {
    if (!await studio.book.importDraft(value)) return;
    if (value.kind !== "sequence") {
      const mode = value.content.mode;
      const profile = mode === "Reference" ? "reference" : mode === "H3Image" ? "image" : "standard";
      promptEdits(studio.customSystemPrompts).delete(profile);
      if (value.content.instructions === null) delete studio.customSystemPrompts[profile];
      else studio.customSystemPrompts[profile] = value.content.instructions;
      saveCustomSystemPrompts(localStorage,studio.customSystemPrompts);
      refreshWriterNodes();
      syncSystemPromptEditors();
    }
    showToast("Opened in a new tab", "Media is not included. Reattach and assign original references before generating.",
      value.media.length ? {references:value.media} : null);
  } catch (error) { showToast("Load draft",error.message); }
}

function updateBriefLayout() {
  if (!studio) return;
  const brief = currentBriefTextarea();
  const compactHeight = window.innerHeight <= 800;
  const largeCanvas = window.innerWidth >= 3000 && window.innerHeight >= 1600;
  const minimumHeight = compactHeight ? 80 : largeCanvas ? 125 : 105;
  const counter = brief.closest(".h3ps-brief").querySelector(".h3ps-char-count");
  counter.textContent = `${brief.value.length.toLocaleString()}${studio.mode === "Music3" ? " / 2,000" : " characters"}`;
  const resize = studio.briefSizes?.get(brief);
  if (resize) return resize();
  fitTextarea(brief, minimumHeight, 2);
  brief.style.overflowY = "hidden";
}

function updateMusicLyricsCount() {
  if (!studio) return;
  const lyrics = studio.root.querySelector("[data-music-lyrics]");
  lyrics.closest(".h3ps-brief").querySelector(".h3ps-char-count").textContent = `${lyrics.value.length.toLocaleString()} / 4,000`;
}

function draftKey(mode) {
  return mode === "H3Image" && studio.imageTask === "edit" ? "H3ImageEdit" : mode;
}

function restoreModeDraft(mode) {
  if (!studio) return;
  const draft = studio.modeDrafts[draftKey(mode)] || defaultModeDraft(mode);
  const output = studio.root.querySelector("[data-output]");
  currentBriefTextarea().value = draft.brief;
  if (mode === "Music3") studio.root.querySelector("[data-music-lyrics]").value = draft.lyrics || "";
  output.value = draft.prompt;
  studio.lastModelPrompt = draft.prompt;
  studio.lastModelMeta = promptLengthMeta(studio.lastModelPrompt ?? draft.prompt);
  studio.refineRestore = null;
  studio.root.querySelector("[data-refine-restore]").hidden = true;
  studio.lyricsRestore = null;
  studio.root.querySelector("[data-lyrics-refine-restore]").hidden = true;
  studio.root.querySelector(".h3ps-editor-meta span:last-child").textContent = promptLengthMeta(output.value);
  updateBriefLayout();
  updateMusicLyricsCount();
  renderPromptHighlights();
  syncModifiedState();
  studio.book?.restoreVariant();
}

function syncWorkspace() {
  if (!studio) return;
  const music = studio.mode === "Music3";
  const image = studio.mode === "H3Image";
  studio.root.classList.toggle("is-image", image);
  studio.root.classList.toggle("is-music", music);
  studio.root.querySelectorAll("[data-workspace]").forEach((button) => {
    const selected = button.dataset.workspace === (music ? "music" : image ? "image" : "video");
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  studio.root.querySelector("[data-video-modes]").hidden = music || image;
  studio.root.querySelector("[data-image-modes]").hidden = !image;
  studio.root.querySelector("[data-video-inputs]").hidden = music || image;
  studio.root.querySelector("[data-image-inputs]").hidden = !image;
  const actions = studio.root.querySelector(image ? "[data-image-inputs] .h3ps-section-heading" : "[data-video-inputs] .h3ps-section-actions");
  actions.append(studio.root.querySelector("[data-clear-control]"));
  studio.root.querySelectorAll("[data-draft-save], [data-draft-load], [data-draft-separator]").forEach(item => { item.hidden = image; });
  studio.root.querySelector("[data-music-inputs]").hidden = !music;
  const outputLabel = music ? "Generated caption" : "Generated prompt";
  studio.root.querySelector("[data-output-label]").textContent = outputLabel;
  studio.root.querySelector("[data-output-mobile-label]").textContent = outputLabel;
  studio.root.querySelector("[data-output]").setAttribute("aria-label", outputLabel);
  studio.root.querySelector("[data-copy-label]").textContent = music ? "Copy caption" : "Copy prompt";
  studio.root.querySelector("[data-generate-label]").textContent = music ? "Generate caption" : "Generate prompt";
  studio.root.querySelector("[data-refine-media-note]").textContent = music ? "Lyrics stay separate" : image ? "" : "No media re-upload";
  studio.root.querySelector("[data-refine-title]").textContent = music ? "Refine caption" : "Refine prompt";
  studio.root.querySelector("[data-refine-helper]").textContent = music ? "Describe the musical change" : "Describe only what should change";
  studio.root.querySelector("[data-refine-instruction]").placeholder = music
    ? "For example: keep the verses sparse and let the final chorus open wider."
    : image ? "For example: keep the composition and change the lighting to late afternoon."
    : "For example: make the camera movement slower and keep the ending more ambiguous.";
  if (!music && !image) rememberReferenceInsertTarget(studio.root.querySelector("[data-output]"));
  else referenceInsertTarget = null;

  if (music) {
    syncSystemPromptEditor("music3");
    syncSystemPromptEditor("music3_lyrics");
  } else {
    toggleLyricsRefine(false);
    setMusicSystemPromptExpanded(false);
  }
  syncModeAvailability();
}

function syncModeAvailability() {
  if (!studio?.root) return;
  const textOnlyDirect = isTextOnlyDirectModel(studio.selectedModel);
  studio.root.querySelectorAll("[data-mode]").forEach((control) => {
    const unavailable = !isGenerationModeAvailable(studio.selectedModel, control.dataset.mode);
    control.disabled = studio.requestBusy || unavailable;
    control.setAttribute("aria-disabled", String(control.disabled));
    control.title = unavailable && textOnlyDirect
      ? "This Direct GGUF is text-only. Add its matching mmproj to enable visual modes."
      : "";
  });
  studio.root.querySelectorAll("[data-workspace]").forEach((control) => {
    control.disabled = studio.requestBusy;
    control.setAttribute("aria-disabled", String(control.disabled));
    control.title = "";
  });
}

function validSingleDuration() {
  if (studio.sequence?.active || ["H3Image","Music3"].includes(studio.mode) || studio.durationSeconds <= MAX_VIDEO_SECONDS) return true;
  showToast("Choose a shorter clip","This draft still has "+studio.durationSeconds+" seconds. Set 1–"+MAX_VIDEO_SECONDS+" seconds, or use Sequence for longer videos.");
  studio.root.querySelector("[data-duration-fix]")?.focus();
  return false;
}

function generationModeIsAvailable() {
  if (studio.mode === "H3Image" && studio.assets.some(asset => asset.mode === "H3Image") && studio.selectedModel?.capabilities?.images === false) {
    showToast("Vision model required", "Select a prompt model that can see the attached photo, or remove the photo to write from text.");
    return false;
  }
  if (isGenerationModeAvailable(studio.selectedModel, studio.mode)) return true;
  showToast(
    "Text-only Direct GGUF",
    "Use T2VA, H3 Image or Music3, or add the matching mmproj to enable visual modes.",
  );
  return false;
}

function disarmDraftDefaults() {
  if (!studio) return;
  clearTimeout(studio.draftDefaultsTimer);
  studio.draftDefaultsArmed = false;
  const label = studio.root.querySelector("[data-restore-default-drafts-label]");
  if (label) label.textContent = "Restore default drafts";
}

function restoreDefaultDrafts(event) {
  event.stopPropagation();
  if (!studio.draftDefaultsArmed) {
    studio.draftDefaultsArmed = true;
    studio.root.querySelector("[data-restore-default-drafts-label]").textContent = "Click again to confirm";
    clearTimeout(studio.draftDefaultsTimer);
    studio.draftDefaultsTimer = setTimeout(disarmDraftDefaults, 5000);
    return;
  }
  disarmDraftDefaults();
  studio.modeDrafts = {};
  studio.book?.resetVariants();
  if (!studio.book) saveModeDrafts(localStorage, studio.modeDrafts);
  restoreModeDraft(studio.mode);
  studio.book?.changed(true);
  showToast("Default drafts restored", "Other tabs, media and saved entries are unchanged.");
}

function thinkingFallbackMessage(result, outputLabel) {
  if (
    result.thinking_budget_reduced
    && studio.selectedModel?.family === "gguf"
    && Number(result.context_tokens || 0) < 24_576
  ) {
    return `Thinking used all the space available in the selected context. The ${outputLabel} was completed in standard mode. A larger Context setting can give Thinking more room.`;
  }
  return `Thinking used its full token budget. The ${outputLabel} was completed in standard mode.`;
}

function setGenerationState(state, label, detail) {
  const button = studio.root.querySelector("[data-generate]");
  const status = studio.root.querySelector("[data-status]");
  const statusDetail = studio.root.querySelector("[data-status-detail]");
  const busy = state === "busy";
  const wasBusy = studio.requestBusy;
  studio.requestBusy = busy;
  syncModeAvailability();
  studio.root.querySelectorAll("[data-draft-save], [data-draft-load], [data-clear-media], [data-clear-menu-toggle], [data-actions-menu-toggle], [data-clear-action]").forEach((control) => { control.disabled = busy; });
  if (busy) setClearMenuOpen(false);
  studio.root.querySelector("[data-lyrics-refine-toggle]").disabled = busy;
  const comfyMemory = studio.root.querySelector("[data-comfy-memory-action]");
  comfyMemory.disabled = busy || !HOST_CAPABILITIES.comfyMemory;
  comfyMemory.title = busy
    ? "Available after the active Writer request finishes"
    : "Unload models held by ComfyUI without clearing cached workflow results";
  button.classList.toggle("is-cancel", busy);
  if (!busy || !wasBusy) button.innerHTML = generationButtonMarkup(icon, busy, studio.mode === "Music3" ? "Generate caption" : "Generate prompt");
  renderMedia(studio.mode);
  syncLifecycleActions();
  status.hidden = !busy;
  status.classList.toggle("is-busy", busy);
  if (busy) {
    if (label === "Generating") {
      studio.generationDotCount = ((studio.generationDotCount || 0) % 3) + 1;
      status.querySelector("strong").textContent = `${label}${".".repeat(studio.generationDotCount)}`;
    } else {
      studio.generationDotCount = 0;
      status.querySelector("strong").textContent = label;
    }
    statusDetail.textContent = detail;
  } else {
    studio.generationDotCount = 0;
  }
}

function updatePromptResidency(status) {
  const residency = status?.prompt_residency;
  if (!residency) return;
  studio.promptResidency = {
    direct: residency.direct?.loaded ? { modelId: residency.direct.model_id || null } : null,
    external: Array.isArray(residency.external?.targets) ? residency.external.targets : [],
    ollama: Array.isArray(residency.ollama?.models) ? residency.ollama.models.filter(Boolean) : [],
  };
}

function selectedModelSupportsVramHandoff() {
  const model = studio?.selectedModel;
  return ["gguf", "external"].includes(model?.family)
    || (model?.family === "ollama" && isLocalOllamaHost(studio.ollamaHost));
}

function vramHandoffIsEnabled() {
  if (!VRAM_HANDOFF_SUPPORTED) return false;
  if (studio) return studio.vramHandoff;
  const preferences = loadUserPreferences(localStorage);
  return preferences?.vram_handoff === true;
}

function vramHandoffOllamaHost() {
  return studio?.ollamaHost || loadOllamaHost(localStorage);
}

function writerAutoVramApplies() {
  return vramHandoffIsEnabled() && selectedModelSupportsVramHandoff();
}

function writerAttemptIsCurrent(token) {
  return token == null || vramHandoffCoordinator.isWriterAttemptCurrent(token);
}

async function prepareWriterVram(token, job) {
  if (token == null) return true;
  studio.vramHandoffInFlight = true;
  if (!job) setGenerationState("busy", "Freeing VRAM", "Preparing ComfyUI memory for the prompt model");
  try {
    await releaseComfyVramWhenIdle({
      getStatus,
      freeComfyVram,
      ollamaHost: job?.ollamaHost ?? studio.ollamaHost,
      isCurrent: () => !job?.cancelled && writerAttemptIsCurrent(token),
      onStatus: (status) => {
        studio.gpuMemory = status.gpu_memory || studio.gpuMemory;
        updatePromptResidency(status);
      },
    });
    return writerAttemptIsCurrent(token);
  } catch (error) {
    if (error.code !== "WRITER_PREPARATION_CANCELLED") {
      showToast("Auto VRAM could not prepare memory", error.message, error.details);
    }
    if (!job) setGenerationState("idle", "", "");
    return false;
  } finally {
    studio.vramHandoffInFlight = false;
  }
}

async function prepareWriterRequest(job) {
  hideToast("generation");
  const token = (job?.auto ?? writerAutoVramApplies()) ? vramHandoffCoordinator.beginWriterAttempt() : null;
  if (!await inspectDirectRuntime(job?.model) || !writerAttemptIsCurrent(token) || job?.cancelled) return false;
  if (!await prepareWriterVram(token, job)) return false;
  if (writerAttemptIsCurrent(token)) return true;
  if (!job) setGenerationState("idle", "", "");
  return false;
}

function markActiveWriterRequest(job) {
  studio.writerActivity = (studio.writerActivity || 0) + 1;
  const model = job?.model || studio.selectedModel;
  studio.root.querySelector("[data-ready-status]").textContent = "";
  studio.activeRequestFamily = model.family;
  studio.activeRequestModelId = model.family === "ollama" ? model.remote_model : model.id;
  studio.activeRequestOllamaHost = model.family === "ollama" ? (job?.ollamaHost ?? studio.ollamaHost) : null;
  studio.activeRequestLifecycle = model.lifecycle_supported;
}

function clearActiveWriterRequest() {
  studio.activeRequestLifecycle = null;
  studio.activeRequestFamily = null;
  studio.activeRequestModelId = null;
  studio.activeRequestOllamaHost = null;
}

async function unloadWriterModelsBeforeQueue(signal) {
  if (studio?.book?.queue?.busy) studio.book.queue.interrupt("Superseded by ComfyUI Queue · not resubmitted");
  const ollamaHost = studio?.activeRequestOllamaHost || vramHandoffOllamaHost();
  const activeRequest = vramHandoffCoordinator.activeWriterRequest();
  const activeFamily = studio?.activeRequestFamily;
  const activeLocal = activeFamily === "gguf"
    || (activeFamily === "external" && studio?.activeRequestLifecycle)
    || (activeFamily === "ollama" && isLocalOllamaHost(studio?.activeRequestOllamaHost || ollamaHost));
  const requiredTargets = [];
  if (activeRequest && activeLocal) {
    const target = {
      family: activeFamily,
      model_id: studio.activeRequestModelId,
      ollama_host: activeFamily === "ollama" ? (studio.activeRequestOllamaHost || ollamaHost) : null,
    };
    if(activeFamily === "external") requiredTargets.push(target);
    const result = await unloadModel(target);
    if (result?.unload_requested === false) throw new Error("Prompt Writer could not stop and unload its local model.");
    try { await activeRequest; } catch {}
  }
  signal?.throwIfAborted();
  await unloadWriterModels({
    signal,
    requiredTargets,
    getStatus,
    unloadModel,
    ollamaHost,
    onStatus: (status) => { if (studio) updatePromptResidency(status); },
  });
  if (studio) syncLifecycleActions();
}

function showVramHandoffQueueError(error) {
  const message = error.message || "Prompt Writer could not release its local model.";
  if (studio?.root.classList.contains("is-open")) {
    showToast("Queue continuing without VRAM release", message, error.details);
  } else {
    app.extensionManager?.toast?.add({severity:"warn", summary:"Auto VRAM: Queue continuing", detail:message, life:8000});
  }
}

function lifecycleTargets() {
  const targets = [];
  if (studio.promptResidency.direct) targets.push({ family: "gguf", modelId: studio.promptResidency.direct.modelId });
  studio.promptResidency.ollama.forEach((modelId) => targets.push({ family: "ollama", modelId, endpoint: studio.ollamaHost }));
  const selected = studio.selectedModel;
  const external = (studio.promptResidency.external || []).filter(t => t.writer_owned || t.model_id === selected?.id);
  if (selected?.family === "external" && selected.lifecycle_supported && !external.some(t => t.model_id === selected.id)) {
    external.push({model_id:selected.id, state:"unknown", writer_owned:false});
  }
  external.forEach(target => targets.push({family:"external", modelId:target.model_id, state:target.state, writerOwned:target.writer_owned}));
  return targets;
}

function lifecycleButtonMarkup(target, { stop = false } = {}) {
  const provider = target.family === "external" ? "external" : target.family === "ollama" ? "ollama" : "direct";
  const disabled = target.family === "external" && (["loading","unloading","unloaded"].includes(target.state) || (target.state === "unknown" && !target.writerOwned));
  const label = target.state === "unloading" ? "Unloading…" : target.state === "loading" ? "Loading…" : stop ? "Stop & unload" : target.family === "external" ? "Unload" : target.family === "ollama" ? "Unload Ollama" : "Unload Direct";
  const title = stop
    ? "Cancel the active request and unload its prompt model"
    : `Unload ${target.modelId || (target.family === "ollama" ? "the Ollama model" : "the Direct model")}`;
  return `<button class="h3ps-memory-action h3ps-prompt-lifecycle-action" type="button" data-lifecycle-family="${target.family}" ${disabled ? "disabled" : ""} ${target.modelId ? `data-lifecycle-model="${escapeHtml(target.modelId)}"` : ""} data-lifecycle-stop="${stop}" title="${escapeHtml(title)}"><span class="h3ps-provider-icon" data-provider-icon="${provider}" aria-hidden="true"></span>${label}</button>`;
}

function syncLifecycleActions() {
  const slot = studio.root.querySelector("[data-prompt-lifecycle-actions]");
  const directStatus = studio.root.querySelector("[data-model-lifecycle]");
  if (directStatus) directStatus.hidden = !studio.promptResidency.direct;
  const activeFamily = studio.activeRequestFamily;
  const activeLocal = (studio.requestBusy || studio.book?.queue?.busy) && (["gguf", "ollama"].includes(activeFamily) || (activeFamily === "external" && studio.activeRequestLifecycle));
  const activeTarget = activeLocal && activeFamily !== "external" ? { family: activeFamily, modelId: studio.activeRequestModelId } : null;
  const background = lifecycleTargets().filter((target) => {
    if (!activeTarget) return true;
    if (activeTarget.family === "gguf" && target.family === "gguf") return false;
    return target.family !== activeTarget.family || target.modelId !== activeTarget.modelId;
  });
  const backgroundMarkup = background.length > 1
    ? `<details class="h3ps-prompt-models-menu"><summary class="h3ps-memory-action">${icon("memory", 15)}Prompt models · ${background.length}</summary><span>${background.map((target) => lifecycleButtonMarkup(target)).join("")}</span></details>`
    : background.map((target) => lifecycleButtonMarkup(target)).join("");
  slot.innerHTML = `${activeTarget ? lifecycleButtonMarkup(activeTarget, { stop: true }) : ""}${backgroundMarkup}`;
  slot.querySelectorAll("[data-lifecycle-family]").forEach((button) => {
    if (studio.book?.queue?.busy && button.dataset.lifecycleStop !== "true") button.disabled = true;
    button.addEventListener("click", runLifecycleAction);
  });
}

async function releaseComfyVram({ retry = null, requiredFreeMb = null } = {}) {
  if (!HOST_CAPABILITIES.comfyMemory) return;
  const button = studio.root.querySelector("[data-comfy-memory-action]");
  if (button.disabled || studio.comfyVramReleaseInFlight) return;
  let shouldRetry = false;
  studio.comfyVramReleaseInFlight = true;
  button.disabled = true;
  button.innerHTML = `<span class="h3ps-spinner"></span>Releasing…`;
  try {
    const before = await getStatus(studio.ollamaHost);
    const beforeFree = Number(before.gpu_memory?.free_mb);
    const requiredFree = requiredFreeMb == null ? null : Number(requiredFreeMb);
    if (typeof retry !== "function" && requiredFree == null && comfyVramIsAlreadyEmpty(before)) {
      studio.gpuMemory = before.gpu_memory || studio.gpuMemory;
      showToast("No ComfyUI models loaded", "VRAM is already free for Prompt Writer.");
      return;
    }
    await freeComfyVram();

    let latest = before;
    let targetReached = vramReleaseReachedTarget(beforeFree, beforeFree, requiredFree);
    for (let attempt = 0; attempt < 60 && !targetReached; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      latest = await getStatus(studio.ollamaHost);
      const currentFree = Number(latest.gpu_memory?.free_mb);
      targetReached = vramReleaseReachedTarget(beforeFree, currentFree, requiredFree);
    }
    studio.gpuMemory = latest.gpu_memory || studio.gpuMemory;
    const afterFree = Number(latest.gpu_memory?.free_mb);
    const releasedMb = Number.isFinite(beforeFree) && Number.isFinite(afterFree) ? Math.max(0, afterFree - beforeFree) : 0;
    if (typeof retry === "function") {
      shouldRetry = targetReached;
      if (!targetReached) {
        const freeText = Number.isFinite(afterFree) ? `${(afterFree / 1024).toFixed(1)} GB is free.` : "Free VRAM could not be measured.";
        const requiredText = Number.isFinite(requiredFree) ? ` About ${(requiredFree / 1024).toFixed(1)} GB is required.` : "";
        showToast("VRAM release is still completing", `${freeText}${requiredText} Generate again after ComfyUI finishes unloading.`);
      }
    } else if (releasedMb >= 64) {
      showToast("ComfyUI VRAM released", `${(releasedMb / 1024).toFixed(1)} GB freed. Workflow and cached node results were kept.`);
    } else {
      showToast("ComfyUI VRAM release requested", "No immediate VRAM change was detected. No workflow model may be loaded, or an active workflow must finish first.");
    }
  } catch (error) {
    showToast("VRAM release failed", error.message);
  } finally {
    studio.comfyVramReleaseInFlight = false;
    button.disabled = false;
    button.innerHTML = `${icon("memory", 15)}Free ComfyUI VRAM`;
    syncLifecycleActions();
  }
  if (shouldRetry) await retry();
}

function showVramRetry(error, retry) {
  const freeGb = Number(error.details?.free_mb) / 1024;
  const requiredGb = Number(error.details?.required_free_mb) / 1024;
  const message = Number.isFinite(freeGb) && Number.isFinite(requiredGb)
    ? `${freeGb.toFixed(1)} GB is free; this runtime needs about ${requiredGb.toFixed(1)} GB.`
    : error.message;
  const action = !HOST_CAPABILITIES.comfyMemory || writerAutoVramApplies()
    ? null
    : { label: "Free ComfyUI VRAM & retry", onClick: () => releaseComfyVram({ retry, requiredFreeMb: error.details?.required_free_mb }) };
  showToast("Not enough free VRAM", message, null, action, {owner:"generation", tone:"error", sticky:true});
}

async function runLifecycleAction(event) {
  const button = event.currentTarget;
  if (button.disabled) return;
  studio.writerActivity = (studio.writerActivity || 0) + 1;
  const family = button.dataset.lifecycleFamily;
  const modelId = button.dataset.lifecycleModel || null;
  const stop = button.dataset.lifecycleStop === "true";
  if (stop && !studio.book?.queue?.busy) setGenerationState("busy", "Stopping & unloading", "Cancelling the request and unloading its prompt model");
  button.disabled = true;
  if (family === "external") {
    const target = studio.promptResidency.external?.find(t => t.model_id === modelId);
    if (target) target.state = "unloading";
    button.textContent = "Unloading…";
  }
  try {
    await unloadModel({ family, model_id: modelId, ollama_host: family === "ollama" ? (stop ? studio.activeRequestOllamaHost : studio.ollamaHost) : null });
    if (family === "gguf") studio.promptResidency.direct = null;
    else if(family === "external" && !stop) studio.promptResidency.external = (studio.promptResidency.external||[]).map(t=>t.model_id===modelId ? {...t,state:"unloaded",writer_owned:false} : t);
    else if(family === "ollama") studio.promptResidency.ollama = studio.promptResidency.ollama.filter((name) => name !== modelId);
    showToast(
      stop ? "Stop & unload requested" : family === "external" ? "External model unloaded" : family === "ollama" ? "Ollama model unloaded" : "Direct model unloaded",
      stop ? "The request will stop and release its model at the next safe point." : "GPU memory used by the prompt model was released.",
    );
  } catch (error) {
    if (family === "external") {
      const target = studio.promptResidency.external?.find(t => t.model_id === modelId);
      if (target) target.state = "unknown";
    }
    showToast(error.code || "Unload failed", error.message, error.details);
  } finally {
    button.disabled = false;
    syncLifecycleActions();
  }
}

function generatedNotice(result, external, mode, refined = false) {
  // Timing and speed are already in the editor. Keep the completion message
  // with any cleanup or format warning instead of replacing it immediately.
  const title = mode === "Music3" ? "Caption ready" : refined ? "Prompt rewritten" : "Prompt ready";
  let note = "";
  if (result.thinking_fallback) {
    note = thinkingFallbackMessage(result, "final prompt");
  } else if (result.format_repair_applied) {
    const repairDetail = result.format_repair_multimodal
      ? "the existing uploaded references were checked again and the prompt was corrected"
      : `${result.format_repair_method} corrected it without re-uploading media`;
    note = `The first draft failed ${result.format_repair_reason}; ${repairDetail}.`;
  } else if (result.format_repair_failure) {
    note = `The first draft failed ${result.format_repair_reason}; the safe repair was rejected because ${result.format_repair_failure}.`;
  }
  if (result.lifecycle_warning) {
    showToast("Model cleanup", [title + ".", result.lifecycle_warning, note].filter(Boolean).join(" "),
      null, null, {tone:"warning", sticky:true, owner:"generation"});
  } else if (note) {
    showToast(title, note, null, null, {tone:"warning", dismissOnWorkspaceClick: true});
  } else {
    // Successful completion needs a live announcement, not a second banner.
    const reasoning = result.api_provider ? "Reasoning provider managed" : external ? null : `Thinking ${result.thinking ? "on" : "off"}`;
    studio.root.querySelector("[data-ready-status]").textContent =
      [title, `${result.total_seconds.toFixed(1)}s`, reasoning].filter(Boolean).join(" · ");
  }
  studio.desktopNotifications.notify("Generation finished. Your prompt is ready.");
}

function generationError(error, retry) {
  if (error.code !== "GENERATION_CANCELLED") studio.desktopNotifications.notify("Generation failed. Open Writer for details.");
  if (error.code === "GENERATION_CANCELLED") {
    showToast("Generation cancelled", "The active request stopped.");
  } else if (error.code === "INSUFFICIENT_FREE_VRAM") {
    showVramRetry(error, retry);
  } else if (error.code === "EXTERNAL_VISION_REQUIRED") {
    showToast("Vision model required", `${error.message} ${error.details?.suggestion || ""}`.trim());
  } else if (error.code === "CONTEXT_BUDGET_EXCEEDED" && error.details?.suggested_context_profile && studio.selectedModel?.family === "gguf") {
    const target = error.details.suggested_context_profile;
    const targetLabel = CONTEXT_LABELS[target] || target;
    showToast(
      "More context is needed",
      `This request needs at least ${targetLabel} context. ${CONTEXT_LABELS[studio.contextProfile]} cannot fit the current references.`,
      null,
      { label: `Use ${targetLabel}`, onClick: () => {
        studio.contextProfile = target;
        rememberRuntimePreferences();
        saveUserPreferences(localStorage, studio);
        syncRuntimeSummary();
        syncThinkingAvailability();
      } },
      {owner:"generation", tone:"warning", sticky:true},
    );
  } else {
    showToast(error.code || "Generation failed", error.message, error.details);
  }
}

// Single and Image reuse the host's provider checks and model ownership. Only
// the request payload is frozen, never the active editor or the model picker.
function workInference() {
  return {
    memory:HOST_CAPABILITIES.comfyMemory, lifecycle:syncLifecycleActions, meta:formatGenerationMeta, cancel,
    build(type) {
      if (!validSingleDuration()) return;
      const model = studio.selectedModel;
      if (!model) return showToast("No prompt model selected", "Choose a local model, connect llama.cpp, or configure an API provider.");
      if (!model.runtime_ready) return showToast("Model setup is incomplete", model.setup_message || "Check model settings.");
      if (!generationModeIsAvailable()) return;
      const fields = currentDraftFields();
      const instruction = studio.root.querySelector("[data-refine-instruction]").value.trim();
      if (type === "refine" && (!fields.prompt.trim() || !instruction)) {
        showToast("Refine prompt", "Add a prompt and describe the changes you want.");
        return;
      }
      const payload = (type === "refine" ? buildRefinePayload : buildGeneratePayload)(studio,{
        creativeBrief:fields.brief, currentPrompt:fields.prompt, instruction, seed:newGenerationSeed(),
      });
      return { payload:structuredClone(payload), model:{...model}, ollamaHost:studio.ollamaHost, auto:writerAutoVramApplies() };
    },
    prepare:prepareWriterRequest,
    run(job) {
      markActiveWriterRequest(job);
      syncLifecycleActions();
      const request = job.entry.type === "refine" ? refine(job.payload) : generate(job.payload);
      return vramHandoffCoordinator.trackWriterRequest(request);
    },
    async settle(job) {
      clearActiveWriterRequest();
      try { updatePromptResidency(await getStatus(job.ollamaHost)); } catch {}
      syncLifecycleActions();
    },
    paint(result,job) {
      renderPromptHighlights();
      if (studio.selectedModel?.id === job.model.id) syncRuntimeSummary(result);
    },
    notice(job,result,applied) {
      if (applied) generatedNotice(result,job.model.family === "external",job.entry.mode,job.entry.type === "refine");
      else {
        const history = studio.book.historyView;
        const action = history?.canReveal(job.entry) ? {label:"Open History", onClick:() => history.reveal(job.entry)} : null;
        const note = job.entry.name + " changed during generation. Your edits are intact.";
        showToast("New result in History", [note, result.lifecycle_warning].filter(Boolean).join(" "), null, action,
          {sticky:true, tone:result.lifecycle_warning ? "warning" : "neutral"});
        studio.desktopNotifications.notify("Generation finished. The result is in History.");
      }
    },
    error(job,error) {
      if (error.code === "WRITE_FAILED") return; // Workspace already shows Retry.
      const sameWork = () => studio.book.queue.owns(job);
      if (sameWork()) generationError(error,() => sameWork() && studio.book.queue.submit(job.entry.type));
      else showToast("Request failed · " + job.entry.name, error.message, error.details);
    },
  };
}

async function startGenerationPreview() {
  if (studio.book?.queue?.handles()) return studio.book.queue.submit("generate");
  if (studio.vramHandoffInFlight) return;
  if (studio.requestBusy) {
    setGenerationState("busy", "Cancelling", "Stopping after the current token");
    await cancel();
    return;
  }
  if (!validSingleDuration()) return;
  if (!studio.selectedModel) {
    showToast("No prompt model selected", "Choose a local model, connect llama.cpp, or configure an API provider.");
    return;
  }
  if (!studio.selectedModel.runtime_ready) {
    showToast("Model setup is incomplete", studio.selectedModel.setup_message || `Missing: ${studio.selectedModel.missing_dependencies.join(", ")}. Open the model menu to finish setup.`);
    return;
  }
  if (!generationModeIsAvailable()) return;
  const workspace = draftKey(studio.mode);
  const output = studio.root.querySelector("[data-output]");
  const originalPrompt = output.value;
  const session = studio.sessionId, brief = currentBriefTextarea().value;
  if (!await prepareWriterRequest()) return;
  if (session !== studio.sessionId || currentBriefTextarea().value !== brief) return;
  const modelName = studio.selectedModel.name.split("/").pop();
  const external = studio.selectedModel.family === "external";
  const apiProvider = studio.selectedModel.family === "api";
  const remote = external || apiProvider;
  markActiveWriterRequest();
  const generationDetail = external ? `${modelName} · the server may load its model if idle` : apiProvider ? `${modelName} · ${studio.selectedModel.api_preset}` : modelName;
  setGenerationState("busy", remote ? "Contacting provider" : "Loading model", generationDetail);
  let pollingActive = true;
  studio.statusTimer = setInterval(async () => {
    try {
      const status = await getStatus(studio.ollamaHost);
      if (!pollingActive) return;
      const labels = { loading_model: remote ? "Contacting provider" : "Loading model", processing_media: "Processing references", generating: "Generating", cancelling: "Cancelling" };
      if (labels[status.phase]) setGenerationState("busy", labels[status.phase], generationDetail);
    } catch {}
  }, 650);
  try {
    if (draftKey(studio.mode) !== workspace) return;
    const result = await vramHandoffCoordinator.trackWriterRequest(generate(buildGeneratePayload(studio, {
      creativeBrief: currentBriefTextarea().value,
      lyrics: studio.mode === "Music3" ? studio.root.querySelector("[data-music-lyrics]").value : "",
      seed: newGenerationSeed(),
    })));
    if (session !== studio.sessionId || currentBriefTextarea().value !== brief) {
      showToast("Prompt kept", "The brief or Writer session changed during generation.");
      return;
    }
    if (draftKey(studio.mode) !== workspace || output.value !== originalPrompt) {
      showToast("Prompt kept", "The workspace or prompt changed during generation.");
      return;
    }
    output.value = result.prompt;
    studio.lastModelPrompt = result.prompt;
    renderPromptHighlights();
    studio.lastModelMeta = formatGenerationMeta(result);
    syncRuntimeSummary(result);
    studio.root.querySelector(".h3ps-editor-meta span:last-child").textContent = studio.lastModelMeta;
    syncModifiedState();
    saveCurrentModeDraft();
    studio.refineRestore = null;
    studio.root.querySelector("[data-refine-restore]").hidden = true;
    generatedNotice(result,external,studio.mode);
  } catch (error) {
    generationError(error,startGenerationPreview);
  } finally {
    pollingActive = false;
    clearInterval(studio.statusTimer);
    studio.statusTimer = null;
    try {
      const status = await getStatus(studio.ollamaHost);
      updatePromptResidency(status);
    } catch {}
    clearActiveWriterRequest();
    setGenerationState("idle", "", "");
  }
}

function modelVramLabel(model) {
  if (["external", "api"].includes(model?.family)) return "";
  const name = model?.name?.toLowerCase() || "";
  if (/e4b/.test(name)) return "8 GB VRAM";
  if (/12b/.test(name) && /q4/.test(name)) return "12 GB VRAM";
  if (/12b/.test(name)) return "16 GB VRAM";
  if (/26b/.test(name)) return "24 GB VRAM";
  if (/31b/.test(name)) return "32 GB VRAM";
  return "";
}

function detectedVramTier() {
  const totalMb = studio.gpuMemory?.total_mb;
  if (!Number.isFinite(totalMb)) return null;
  const totalGb = totalMb / 1024;
  if (totalGb >= 31) return 32;
  if (totalGb >= 23) return 24;
  if (totalGb >= 15) return 16;
  if (totalGb >= 11) return 12;
  if (totalGb >= 7) return 8;
  return null;
}

function renderModelSetupRows() {
  const tier = detectedVramTier();
  return studio.modelSetup.map((model, index) => {
    const modelSize = model.vram_gb ? `${model.vram_gb} GB VRAM` : "Large model · measure locally";
    const contextLabel = ({ low: "8K", standard: "16K", extended: "24K", large: "32K", maximum: "48K" })[model.recommended_context] || "Auto";
    const fits = tier !== null && model.vram_gb === tier;
    const runtimeLabel = HOST_CAPABILITIES.windowed && model.minimum_runtime ? ` · llama-cpp-python ${model.minimum_runtime}+` : "";
    return `
    <div class="h3ps-model-setup-row ${fits ? "fits-detected-vram" : ""}" ${fits ? 'title="Fits the detected total VRAM tier"' : ""}>
      <span><strong>${escapeHtml(model.name)}</strong><small>${modelSize} · ${contextLabel}${runtimeLabel}${fits ? " · Fits detected VRAM" : ""}</small><small class="h3ps-model-source">${escapeHtml(model.source_label)}</small></span>
      <span class="h3ps-model-files"><button type="button" data-model-files-toggle="${index}">Files ↗</button><span data-model-files-menu="${index}" hidden><a href="${model.model_url}" target="_blank" rel="noopener noreferrer">Model file ↗</a><a href="${model.projector_url}" target="_blank" rel="noopener noreferrer">Projector file ↗</a></span></span>
    </div>`;
  }).join("");
}

function modelDiscoveryDetails() {
  const roots = studio.modelDiscovery?.roots || [];
  if (!roots.length) return "";
  const lines = [];
  for (const root of roots) {
    lines.push(root.path);
    lines.push(`  Model GGUF: ${root.model_files.length}`);
    for (const path of root.model_files) lines.push(`    ${path}`);
    lines.push(`  Vision projector GGUF: ${root.projector_files.length}`);
    for (const path of root.projector_files) lines.push(`    ${path}`);
    for (const issue of root.issues) lines.push(`  Issue: ${issue}`);
  }
  return lines.join("\n");
}

function renderModelScanDetails() {
  const discovery = modelDiscoveryDetails();
  return discovery ? `<details class="h3ps-model-scan"><summary>Scan details</summary><pre>${escapeHtml(discovery)}</pre></details>` : "";
}

function renderModelSetup() {
  const directory = studio.modelDirectory || "ComfyUI/models/LLM/";
  return `
    <div class="h3ps-settings-message">
      ${setupArt("folder")}
      <div><strong>Add a GGUF model</strong>
        <p>Place the model in the folder below, then select Refresh. For image or video references, add a matching vision projector beside it.</p>
        <button type="button" class="h3ps-model-path" data-copy-model-path title="Copy model folder"><code>${escapeHtml(directory)}</code>${icon("copy", 15)}</button>
      </div>
    </div>`;
}

function directRuntimeActionCommand() {
  const actions = studio.ggufRuntimeDiagnostics?.actions || {};
  const onboarding = studio.ggufRuntimeDiagnostics?.onboarding || {};
  if (actions.tested_environment === true && typeof actions.install_or_upgrade_command === "string") {
    return actions.install_or_upgrade_command;
  }
  return onboarding.tested_environment === true && typeof onboarding.install_command === "string"
    ? onboarding.install_command
    : "";
}

function renderDirectRuntimeCommand(command, action = "installation") {
  if (!command) return "";
  return `<p>Windows Portable · NVIDIA · PyTorch CUDA 13.x</p>
    <p>Close ComfyUI. Open PowerShell in your ComfyUI Portable folder containing <code>python_embeded</code>. Run this command:</p>
    <div class="h3ps-direct-runtime-command"><code>${escapeHtml(command)}</code><button type="button" data-copy-direct-runtime-command="${escapeHtml(command)}" aria-label="Copy ${escapeHtml(action)} command">${icon("copy", 14)} Copy</button></div>
    <p>Restart ComfyUI, then check Settings › Direct GGUF.</p>`;
}

function renderDirectRuntimeStatus() {
  const diagnostics = studio.ggufRuntimeDiagnostics;
  if (!diagnostics) {
    return studio.ggufRuntimeDiagnosticsLoading
      ? `<section class="h3ps-direct-runtime-state is-checking"><header><span><small>Runtime</small><strong>Checking llama-cpp-python…</strong></span></header></section>`
      : "";
  }
  const onboarding = diagnostics.onboarding || {};
  if (onboarding.state === "ready") return "";
  if (onboarding.state === "missing") {
    const command = directRuntimeActionCommand();
    return `<section class="h3ps-direct-runtime-state is-missing">
      <header>${icon("memory",21)}<strong>Install llama-cpp-python</strong></header>
      ${command ? "" : `<p>llama-cpp-python is not installed. Use the installation guide for a wheel matching your Python environment and GPU. Install it in the Python that runs ComfyUI, then restart ComfyUI. Ollama and API providers work without it.</p>`}
      ${renderDirectRuntimeCommand(command)}
      <div class="h3ps-direct-runtime-links"><a href="${INSTALLATION_GUIDE_URL}" target="_blank" rel="noopener noreferrer">Installation guide ↗</a><a href="${TROUBLESHOOTING_GUIDE_URL}" target="_blank" rel="noopener noreferrer">Troubleshooting guide ↗</a></div>
    </section>`;
  }
  const version = diagnostics.package_version ? ` Version ${escapeHtml(diagnostics.package_version)} was detected.` : "";
  return `<section class="h3ps-direct-runtime-state is-broken">
    <header><span><small>Runtime</small><strong>llama-cpp-python is installed, but the runtime is not usable.</strong></span></header>
    <p>The installed package does not match the Direct GGUF runtime requirements.${version}</p>
    <a href="${TROUBLESHOOTING_GUIDE_URL}" target="_blank" rel="noopener noreferrer">Troubleshooting ↗</a>
  </section>`;
}

function localRuntimeLabel() {
  const diagnostics = studio?.ggufRuntimeDiagnostics;
  if (!diagnostics) return "Local GGUF · llama-cpp-python";
  if (diagnostics.status !== "ok") return "Runtime could not be inspected";
  const offload = diagnostics.gpu_offload === true
    ? "GPU offload available"
    : diagnostics.gpu_offload === false
      ? "GPU offload unavailable"
      : "Runtime detected";
  const version = diagnostics.package_version ? ` ${diagnostics.package_version}` : "";
  return `${offload === "Runtime detected" ? `Runtime${version} detected` : `${offload}${version}`}${diagnostics.backend ? ` · ${diagnostics.backend}` : ""}`;
}

function syncSelectedModelSourceLabel() {
  if (!studio) return;
  const localModel = studio.selectedModel?.family === "gguf"
    ? studio.selectedModel
    : studio.models.find((model) => model.family === "gguf" && model.runtime_ready) || studio.models.find((model) => model.family === "gguf");
  studio.root.querySelector("[data-model-source-label]").textContent = localModel ? localRuntimeLabel() : "No compatible Direct GGUF model";
  studio.root.querySelector("[data-active-model-source]").textContent = studio.selectedModel?.family === "external"
    ? "External server"
    : studio.selectedModel?.family === "ollama"
      ? "Ollama · local service"
      : studio.selectedModel?.family === "api"
        ? `${studio.selectedModel.api_preset} · API provider`
      : studio.selectedModel
        ? localRuntimeLabel()
        : "No prompt model";
}

function syncActiveModelSummary(runtimeSummary = null) {
  if (!studio) return;
  const model = studio.selectedModel;
  const modelIcon = studio.root.querySelector("[data-active-model-icon]");
  const providerIcon = model?.family === "external"
    ? "external"
    : model?.family === "ollama"
      ? "ollama"
      : model?.family === "api"
        ? `api-${model.api_preset || studio.apiProviderConfig?.preset || "custom"}`
        : "direct";
  modelIcon.textContent = "";
  modelIcon.dataset.providerIcon = providerIcon;
  studio.root.querySelector("[data-active-model-name]").textContent = model ? model.name.split("/").pop() : "No compatible prompt model";
  studio.root.querySelector("[data-active-model-source]").textContent = model?.family === "external"
    ? "External server"
    : model?.family === "ollama"
      ? "Ollama · local service"
      : model?.family === "api"
        ? `${model.api_preset} · API provider`
      : model ? localRuntimeLabel() : "Open Settings to configure";
  if (runtimeSummary != null) studio.root.querySelector("[data-active-runtime-summary]").textContent = runtimeSummary;
}

async function inspectDirectRuntime(model = studio.selectedModel) {
  if (model?.family !== "gguf") return true;
  if (!studio.ggufRuntimeDiagnostics) {
    try {
      await loadGGUFRuntimeDiagnostics();
    } catch (error) {
      showToast("Runtime could not be inspected", "The package preflight was unavailable. Generation will continue with the existing runtime behavior.", error.details || error.message);
      return true;
    }
    syncSelectedModelSourceLabel();
  }

  const diagnostics = studio.ggufRuntimeDiagnostics;
  const blocking = diagnostics.onboarding?.state === "broken" || diagnostics.status === "crashed" || diagnostics.status === "unavailable";
  if (blocking) {
    const warning = diagnostics.warnings?.[0];
    showToast(
      warning ? "Native runtime configuration issue" : "Native runtime compatibility check failed",
      warning?.message || diagnostics.message,
      diagnostics,
    );
    return false;
  }
  if (diagnostics.status !== "ok" && !studio.runtimeWarningShown) {
    studio.runtimeWarningShown = true;
    showToast("Runtime could not be inspected", diagnostics.message, diagnostics);
  } else if (diagnostics.gpu_offload === false && !studio.runtimeWarningShown) {
    studio.runtimeWarningShown = true;
    showToast("GPU offload unavailable", "This llama.cpp build may generate on CPU and can be much slower. Install a GPU-enabled wheel that matches ComfyUI's Python and runtime.", diagnostics);
  }
  return true;
}

function renderOtherModelsTrigger() {
  return `
    <button class="h3ps-other-models-trigger" type="button" data-other-models-toggle aria-expanded="false">
      ${icon("layers",16)} Browse verified models
    </button>`;
}

function renderExternalServerControl() {
  const connected = studio.externalModel;
  const config = studio.externalServerConfig || { url: "http://127.0.0.1:8080", model: "" };
  const title = connected ? connected.name.split("/").pop() : "External llama.cpp server";
  const contextLabel = connected?.context_verified !== false && Number.isFinite(connected?.server_context_tokens)
    ? ` · ${Math.round(connected.server_context_tokens / 1024)}K context`
    : "";
  const state = connected
    ? `${connected.endpoint}${contextLabel}`
    : studio.externalServerError
      ? "Saved server is offline"
      : "Connect to a model already running in llama-server";
  return `
    <div class="h3ps-external-connection ${connected ? "is-connected" : ""}">
      <div class="h3ps-external-connection-status">
        <span class="h3ps-provider-icon" data-provider-icon="external" aria-hidden="true"></span>
        <span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(state)}</small></span>
        <em>${connected ? "Connected" : studio.externalServerError ? "Offline" : "Not connected"}</em>
      </div>
      <form data-external-server-form>
        <label><span>Server URL</span><input name="url" type="url" value="${escapeHtml(config.url)}" placeholder="http://127.0.0.1:8080" required></label>
        <label><span>Model ID <em>optional</em></span><input name="model" type="text" value="${escapeHtml(config.model)}" placeholder="Required when the server lists multiple models"></label>
        <label><span>API key <em>optional</em></span><input name="api_key" type="password" autocomplete="off" placeholder="Blank reuses the key held in server memory"></label>
        <small>Localhost only. Context and KV cache stay server-managed. Model lifecycle controls require a llama.cpp router.</small>
        <div><button type="button" data-external-server-disconnect ${connected || studio.externalServerConfig ? "" : "hidden"}>Disconnect</button><span></span><button type="submit">${connected ? "Reconnect" : "Connect"}</button></div>
      </form>
    </div>`;
}

function ollamaModels() {
  return Array.isArray(studio.ollamaStatus?.compatible_models) ? studio.ollamaStatus.compatible_models : [];
}

function ollamaModelForSettings() {
  const models = ollamaModels();
  if (studio.selectedModel?.family === "ollama" && studio.selectedModel.endpoint === studio.ollamaHost) {
    return models.find((model) => model.id === studio.selectedModel.id) || studio.selectedModel;
  }
  return models.find((model) => model.remote_model === studio.ollamaModelName) || models[0] || null;
}

function ollamaHostControlMarkup(hostValue = studio.ollamaHost) {
  const custom = !isLocalOllamaHost(studio.ollamaHost);
  return `<details class="h3ps-ollama-host-settings" data-ollama-host-settings ${studio.ollamaHostSettingsOpen ? "open" : ""}>
    <summary>${custom ? "Remote host" : "Local host"} · <code>${escapeHtml(studio.ollamaHost)}</code><span>${icon("write",14)} Change host</span></summary>
    <form data-ollama-host-form>
      <label><span>Host URL</span><input name="host" type="url" value="${escapeHtml(hostValue)}" placeholder="${DEFAULT_OLLAMA_HOST}" required></label>
      <button type="submit">Apply</button>
    </form>
    <small>Keep the default URL for Ollama on this computer. Remote hosts must allow connections from this machine.</small>
  </details>`;
}

function ollamaDetectedTier() {
  const totalMb = studio.gpuMemory?.total_mb;
  if (!Number.isFinite(totalMb)) return null;
  return detectedVramTier() || "under-8";
}

function renderOllamaModelTiers(status) {
  const tiers = Array.isArray(status.model_tiers) ? status.model_tiers : [];
  if (!tiers.length) return "";
  const detected = isLocalOllamaHost(studio.ollamaHost) ? ollamaDetectedTier() : null;
  const fits = tier => detected === "under-8" ? !tier.vram_tiers?.length : detected && tier.vram_tiers?.includes(detected);
  const current = tiers.find(tier => tier.model === studio.ollamaTier) || tiers.find(fits) || tiers[0];
  const command = `ollama pull ${current.model}`;
  return `<div class="h3ps-ollama-tier">
    <label>Choose a model for your GPU<select data-ollama-tier>${tiers.map(tier =>
      `<option value="${escapeHtml(tier.model)}" ${tier === current ? "selected" : ""}>${escapeHtml(tier.model)} · ${escapeHtml(tier.label)}${fits(tier) ? " (Detected)" : ""}</option>`
    ).join("")}</select></label>
    <div class="h3ps-direct-runtime-command"><code>${escapeHtml(command)}</code><button type="button" data-copy-ollama-command="${escapeHtml(command)}" aria-label="Copy ${escapeHtml(command)}">${icon("copy", 14)} Copy</button></div>
    <p>Run the command in Terminal or PowerShell${isLocalOllamaHost(studio.ollamaHost) ? "" : " on the Ollama host"}. Refresh when the download finishes.</p>
    <details class="h3ps-ollama-storage-help" data-ollama-storage-help ${studio.ollamaStorageHelpOpen ? "open" : ""}><summary>Need models on another drive?</summary>
      <p>Ollama manages one global model store. Set <code>OLLAMA_MODELS</code> before pulling a model, then restart Ollama. <a href="https://docs.ollama.com/windows#changing-model-location" target="_blank" rel="noopener noreferrer">Official instructions ↗</a></p>
    </details>
  </div>`;
}

function renderOllamaProviderControl(hostValue) {
  const status = studio.ollamaStatus;
  const models = ollamaModels();
  const remote = !isLocalOllamaHost(studio.ollamaHost);
  const missing = status?.state === "not_installed";
  const failed = status?.state === "error";
  const online = !failed && (status?.state === "ready" || status?.running === true);
  const state = !status ? "Checking…" : missing ? "Not installed" : failed ? "Check failed" : online ? "Connected" : "Offline";
  const refresh = `<button type="button" class="h3ps-secondary-button" data-ollama-refresh>${icon("refresh",14)} Refresh</button>`;
  const header = `<header class="h3ps-settings-title">
    <span><strong>Ollama</strong> <em class="h3ps-settings-state" data-tone="${online ? "ready" : !status || missing ? "idle" : "warn"}">${state}</em></span>
    ${online ? refresh : ""}
  </header>${ollamaHostControlMarkup(hostValue)}`;
  if (!status) return header;
  if (!online || failed) {
    const title = failed ? "Ollama could not be inspected" : missing ? "Get Ollama" : remote ? "Check the Ollama host" : "Open Ollama to reconnect";
    const hint = failed ? status.error?.message || "The service returned an unexpected response."
      : missing ? "Install the desktop app and open it once, or connect to Ollama on another computer."
      : remote ? "Make sure Ollama is running on that computer and the host address is correct."
      : "Ollama is installed, but the service isn’t responding. Open the app and Writer will reconnect automatically.";
    return `${header}<div class="h3ps-settings-message">
      ${setupArt(missing ? "download" : "disconnected")}
      <div><strong>${title}</strong><p>${escapeHtml(hint)}</p>
        ${missing ? `<a class="h3ps-ollama-primary" href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">Official download ↗</a>` : ""}
        <button type="button" class="${missing ? "h3ps-secondary-button" : "h3ps-ollama-primary"}" data-ollama-refresh>${icon("refresh",14)} ${failed ? "Try again" : "Check now"}</button>
      </div>
    </div>`;
  }
  if (!models.length) {
    return `${header}<div class="h3ps-ollama-model-state">
      <strong>No compatible models</strong>
      <p>Ollama needs a model that supports both vision and text generation.</p>
      ${renderOllamaModelTiers(status)}
    </div>`;
  }
  const selected = ollamaModelForSettings();
  const tested = selected?.tested_for_h3 === true;
  const addModelOpen = studio.ollamaAddModelOpen === true;
  const meta = [selected.remote_model === selected.name ? "" : selected.remote_model, selected.parameter_size, selected.quantization_level].filter(Boolean).join(" · ");
  return `${header}<div class="h3ps-ollama-ready">
    <div class="h3ps-model-subhead"><strong>Prompt model</strong>
      <button class="h3ps-ollama-add-model-toggle" type="button" data-ollama-add-model aria-expanded="${String(addModelOpen)}">${addModelOpen ? "Hide models" : "+ Add model"}</button>
    </div>
    <div class="h3ps-ollama-model-select h3ps-model-choice">
      ${modelGlyph("ollama")}
      <span class="h3ps-choice-copy"><strong>${escapeHtml(selected.name)}</strong><small>${escapeHtml(meta)}</small></span>
      <span class="h3ps-choice-badge">${icon("image",15)} Vision</span>
      <span class="h3ps-choice-badge">${tested ? icon("check",15) + " H3 tested" : "Compatible · not yet H3-tested"}</span>${icon("swap",17)}
      <select aria-label="Ollama prompt model" data-ollama-model>${models.map((model) => `<option value="${escapeHtml(model.remote_model)}" ${model.remote_model === selected?.remote_model ? "selected" : ""}>${escapeHtml(model.name)}${model.parameter_size ? ` · ${escapeHtml(model.parameter_size)}` : ""}${model.quantization_level ? ` · ${escapeHtml(model.quantization_level)}` : ""}</option>`).join("")}</select>
    </div>
    <p>${icon("pulse",15)} ${selected?.thinking_detected ? "Thinking detected" : "Standard generation"}${status.version ? " · Ollama " + escapeHtml(status.version) : ""}</p>
    ${addModelOpen ? `<div class="h3ps-ollama-add-model"><strong>Choose another tested model</strong>${renderOllamaModelTiers(status)}</div>` : ""}
  </div>`;
}

const API_PROVIDER_UI = {
  gemini: { name: "Gemini", icon: "api-gemini", note: "Google API", keyUrl: "https://aistudio.google.com/api-keys" },
  openai: { name: "OpenAI", icon: "api-openai", note: "OpenAI API", keyUrl: "https://platform.openai.com/api-keys" },
  openrouter: { name: "OpenRouter", icon: "api-openrouter", note: "Multi-provider gateway", keyUrl: "https://openrouter.ai/settings/keys" },
  custom: { name: "Custom", icon: "api-custom", note: "Generic OpenAI-compatible", keyUrl: null },
};

function apiProviderModelForSettings() {
  if (studio.selectedModel?.family === "api") {
    return studio.apiProviderModels.find((model) => model.id === studio.selectedModel.id) || studio.selectedModel;
  }
  const requested = studio.apiProviderConfig?.model_id;
  return studio.apiProviderModels.find((model) => model.remote_model === requested)
    || studio.apiProviderModels.find((model) => model.capabilities?.images === true)
    || studio.apiProviderModels[0]
    || null;
}

function apiSamplingMarkup(model, config) {
  const allowed = model?.sampling_parameters || [];
  const values = safeApiSampling(config.sampling, allowed);
  if (!allowed.length) return `<details class="h3ps-api-sampling"><summary>Sampling · provider defaults</summary><p>This provider/model uses managed sampling or does not advertise supported controls.</p></details>`;
  return `<details class="h3ps-api-sampling"><summary>Sampling · ${Object.keys(values).length ? "custom" : "provider defaults"}</summary>
    <p>Leave a field empty to use the provider default. Changes apply to the next Generate or Refine request.</p>
    <form data-api-sampling-form><div class="h3ps-api-sampling-fields">${API_SAMPLING_FIELDS.map(({ name, label, min, max, step }) => `<label><span>${label}</span><input type="number" name="${name}" min="${min}" ${max == null ? "" : `max="${max}"`} step="${step}" value="${values[name] ?? ""}" placeholder="${allowed.includes(name) ? "Provider default" : "Not supported"}" ${allowed.includes(name) ? "" : "disabled"}></label>`).join("")}</div>
    <small>${config.preset === "custom" ? "Custom endpoints may reject parameters their model does not support. Clear that field if the provider rejects it." : "Available controls come from the model's reported capabilities."}</small>
    <div class="h3ps-api-actions"><button type="button" data-api-sampling-reset>Reset to provider defaults</button><button type="submit">Save sampling</button></div></form></details>`;
}

function saveApiSampling(form, reset = false) {
  if (!reset && !form.reportValidity()) return;
  const allowed = apiProviderModelForSettings()?.sampling_parameters || [];
  const values = {};
  if (!reset) for (const name of allowed) {
    const input = form.elements.namedItem(name);
    if (input && input.value !== "") values[name] = input.valueAsNumber;
  }
  studio.apiProviderConfig.sampling = safeApiSampling(values, allowed);
  saveApiProviderConfig(localStorage, studio.apiProviderConfig);
  renderInferenceSettings();
  const panel = studio.root.querySelector(".h3ps-api-sampling");
  if (panel) {
    panel.open = true;
    panel.querySelector(reset ? "[data-api-sampling-reset]" : '[type="submit"]')?.focus();
  }
  showToast("Sampling saved", reset ? "Using provider defaults." : "Applies to the next API request.");
}

function renderApiProviderControl() {
  const config = studio.apiProviderConfig;
  const selectedPreset = API_PROVIDER_UI[config.preset] || API_PROVIDER_UI.gemini;
  const providerMetadata = studio.apiProviderPresets.find((provider) => provider.id === config.preset) || {};
  const connection = studio.apiProviderConnection;
  const model = apiProviderModelForSettings();
  const providerChoices = Object.entries(API_PROVIDER_UI).map(([id, provider]) => `
    <button type="button" class="h3ps-api-preset ${id === config.preset ? "is-selected" : ""}" data-api-preset="${id}">
      <span class="h3ps-provider-icon" data-provider-icon="${provider.icon}" aria-hidden="true"></span><span><strong>${provider.name}</strong><small>${provider.note}</small></span>${icon("check", 13)}
    </button>`).join("");
  const header = `<header class="h3ps-settings-title"><strong>API providers</strong><small>Connect a hosted provider or an OpenAI-compatible endpoint.</small></header>`;
  const disclosure = `<div class="h3ps-api-disclosure"><strong>What leaves this computer</strong><p>The provider receives your brief, H3 instructions, prepared images and one derived contact sheet per video in the current manifest. Original videos and audio bytes are not uploaded.</p>${config.preset === "openrouter" ? "<small>OpenRouter forwards the request to an upstream model provider with its own data policy.</small>" : ""}</div>`;
  const policyLinks = [
    providerMetadata.pricing_url ? `<a href="${escapeHtml(providerMetadata.pricing_url)}" target="_blank" rel="noopener noreferrer">Pricing ↗</a>` : "",
    providerMetadata.privacy_url ? `<a href="${escapeHtml(providerMetadata.privacy_url)}" target="_blank" rel="noopener noreferrer">Data policy ↗</a>` : "",
  ].filter(Boolean).join("");
  if (connection) {
    const models = studio.apiProviderModels.length ? studio.apiProviderModels : model ? [model] : [];
    return `${header}<div class="h3ps-api-layout">
      <div class="h3ps-api-preset-list">${providerChoices}</div>
      <div class="h3ps-api-setup">
        <div class="h3ps-api-connected">
          <span class="h3ps-provider-icon" data-provider-icon="${selectedPreset.icon}" aria-hidden="true"></span>
          <span><strong>${escapeHtml(connection.provider_name)}</strong><small>${escapeHtml(connection.base_url)} · ${escapeHtml(connection.key_hint || "no key")}${connection.compatibility_profile === "lm_studio" ? " · LM Studio detected" : ""}</small></span>
          <em>${connection.connection_verified ? "Connected" : "Configured"}</em>
        </div>
        <label class="h3ps-api-model-select"><span>Model</span><select data-api-model>${models.map((item) => `<option value="${escapeHtml(item.remote_model)}" ${item.remote_model === model?.remote_model ? "selected" : ""}>${escapeHtml(item.name)}${item.model_context_limit ? ` · ${Math.round(item.model_context_limit / 1024)}K` : ""}</option>`).join("")}</select></label>
        <div class="h3ps-api-badges"><span class="${model?.capabilities?.images ? "is-ready" : ""}">${model?.capabilities?.images ? "Vision" : "Text only / unknown"}</span><span>${config.preset === "gemini" ? `Thinking ${escapeHtml(connection.reasoning_effort || "minimal")}` : "Reasoning provider managed"}</span><span>Provider managed</span></div>
        <div class="h3ps-api-actions"><span>${policyLinks}</span><button type="button" data-api-model-refresh>${icon("refresh", 13)} Refresh models</button><button type="button" data-api-disconnect>Disconnect</button></div>
        ${apiSamplingMarkup(model, config)}
        ${disclosure}
        <p class="h3ps-api-cancel-note">Stop aborts H3's connection. The remote provider may continue processing or billing.</p>
      </div>
    </div>`;
  }
  return `${header}<div class="h3ps-api-layout">
    <div class="h3ps-api-preset-list">${providerChoices}</div>
    <form class="h3ps-api-setup" data-api-provider-form>
      <div class="h3ps-api-intro"><strong>Connect ${selectedPreset.name}</strong><p>One shared Chat Completions backend. Provider-specific fields are applied by the selected preset.</p></div>
      ${config.preset === "custom" ? `<label><span>API base URL</span><input name="base_url" type="url" value="${escapeHtml(config.base_url)}" placeholder="https://host.example/v1 or http://localhost:8000/v1" required><small>Public endpoints require HTTPS; loopback and private LAN addresses may use HTTP.</small></label>` : ""}
      <label><span>API key ${config.preset === "custom" ? "<em>optional</em>" : ""}</span><input name="api_key" type="password" value="" placeholder="Paste key for this session" autocomplete="off" spellcheck="false" ${config.preset === "custom" ? "" : "required"}><small>The key is sent once to the local H3 backend, kept only in memory, and never saved in localStorage.</small></label>
      <label><span>Model ID <em>optional before connect</em></span><input name="model_id" type="text" value="${escapeHtml(config.model_id)}" placeholder="Choose from provider list or enter an exact ID" spellcheck="false"></label>
      ${config.preset === "gemini" ? `<label><span>Thinking level</span><select name="gemini_reasoning_effort"><option value="minimal" ${config.gemini_reasoning_effort === "minimal" ? "selected" : ""}>Minimal</option><option value="low" ${config.gemini_reasoning_effort === "low" ? "selected" : ""}>Low</option><option value="medium" ${config.gemini_reasoning_effort === "medium" ? "selected" : ""}>Medium</option><option value="high" ${config.gemini_reasoning_effort === "high" ? "selected" : ""}>High</option></select><small>Gemini manages the reasoning and output budget. Higher levels can use more tokens and take longer.</small></label>` : ""}
      ${config.preset === "custom" ? `<div class="h3ps-api-custom-options"><label><input name="custom_images" type="checkbox" ${config.custom_images ? "checked" : ""}><span>Endpoint accepts image_url inputs</span></label><label><span>Known context <em>optional</em></span><input name="custom_context_tokens" type="number" min="4096" step="1024" value="${config.custom_context_tokens || ""}" placeholder="32768"></label></div>` : ""}
      ${studio.apiProviderError ? `<div class="h3ps-api-error"><strong>${escapeHtml(studio.apiProviderError.code || "Connection failed")}</strong><span>${escapeHtml(studio.apiProviderError.message)}</span></div>` : ""}
      ${disclosure}
      <div class="h3ps-api-actions"><span>${selectedPreset.keyUrl ? `<a href="${selectedPreset.keyUrl}" target="_blank" rel="noopener noreferrer">Create or manage key ↗</a>` : ""}${policyLinks}</span><button class="h3ps-api-primary" type="submit">Connect &amp; test</button></div>
    </form>
  </div>`;
}

function setOtherModelsPopover(open) {
  if (!studio) return;
  const popover = studio.root.querySelector("[data-other-models-popover]");
  const backdrop = studio.root.querySelector("[data-other-models-backdrop]");
  const trigger = studio.root.querySelector("[data-other-models-toggle]");
  if (!popover) return;
  popover.hidden = !open;
  if (open) popover.setAttribute("aria-modal", "true");
  else popover.removeAttribute("aria-modal");
  if (backdrop) backdrop.hidden = !open;
  trigger?.setAttribute("aria-expanded", String(open));
  if (open) {
    scheduleStudioFocus(() => popover.querySelector("[data-other-models-close]"));
  } else if (popover.contains(document.activeElement)) {
    trigger?.focus();
  }
}

function localModels() {
  return studio.models.filter((model) => model.family === "gguf");
}

function directModelForSettings() {
  const models = localModels();
  if (studio.selectedModel?.family === "gguf") {
    return models.find((model) => model.id === studio.selectedModel.id) || studio.selectedModel;
  }
  return models.find((model) => model.runtime_ready) || models[0] || null;
}

function syncProviderSettings() {
  const provider = ["direct", "external", "ollama", "api"].includes(studio.settingsProvider) ? studio.settingsProvider : "direct";
  syncSettingsNavigation(studio);
  studio.root.querySelectorAll("[data-provider-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.providerPanel !== provider;
  });
  const runtimeSettings = studio.root.querySelector(".h3ps-runtime-settings");
  runtimeSettings.hidden = !["direct", "ollama"].includes(provider)
    || (provider === "direct" ? !localModels().length : !ollamaModels().length);
  runtimeSettings.querySelector("[data-ollama-context-help]").textContent = studio.selectedModel?.family === "ollama" && studio.selectedModel.model_context_limit
    ? `Up to ${studio.selectedModel.model_context_limit.toLocaleString()} tokens. Leave blank for Auto.`
    : "Tokens. Leave blank for Auto.";
  runtimeSettings.querySelector("[data-ollama-context]").hidden = provider !== "ollama";
  const ollamaContext = runtimeSettings.querySelector("[data-ollama-context-input]");
  if (ollamaContext !== document.activeElement) ollamaContext.value = studio.ollamaContextTokens ?? "";
  const limit = studio.selectedModel?.family === "ollama" && studio.selectedModel.model_context_limit;
  if (limit) ollamaContext.max = String(limit);
  else ollamaContext.removeAttribute("max");
  runtimeSettings.querySelector('[data-runtime-toggle="context"]').closest(".h3ps-runtime-control").hidden = provider !== "direct";
  runtimeSettings.querySelector('[data-runtime-toggle="kv"]').closest(".h3ps-runtime-control").hidden = provider !== "direct";
  syncMemoryHint();
}

function syncMemoryHint() {
  const hint = studio.settingsProvider === "direct" && directMemoryHint(studio, directModelForSettings());
  studio.root.querySelector("[data-runtime-management]").textContent = hint || "Changes apply to your next request.";
}

function directModelRuntimeSuffix(model) {
  const requirement = model.runtime_requirement || {};
  if (requirement.state === "update_required") {
    return `Runtime ${requirement.minimum_version}+ required`;
  }
  if (requirement.state === "missing") return "Runtime required";
  if (requirement.state === "incompatible") return "Runtime incompatible";
  return "";
}

function renderDirectModelRuntimeUpdate(model) {
  const requirement = model.runtime_requirement || {};
  const installed = requirement.installed_version || studio.ggufRuntimeDiagnostics?.package_version || "unknown";
  const minimum = requirement.minimum_version || "a newer version";
  const command = directRuntimeActionCommand();
  return `<section class="h3ps-direct-runtime-state is-missing">
    <header><span><small>Runtime</small><strong>Runtime update required</strong></span></header>
    <p>Installed llama-cpp-python ${escapeHtml(installed)}. ${escapeHtml(model.name)} requires ${escapeHtml(minimum)} or newer.</p>
    ${renderDirectRuntimeCommand(command, "update")}
    ${command ? "" : `<div class="h3ps-direct-runtime-links"><a href="${INSTALLATION_GUIDE_URL}" target="_blank" rel="noopener noreferrer">Installation guide ↗</a><a href="${TROUBLESHOOTING_GUIDE_URL}" target="_blank" rel="noopener noreferrer">Troubleshooting guide ↗</a></div>`}
  </section>`;
}

function projectorChoices() {
  try {
    const value = JSON.parse(localStorage.getItem("h3-writer-projectors") || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

function renderProjectorChoice(model) {
  const slot = studio.root.querySelector("[data-direct-projector]");
  const choices = model?.projector_candidates || [];
  slot.replaceChildren();
  if (choices.length < 2) return;
  slot.innerHTML = `<label class="h3ps-field"><span>Vision projector</span><select aria-label="Vision projector"><option value="">Choose a compatible projector…</option>${choices.map(path => `<option value="${escapeHtml(path)}" ${path === model.selected_projector ? "selected" : ""}>${escapeHtml(path.split(/[\\/]/).pop())}</option>`).join("")}</select></label><p class="h3ps-direct-model-note">Several projectors match this model. Choose the intended file.</p>`;
  const select = slot.querySelector("select");
  select.addEventListener("change", async () => {
    const revision = studio.modelSelectionRevision;
    const path = select.value;
    if (!path || studio.requestBusy) return;
    select.disabled = true;
    try {
      const result = await selectProjector(model.id, path);
      if (studio.requestBusy || revision !== studio.modelSelectionRevision || directModelForSettings()?.id !== model.id) return;
      const saved = projectorChoices(); saved[model.id] = path;
      localStorage.setItem("h3-writer-projectors", JSON.stringify(saved));
      studio.models = studio.models.map(m => m.id === model.id ? result.model : m);
      selectModel(result.model);
    } catch (error) { showToast("Projector selection", error.message); }
    finally { if (select.isConnected) select.disabled = false; }
  });
}

function syncDirectModelCard(model) {
  const {root, ggufRuntimeDiagnostics:diagnostics} = studio;
  const onboarding = diagnostics?.onboarding?.state;
  const state = root.querySelector("[data-direct-state]");
  const labels = {missing:"Runtime missing", broken:"Runtime error", update_required:"Update required"};
  const runtime = labels[onboarding] || labels[model?.runtime_requirement?.state];
  const ready = model?.runtime_ready && model.model_ready !== false && !runtime;
  state.textContent = runtime || (ready ? "Ready" : model ? "Needs setup" : studio.preferencesRestoring ? "Scanning…" : "No models");
  state.dataset.tone = ready ? "ready" : runtime || model ? "warn" : "idle";
  if (HOST_CAPABILITIES.windowed) {
    root.querySelector("[data-direct-description]").textContent = onboarding === "missing" && model
      ? "Your GGUF files are here. ComfyUI needs a runtime to load them."
      : !model && onboarding === "ready" ? "llama-cpp-python is installed. No compatible GGUF files were found."
      : "Local models in ComfyUI · llama-cpp-python";
  }
  root.querySelector("[data-installed-model-heading]").textContent = !model ? "Model setup" : runtime ? "Detected model" : "Prompt model";
  root.querySelector(".h3ps-installed-model-control").hidden = !model;
  root.querySelector("[data-model-source-label]").hidden = !model || !!runtime;
  if (!model) return;
  const name = root.querySelector("[data-direct-name]");
  name.textContent = model.name.split("/").pop();
  name.title = model.name;
  root.querySelector("[data-direct-meta]").textContent = [model.format, modelVramLabel(model), directModelRuntimeSuffix(model)].filter(Boolean).join(" · ");
  root.querySelector("[data-direct-vision]").textContent = isTextOnlyDirectModel(model) ? "Text only" : model.capabilities?.images ? "Vision" : "";
}

// In particular, do not replace a form under keyboard focus on an unrelated
// discovery result, or on every automatic Ollama check.
const renderedProvider = new WeakMap();
function updateProvider(selector, html) {
  const slot = studio.root.querySelector(selector);
  if (renderedProvider.get(slot) === html) return;
  renderedProvider.set(slot, html);
  slot.innerHTML = html;
}

function renderInferenceSettings() {
  const ollamaHostDraft = studio.root.querySelector('[data-ollama-host-form] input[name="host"]')?.value;
  const focus = document.activeElement;
  const restoreHostFocus = focus?.matches('[data-ollama-host-form] input[name="host"]') && [focus.selectionStart,focus.selectionEnd];
  const models = localModels();
  const directModel = directModelForSettings();
  renderProjectorChoice(directModel);
  syncDirectModelCard(directModel);
  const select = studio.root.querySelector("[data-installed-model]");
  select.disabled = !models.length;
  select.innerHTML = models.length
    ? models.map((model) => {
      const modelFileNeedsSetup = model.model_ready === false;
      const suffix = [
        modelVramLabel(model),
        model.format,
        modelFileNeedsSetup ? "Needs setup" : "",
        directModelRuntimeSuffix(model),
        isTextOnlyDirectModel(model) ? "Text only" : "",
      ].filter(Boolean).join(" · ");
      return `<option value="${escapeHtml(model.id)}" ${model.id === directModel?.id ? "selected" : ""}>${escapeHtml(model.name.split("/").pop())}${suffix ? ` — ${escapeHtml(suffix)}` : ""}</option>`;
    }).join("")
    : "<option>No compatible model found</option>";
  studio.root.querySelector("[data-direct-runtime-status]").innerHTML = renderDirectRuntimeStatus();
  const directStatus = studio.root.querySelector("[data-direct-model-status]");
  if (!models.length) {
    directStatus.innerHTML = renderModelSetup();
  } else if (directModel) {
    const runtimeRequirement = directModel.runtime_requirement || {};
    directStatus.innerHTML = directModel.model_ready === false
      ? `<div class="h3ps-direct-model-warning"><strong>Model needs attention</strong><span>${escapeHtml(directModel.setup_message || "The GGUF metadata or architecture is not supported.")}</span></div>`
      : runtimeRequirement.state === "update_required"
        ? renderDirectModelRuntimeUpdate(directModel)
        : isTextOnlyDirectModel(directModel)
          ? `<div class="h3ps-direct-model-note"><strong>Text-only model · T2VA, H3 Image and Music3 available</strong><span>${escapeHtml(directModel.capability_message || "No compatible vision projector is active.")}</span></div>`
          : "";
  } else {
    directStatus.innerHTML = "";
  }
  updateProvider("[data-model-scan-slot]", renderModelScanDetails());
  updateProvider("[data-verified-models-slot]", studio.modelSetup.length ? renderOtherModelsTrigger() : "");
  updateProvider("[data-external-provider-control]", renderExternalServerControl());
  updateProvider("[data-ollama-provider-control]", renderOllamaProviderControl(ollamaHostDraft));
  updateProvider("[data-api-provider-control]", renderApiProviderControl());
  if (restoreHostFocus && !focus.isConnected && studio.ollamaHostSettingsOpen) {
    const input = studio.root.querySelector('[data-ollama-host-form] input[name="host"]');
    input.focus({preventScroll:true});
    input.setSelectionRange(...restoreHostFocus);
  }
  const catalog = studio.root.querySelector("[data-other-models-catalog]");
  catalog.innerHTML = `<div class="h3ps-model-setup-list">${renderModelSetupRows()}</div>`;
  syncSelectedModelSourceLabel();
  syncProviderSettings();
}

async function loadGGUFRuntimeDiagnostics(force = false) {
  if (studio.ggufRuntimeDiagnostics && !force) return studio.ggufRuntimeDiagnostics;
  if (ggufRuntimeDiagnosticsPromise) return ggufRuntimeDiagnosticsPromise;
  studio.ggufRuntimeDiagnosticsLoading = true;
  if (studio.root) renderInferenceSettings();
  ggufRuntimeDiagnosticsPromise = diagnoseGGUFRuntime(force)
    .then((result) => {
      studio.ggufRuntimeDiagnostics = result.diagnostics;
      return result.diagnostics;
    })
    .finally(() => {
      studio.ggufRuntimeDiagnosticsLoading = false;
      ggufRuntimeDiagnosticsPromise = null;
      if (studio.root) renderInferenceSettings();
    });
  return ggufRuntimeDiagnosticsPromise;
}

async function refreshGGUFRuntimeDiagnostics(force = false) {
  try {
    await loadGGUFRuntimeDiagnostics(force);
  } catch (error) {
    studio.ggufRuntimeDiagnostics = {
      status: "unavailable",
      message: error.message || "The native runtime could not be inspected.",
      onboarding: { state: "broken", install_command: null },
    };
    renderInferenceSettings();
  }
}

function clearPendingKeys() {
  studio.root.querySelectorAll('[data-settings-view] input[type="password"]').forEach(input => { input.value = ""; });
}

function selectSettingsProvider(provider) {
  if (studio.settingsProvider !== provider) clearPendingKeys();
  studio.modelSelectionRevision = (studio.modelSelectionRevision || 0) + 1;
  setOtherModelsPopover(false);
  rememberRuntimePreferences();
  studio.settingsProvider = ["direct", "external", "ollama", "api"].includes(provider) ? provider : "direct";
  applyRuntimePreferences(studio.settingsProvider);
  syncOllamaAutoDetection();
  if (studio.settingsProvider === "external" && studio.externalModel) {
    selectModel(studio.externalModel);
    return;
  }
  if (studio.settingsProvider === "direct") {
    const model = directModelForSettings();
    if (model && studio.selectedModel?.id !== model.id) {
      selectModel(model);
      return;
    }
  }
  if (studio.settingsProvider === "ollama") {
    studio.contextProfile = "auto";
    studio.kvCache = "auto";
    const model = ollamaModelForSettings();
    if (model && studio.selectedModel?.id !== model.id) {
      selectModel(model);
      return;
    }
  }
  if (studio.settingsProvider === "api") {
    studio.contextProfile = "auto";
    studio.kvCache = "auto";
    const model = apiProviderModelForSettings();
    if (studio.apiProviderConnection && model && studio.selectedModel?.id !== model.id) {
      selectModel(model);
      return;
    }
  }
  renderInferenceSettings();
  syncRuntimeSummary();
  saveUserPreferences(localStorage, studio);
}

function selectModel(model, { preserveSettingsProvider = false } = {}) {
  studio.modelSelectionRevision = (studio.modelSelectionRevision || 0) + 1;
  rememberRuntimePreferences();
  selectModelState(studio, model, { preserveSettingsProvider });
  const switchedToT2VA = !isGenerationModeAvailable(model, studio.mode);
  if (switchedToT2VA) {
    stashCurrentModeDraft();
    studio.mode = "T2VA";
    studio.lastVideoMode = "T2VA";
    syncWorkspace();
    restoreModeDraft(studio.mode);
  }
  applyRuntimePreferences(studio.settingsProvider);
  if (model?.family === "gguf") {
    const availableContexts = model.context_profiles || ["low", "standard", "extended"];
    if (studio.contextProfile !== "auto" && studio.contextProfile !== "custom" && !availableContexts.includes(studio.contextProfile)) {
      studio.contextProfile = "auto";
      studio.directContextProfile = "auto";
    }
  }
  if (model?.family === "gguf") studio.preferredDirectModelId = model.id;
  const remote = ["external", "api"].includes(model?.family);
  if (model?.family !== "gguf") {
    studio.contextProfile = "auto";
    studio.kvCache = "auto";
  }
  if (model?.family === "ollama") {
    studio.ollamaModelName = model.remote_model;
    saveOllamaModel(localStorage, model.remote_model, studio.ollamaHost);
  }
  if (model?.family === "api") {
    studio.contextProfile = "auto";
    studio.kvCache = "auto";
    studio.thinking = false;
    if (studio.apiProviderConfig.model_id !== model.remote_model) studio.apiProviderConfig.sampling = {};
    studio.apiProviderConfig.model_id = model.remote_model;
    saveApiProviderConfig(localStorage, studio.apiProviderConfig);
  }
  const keepLoaded = studio.root.querySelector("[data-keep-loaded]");
  const keepLoadedControl = studio.root.querySelector("[data-keep-loaded-control]");
  const vramHandoff = studio.root.querySelector("[data-vram-handoff]");
  const vramHandoffControl = studio.root.querySelector("[data-vram-handoff-control]");
  keepLoadedControl.hidden = remote && !model?.lifecycle_supported;
  keepLoaded.checked = studio.keepModelLoaded;
  if (vramHandoffControl && vramHandoff) {
    vramHandoffControl.hidden = !selectedModelSupportsVramHandoff();
    vramHandoff.checked = studio.vramHandoff;
  }
  renderInferenceSettings();
  renderMedia(studio.mode);
  setOtherModelsPopover(false);
  syncRuntimeSummary();
  syncThinkingAvailability();
  refreshWriterNodes();
  saveUserPreferences(localStorage, studio);
  if (switchedToT2VA && !studio.preferencesRestoring) {
    showToast(
      "Switched to T2VA",
      model?.capability_message || "The selected Direct GGUF has no compatible vision projector.",
    );
  }
}

function rememberRuntimePreferences(provider = studio.settingsProvider) {
  if (studio.preferencesRestoring) return;
  if (provider === "direct") {
    studio.directContextProfile = studio.contextProfile;
    studio.directContextTokens = studio.contextTokens;
    studio.directKvCache = studio.kvCache;
    studio.directGenerationBudget = studio.generationBudget;
    studio.directGenerationBudgetTokens = studio.generationBudgetTokens;
    studio.directReasoningEffort = studio.reasoningEffort;
  } else if (provider === "ollama") {
    studio.ollamaGenerationBudget = studio.generationBudget;
    studio.ollamaGenerationBudgetTokens = studio.generationBudgetTokens;
  }
}

function applyRuntimePreferences(provider) {
  if (provider === "direct") {
    studio.contextProfile = studio.directContextProfile;
    studio.contextTokens = studio.directContextTokens;
    studio.kvCache = studio.directKvCache;
    studio.generationBudget = studio.directGenerationBudget;
    studio.generationBudgetTokens = studio.directGenerationBudgetTokens;
    studio.reasoningEffort = studio.directReasoningEffort;
  } else {
    studio.contextProfile = "auto";
    studio.contextTokens = null;
    studio.kvCache = "auto";
    studio.generationBudget = provider === "ollama" ? studio.ollamaGenerationBudget : "auto";
    studio.generationBudgetTokens = provider === "ollama" ? studio.ollamaGenerationBudgetTokens : null;
    studio.reasoningEffort = "auto";
  }
}

function syncThinkingAvailability() {
  if (!studio) return;
  const apiManaged = studio.selectedModel?.family === "api";
  const externalManaged = studio.selectedModel?.family === "external";
  const context = studio.contextProfile;
  const resolved = context === "auto" ? (studio.selectedModel?.recommended_context || "standard") : context;
  const input = studio.root.querySelector("[data-thinking]");
  const label = input.closest("label");
  const unsupported = ["ollama", "gguf"].includes(studio.selectedModel?.family)
    && studio.selectedModel.thinking !== true;
  const customTooSmall = studio.selectedModel?.family === "ollama"
    ? studio.ollamaContextTokens != null && studio.ollamaContextTokens < 16384
    : context === "custom" && Number(studio.contextTokens || 0) < 16384;
  const disabled = apiManaged || externalManaged || unsupported || customTooSmall || (context !== "auto" && resolved === "low");
  if (disabled) input.checked = false;
  if (disabled) studio.thinking = false;
  input.checked = studio.thinking;
  input.disabled = disabled;
  label.hidden = apiManaged;
  label.classList.toggle("is-disabled", disabled);
  label.title = externalManaged
    ? "Thinking is controlled by the external llama.cpp server. Start it with --reasoning on --reasoning-effort low to enable, or --reasoning off to disable."
    : unsupported
    ? "This provider model does not report thinking controls."
    : disabled ? "Thinking needs 16K or larger Context." : "";
}

const CONTEXT_LABELS = { auto: "Auto", low: "8K", standard: "16K", extended: "24K", large: "32K", maximum: "48K", custom: "Custom" };
const KV_LABELS = { auto: "Auto", q8: "Q8", f16: "F16" };
const BUDGET_LABELS = { auto: "Auto", 2048: "2K", 4096: "4K", 8192: "8K", custom: "Custom" };

function syncContextAvailability() {
  const profiles = studio.selectedModel?.family === "gguf"
    ? (studio.selectedModel.context_profiles || ["low", "standard", "extended"])
    : [];
  studio.root.querySelectorAll('[data-runtime-option="context"]').forEach((button) => {
    const unavailable = studio.selectedModel?.family === "gguf"
      && button.dataset.value !== "auto"
      && button.dataset.value !== "custom"
      && !profiles.includes(button.dataset.value);
    button.disabled = unavailable;
    button.setAttribute("aria-disabled", String(unavailable));
    button.title = unavailable ? "This Context tier is not available for the selected Direct model." : "";
  });
}

function syncAdvancedRuntimeControls() {
  const direct = studio.settingsProvider === "direct" && studio.selectedModel?.family === "gguf";
  const advanced = studio.root.querySelector("[data-direct-runtime-advanced]");
  const ollama = studio.settingsProvider === "ollama";
  advanced.hidden = !direct && !ollama;
  const customContext = studio.root.querySelector("[data-custom-context]");
  customContext.hidden = !direct || studio.contextProfile !== "custom";
  const contextInput = studio.root.querySelector("[data-custom-context-input]");
  contextInput.value = studio.contextTokens || "";
  const nativeContext = studio.selectedModel?.native_context_tokens;
  if (Number.isInteger(nativeContext) && nativeContext > 0) contextInput.max = String(nativeContext);
  else contextInput.removeAttribute("max");

  const customBudget = studio.root.querySelector("[data-custom-generation-budget]");
  customBudget.hidden = (!direct && !ollama) || studio.generationBudget !== "custom";
  studio.root.querySelector("[data-custom-generation-budget-input]").value = studio.generationBudgetTokens || "";

  const values = direct ? (studio.selectedModel?.reasoning_effort_values || []) : [];
  if (direct && studio.reasoningEffort !== "auto" && !values.includes(studio.reasoningEffort)) {
    studio.reasoningEffort = "auto";
    studio.directReasoningEffort = "auto";
  }
  const reasoningControl = studio.root.querySelector("[data-reasoning-effort-control]");
  reasoningControl.hidden = values.length === 0;
  const generationBudgetOverride = studio.generationBudget !== "auto"
    && (studio.generationBudget !== "custom"
      || (Number.isInteger(studio.generationBudgetTokens) && studio.generationBudgetTokens > 0));
  const overrideCount = Number(studio.kvCache !== "auto")
    + Number(generationBudgetOverride)
    + Number(studio.reasoningEffort !== "auto" && values.includes(studio.reasoningEffort));
  studio.root.querySelector("[data-direct-advanced-summary]").textContent = overrideCount
    ? `${overrideCount} override${overrideCount === 1 ? "" : "s"}`
    : "Auto";
  studio.root.querySelector("[data-advanced-description]").textContent =
    ollama ? "Generation budget" : "KV cache, generation budget" + (values.length ? " and reasoning effort" : "");
  studio.root.querySelector("[data-runtime-defaults]").hidden =
    !overrideCount && (ollama ? !studio.ollamaContextTokens : studio.contextProfile === "auto");
  const menu = studio.root.querySelector('[data-runtime-menu="reasoning"]');
  menu.innerHTML = ["auto", ...values].map((value) => `<button type="button" data-runtime-option="reasoning" data-value="${escapeHtml(value)}">${value === "auto" ? "Auto" : escapeHtml(value[0].toUpperCase() + value.slice(1))}</button>`).join("");
  menu.querySelectorAll('[data-runtime-option="reasoning"]').forEach((button) => button.addEventListener("click", (event) => applyRuntimeOption(button, event)));
}

function setRuntimeMenuOpen(name, open, restoreFocus = false) {
  if (!studio) return;
  const menu = studio.root.querySelector(`[data-runtime-menu="${name}"]`);
  const toggle = studio.root.querySelector(`[data-runtime-toggle="${name}"]`);
  if (!menu) return;
  menu.hidden = !open;
  if (open && toggle) {
    const bounds = menu.closest("[data-settings-scroll]").getBoundingClientRect();
    const rect = toggle.getBoundingClientRect();
    const above = rect.top - bounds.top, below = bounds.bottom - rect.bottom;
    menu.classList.toggle("opens-above", below < menu.scrollHeight + 8 && above > below);
    menu.style.maxHeight = Math.max(100, Math.max(above, below) - 12) + "px";
  }
  toggle?.setAttribute("aria-expanded", String(open));
  if (!open && restoreFocus) toggle?.focus({ preventScroll: true });
}

function closeRuntimeMenus(exceptName = null) {
  if (!studio) return;
  studio.root.querySelectorAll("[data-runtime-menu]").forEach((menu) => {
    if (menu.dataset.runtimeMenu !== exceptName) setRuntimeMenuOpen(menu.dataset.runtimeMenu, false);
  });
}

function applyRuntimeOption(button, event) {
  event.preventDefault();
  if (button.dataset.runtimeOption === "context") studio.contextProfile = button.dataset.value;
  else if (button.dataset.runtimeOption === "kv") studio.kvCache = button.dataset.value;
  else if (button.dataset.runtimeOption === "budget") studio.generationBudget = button.dataset.value;
  else studio.reasoningEffort = button.dataset.value;
  setRuntimeMenuOpen(button.dataset.runtimeOption, false, true);
  syncRuntimeSummary();
  syncThinkingAvailability();
  rememberRuntimePreferences();
  saveUserPreferences(localStorage, studio);
}

function syncRuntimeSummary(result = null) {
  if (!studio) return;
  syncContextAvailability();
  syncAdvancedRuntimeControls();
  syncMemoryHint();
  const customContextLabel = studio.contextTokens ? `${Number(studio.contextTokens).toLocaleString()}` : "Custom";
  studio.root.querySelector('[data-runtime-label="context"]').textContent = CONTEXT_LABELS[studio.contextProfile];
  studio.root.querySelector('[data-runtime-label="kv"]').textContent = KV_LABELS[studio.kvCache];
  studio.root.querySelector('[data-runtime-label="budget"]').textContent = BUDGET_LABELS[studio.generationBudget];
  studio.root.querySelector('[data-runtime-label="reasoning"]').textContent = studio.reasoningEffort === "auto"
    ? "Auto"
    : studio.reasoningEffort[0].toUpperCase() + studio.reasoningEffort.slice(1);
  let activeSummary;
  if (studio.selectedModel?.family === "external") {
    const tokens = result?.context_tokens || studio.selectedModel.server_context_tokens;
    activeSummary = tokens ? `Server · ${Math.round(tokens / 1024)}K` : "Server managed";
  } else if (studio.selectedModel?.family === "ollama") {
    const tokens = result?.context_tokens || studio.ollamaContextTokens;
    activeSummary = tokens ? `Ollama · ${tokens.toLocaleString()} tokens` : "Ollama · Auto";
  } else if (studio.selectedModel?.family === "api") {
    const tokens = result?.context_limit_known ? result.context_tokens : studio.selectedModel.model_context_limit;
    activeSummary = tokens ? `API · ${Math.round(tokens / 1024)}K` : "API · Provider managed";
  } else if (result && studio.contextProfile === "auto") {
    activeSummary = `Auto → ${Math.round(result.context_tokens / 1024)}K · ${String(result.kv_cache).toUpperCase()}`;
  } else {
    activeSummary = studio.contextProfile === "auto" ? "Runtime · Auto" : `${studio.contextProfile === "custom" ? customContextLabel : CONTEXT_LABELS[studio.contextProfile]} · ${KV_LABELS[studio.kvCache]}`;
  }
  syncActiveModelSummary(activeSummary);
  studio.root.querySelectorAll("[data-runtime-option]").forEach((button) => {
    const selected = button.dataset.runtimeOption === "context"
      ? studio.contextProfile
      : button.dataset.runtimeOption === "kv"
        ? studio.kvCache
        : button.dataset.runtimeOption === "budget"
          ? studio.generationBudget
          : studio.reasoningEffort;
    button.classList.toggle("is-selected", button.dataset.value === selected);
  });
}

function placeImageSystemEditor(settingsOpen) {
  const details = studio.root.querySelector("[data-image-system]");
  const panel = studio.root.querySelector('[data-system-prompt-panel="image"]');
  const inline = details.open && !settingsOpen;
  const destination = inline ? details : studio.root.querySelector("[data-system-prompt-editor]");
  if (panel.parentElement !== destination) destination.append(panel);
  panel.hidden = !inline && studio.settingsPromptProfile !== "image";
  if (inline) syncSystemPromptEditor("image");
}

function setSettingsOpen(open, returnFocus = true, provider) {
  if (!studio) return;
  if (!open && returnFocus && studio.returnToNode) return closeStudio();
  if (open) studio.settingsOpener = document.activeElement;
  else clearPendingKeys();
  setOtherModelsPopover(false);
  closeRuntimeMenus();
  disarmDraftDefaults();
  const selectedProvider = settingsProviderFor(studio.selectedModel);
  if (!open && selectedProvider && selectedProvider !== studio.settingsProvider) {
    rememberRuntimePreferences();
    studio.settingsProvider = selectedProvider;
    applyRuntimePreferences(selectedProvider);
    syncRuntimeSummary();
  }
  studio.settingsPane = null;
  studio.root.querySelector("[data-settings-scroll]").scrollTop = 0;
  const back = studio.root.querySelector("[data-close-settings]");
  back.hidden = !open;
  back.querySelector("span").textContent = studio.returnToNode ? " to node" : " to Generate";
  studio.root.querySelector("[data-settings-view]").hidden = !open;
  studio.root.querySelectorAll("[data-generate-view]").forEach((element) => { element.hidden = open; });
  studio.root.querySelector("[data-open-settings-header]").hidden = open;
  studio.root.classList.toggle("is-settings-open", open);
  placeImageSystemEditor(open);
  if (open) {
    studio.book?.historyView?.measure();
    // A shortcut from the canvas opens a page, not a new Writer selection.
    const page = provider || selectedProvider;
    if (page && page !== studio.settingsProvider) {
      rememberRuntimePreferences();
      studio.settingsProvider = page;
      applyRuntimePreferences(page);
    }
    renderInferenceSettings();
    syncRuntimeSummary();
    syncSystemPromptEditors();
    setSystemPromptProfile(studio.settingsPromptProfile);
    focusAvailableControl(studio.root.querySelector("[data-close-settings]"));
  } else {
    if (returnFocus && !focusAvailableControl(studio.settingsOpener)) {
      focusAvailableControl(studio.root.querySelector("[data-open-settings-header]"));
    }
    studio.settingsOpener = null;
  }
  syncOllamaAutoDetection();
}

function syncOllamaAutoDetection() {
  clearTimeout(studio?.ollamaPollTimer);
  if (!studio) return;
  studio.ollamaPollTimer = null;
  const settingsOpen = studio.root.classList.contains("is-settings-open");
  const needsDetection = studio.settingsProvider === "ollama" && studio.ollamaStatus?.state !== "ready";
  if (!settingsOpen || studio.settingsPane || !needsDetection) return;
  studio.ollamaPollTimer = setTimeout(() => refreshOllama({ automatic: true }), 4000);
}

async function connectExternalServer(form) {
  studio.modelSelectionRevision = (studio.modelSelectionRevision || 0) + 1;
  const attempt = (studio.externalConnectionAttempt || 0) + 1;
  studio.externalConnectionAttempt = attempt;
  const selectionRevision = studio.modelSelectionRevision || 0;
  const submit = form.querySelector('[type="submit"]');
  const config = {
    url: form.elements.url.value.trim(),
    model: form.elements.model.value.trim(),
    ...(form.elements.api_key.value.trim() ? {api_key:form.elements.api_key.value.trim()} : {}),
  };
  submit.disabled = true;
  submit.textContent = "Connecting…";
  try {
    const result = await probeExternalServer(config);
    if (studio.externalConnectionAttempt !== attempt || (studio.modelSelectionRevision || 0) !== selectionRevision) return;
    const saved = { url: result.model.endpoint, model: result.model.remote_model };
    studio.externalServerConfig = saved;
    studio.externalServerError = null;
    studio.externalModel = result.model;
    saveExternalServerConfig(localStorage, saved);
    studio.models = [...studio.models.filter((model) => model.family !== "external"), result.model];
    selectModel(result.model);
    const context = result.model.context_verified !== false
      ? ` · ${Math.round(result.model.server_context_tokens / 1024)}K context` : "";
    showToast("llama.cpp connected", `${result.model.name}${context}`);
  } catch (error) {
    if (studio.externalConnectionAttempt !== attempt || (studio.modelSelectionRevision || 0) !== selectionRevision) return;
    studio.externalServerError = error;
    showToast(error.code || "Connection failed", error.message, error.details);
    renderInferenceSettings();
  } finally {
    if (studio.externalConnectionAttempt === attempt) {
      submit.disabled = false;
      submit.textContent = studio.externalModel ? "Reconnect" : "Connect";
      form.elements.api_key.value = "";
    }
  }
}

function disconnectExternalServer() {
  studio.externalConnectionAttempt = (studio.externalConnectionAttempt || 0) + 1;
  const wasSelected = studio.selectedModel?.family === "external";
  studio.externalServerConfig = null;
  studio.externalServerError = null;
  studio.externalModel = null;
  saveExternalServerConfig(localStorage, null);
  studio.models = studio.models.filter((model) => model.family !== "external");
  if (wasSelected) selectModel(studio.models.find((model) => model.runtime_ready) || studio.models[0] || null);
  studio.settingsProvider = "external";
  renderInferenceSettings();
  syncRuntimeSummary();
  saveUserPreferences(localStorage, studio);
  showToast("External server disconnected", "The llama.cpp process was left running and unchanged.");
}

async function connectConfiguredApiProvider(form) {
  if (studio.book?.queue?.usesApi) {
    return showToast("Writer queue active", "Cancel API jobs or wait for them before changing the connection. You can still select another model.");
  }
  studio.modelSelectionRevision = (studio.modelSelectionRevision || 0) + 1;
  const attempt = (studio.apiConnectionAttempt || 0) + 1;
  studio.apiConnectionAttempt = attempt;
  const selectionRevision = studio.modelSelectionRevision || 0;
  const submit = form.querySelector('[type="submit"]');
  const contextValue = Number(form.elements.custom_context_tokens?.value || 0);
  const config = {
    preset: studio.apiProviderConfig.preset,
    base_url: form.elements.base_url?.value.trim() || "",
    model_id: form.elements.model_id.value.trim(),
    gemini_reasoning_effort: form.elements.gemini_reasoning_effort?.value || studio.apiProviderConfig.gemini_reasoning_effort || "minimal",
    custom_images: Boolean(form.elements.custom_images?.checked),
    custom_context_tokens: Number.isInteger(contextValue) && contextValue >= 4096 ? contextValue : null,
    sampling: form.elements.model_id.value.trim() === studio.apiProviderConfig.model_id
      ? safeApiSampling(studio.apiProviderConfig.sampling) : {},
  };
  submit.disabled = true;
  submit.textContent = "Connecting…";
  try {
    const result = await probeApiProvider({
      preset: config.preset,
      base_url: config.base_url,
      model_id: config.model_id,
      credential: {
        source: "session",
        value: form.elements.api_key?.value || "",
      },
      custom_capabilities: {
        images: config.custom_images,
        context_tokens: config.custom_context_tokens,
      },
      provider_options: {
        reasoning_effort: config.gemini_reasoning_effort,
      },
    });
    if (studio.book?.queue?.usesApi || studio.apiConnectionAttempt !== attempt || (studio.modelSelectionRevision || 0) !== selectionRevision) {
      if (result.connection.id !== studio.apiProviderConnection?.id) {
        await disconnectApiProvider(result.connection.id).catch(() => {});
      }
      return;
    }
    if (studio.apiProviderConnection?.id && studio.apiProviderConnection.id !== result.connection.id) {
      disconnectApiProvider(studio.apiProviderConnection.id).catch(() => {});
    }
    studio.apiProviderConfig = config;
    studio.apiProviderConnection = result.connection;
    studio.apiProviderModels = result.models || [];
    studio.apiProviderError = null;
    saveApiProviderConfig(localStorage, config);
    studio.models = [...studio.models.filter((model) => model.family !== "api"), ...studio.apiProviderModels];
    const model = result.model || apiProviderModelForSettings();
    if (model) selectModel(model);
    else {
      renderInferenceSettings();
      syncRuntimeSummary();
      saveUserPreferences(localStorage, studio);
    }
    showToast(
      `${result.connection.provider_name} connected`,
      model ? `${model.name} · ${model.capabilities?.images ? "vision ready" : "text only or vision unknown"}${result.connection.connection_verified ? "" : " · endpoint unverified"}` : "Connected. Enter an exact model ID or refresh the model list.",
    );
  } catch (error) {
    if (studio.apiConnectionAttempt !== attempt || (studio.modelSelectionRevision || 0) !== selectionRevision) return;
    studio.apiProviderError = error;
    showToast(error.code || "API connection failed", error.message, error.details);
    renderInferenceSettings();
  } finally {
    if (studio.apiConnectionAttempt === attempt) {
      submit.disabled = false;
      submit.textContent = "Connect & test";
      form.elements.api_key.value = "";
    }
  }
}

async function disconnectConfiguredApiProvider({ announce = true } = {}) {
  if (studio.book?.queue?.usesApi) {
    return showToast("Writer queue active", "Cancel API jobs or wait for them before changing the connection. You can still select another model.");
  }
  studio.apiConnectionAttempt = (studio.apiConnectionAttempt || 0) + 1;
  const connection = studio.apiProviderConnection;
  const wasSelected = studio.selectedModel?.family === "api";
  studio.apiProviderConnection = null;
  studio.apiProviderModels = [];
  studio.apiProviderError = null;
  studio.models = studio.models.filter((model) => model.family !== "api");
  if (wasSelected) selectModel(studio.models.find((model) => model.runtime_ready) || studio.models[0] || null);
  studio.settingsProvider = "api";
  renderInferenceSettings();
  syncRuntimeSummary();
  saveUserPreferences(localStorage, studio);
  if (announce) showToast("API provider disconnected", "The session credential was removed from backend memory.");
  if (connection?.id) {
    try {
      await disconnectApiProvider(connection.id);
    } catch {}
  }
}

async function chooseApiProviderPreset(preset) {
  if (studio.book?.queue?.usesApi) {
    return showToast("Writer queue active", "Cancel API jobs or wait for them before changing the connection. You can still select another model.");
  }
  if (!API_PROVIDER_UI[preset] || preset === studio.apiProviderConfig.preset) return;
  // Invalidate pending attempts even before the first connection exists.
  void disconnectConfiguredApiProvider({ announce: false });
  studio.apiProviderConfig = {
    ...studio.apiProviderConfig,
    preset,
    base_url: "",
    model_id: "",
    sampling: {},
    gemini_reasoning_effort: "minimal",
    custom_images: false,
    custom_context_tokens: null,
  };
  saveApiProviderConfig(localStorage, studio.apiProviderConfig);
  studio.settingsProvider = "api";
  renderInferenceSettings();
}

async function refreshApiProviderModels() {
  if (!studio.apiProviderConnection) return;
  const attempt = (studio.apiConnectionAttempt || 0) + 1;
  studio.apiConnectionAttempt = attempt;
  const selectionRevision = studio.modelSelectionRevision || 0;
  try {
    const result = await getApiProviderModels(studio.apiProviderConnection.id);
    if (studio.apiConnectionAttempt !== attempt || (studio.modelSelectionRevision || 0) !== selectionRevision) return;
    const selectedRemote = studio.selectedModel?.family === "api" ? studio.selectedModel.remote_model : studio.apiProviderConfig.model_id;
    studio.apiProviderConnection = result.connection;
    studio.apiProviderModels = result.models || [];
    studio.models = [...studio.models.filter((model) => model.family !== "api"), ...studio.apiProviderModels];
    const model = studio.apiProviderModels.find((item) => item.remote_model === selectedRemote) || apiProviderModelForSettings();
    if (model) selectModel(model);
    else renderInferenceSettings();
    showToast("API models refreshed", `${studio.apiProviderModels.length} model${studio.apiProviderModels.length === 1 ? "" : "s"} reported.`);
  } catch (error) {
    if (studio.apiConnectionAttempt !== attempt || (studio.modelSelectionRevision || 0) !== selectionRevision) return;
    studio.apiProviderError = error;
    showToast(error.code || "Model refresh failed", error.message, error.details);
  }
}

async function refreshModels() {
  const attempt = (studio.modelDiscoveryAttempt || 0) + 1;
  studio.modelDiscoveryAttempt = attempt;
  const selectionRevision = studio.modelSelectionRevision || 0;
  const externalAttempt = studio.externalConnectionAttempt || 0;
  try {
    const [result, status, ollamaStatus, apiPresets] = await Promise.all([
      getModels(),
      getStatus(studio.ollamaHost),
      getOllamaStatus(studio.ollamaHost).catch((error) => ({ state: "error", running: false, compatible_models: [], error: { code: error.code, message: error.message } })),
      getApiProviderPresets().catch(() => ({ presets: [] })),
    ]);
    if (studio.modelDiscoveryAttempt !== attempt || (studio.modelSelectionRevision || 0) !== selectionRevision) return;
    const selectedId = studio.selectedModel?.id;
    const selectedBeforeRefresh = studio.selectedModel;
    const models = [...result.models, ...(ollamaStatus.compatible_models || []), ...studio.apiProviderModels];
    let externalModel = null;
    let externalServerError = null;
    if (studio.externalServerConfig) {
      try {
        const external = await probeExternalServer(studio.externalServerConfig);
        if (studio.modelDiscoveryAttempt !== attempt || (studio.modelSelectionRevision || 0) !== selectionRevision || (studio.externalConnectionAttempt || 0) !== externalAttempt) return;
        externalModel = external.model;
        models.push(external.model);
      } catch (error) {
        if (studio.modelDiscoveryAttempt !== attempt || (studio.modelSelectionRevision || 0) !== selectionRevision || (studio.externalConnectionAttempt || 0) !== externalAttempt) return;
        externalServerError = error;
      }
    }
    const savedProjectors = projectorChoices();
    for (let i = 0; i < models.length; i++) {
      const model = models[i], path = savedProjectors[model.id];
      if (!path || !model.projector_candidates?.includes(path)) continue;
      try { models[i] = (await selectProjector(model.id, path)).model; }
      catch { /* The current scan remains usable when a saved file disappears. */ }
      if (studio.modelDiscoveryAttempt !== attempt || (studio.modelSelectionRevision || 0) !== selectionRevision || (studio.externalConnectionAttempt || 0) !== externalAttempt) return;
    }
    studio.ollamaStatus = ollamaStatus;
    studio.ollamaError = ollamaStatus.error || null;
    studio.apiProviderPresets = apiPresets.presets || [];
    studio.models = models;
    studio.externalModel = externalModel;
    studio.externalServerError = externalServerError;
    studio.modelSetup = result.setup || [];
    studio.modelDiscovery = result.discovery || null;
    studio.modelDirectory = result.model_directory || "ComfyUI/models/LLM/";
    studio.gpuMemory = status.gpu_memory;
    if (!studio.requestBusy) updatePromptResidency(status);
    const restoredModel = !selectedBeforeRefresh ? restoredModelAfterDiscovery(studio) : null;
    selectModel(
      restoredModel
      || studio.models.find((model) => model.id === selectedId)
      || (selectedBeforeRefresh?.family === "ollama" && selectedBeforeRefresh.endpoint === studio.ollamaHost ? selectedBeforeRefresh : null)
      || (selectedBeforeRefresh?.family === "api" ? selectedBeforeRefresh : null)
      || restoredModelAfterDiscovery(studio),
      { preserveSettingsProvider: studio.root.classList.contains("is-settings-open") },
    );
    studio.preferencesRestoring = false;
    refreshWriterNodes();
    if (!studio.requestBusy && !studio.book?.queue?.busy) setGenerationState("idle", "", "");
    refreshGGUFRuntimeDiagnostics();
  } catch (error) {
    if (studio.modelDiscoveryAttempt !== attempt || (studio.modelSelectionRevision || 0) !== selectionRevision) return;
    studio.preferencesRestoring = false;
    showToast(error.code || "Model scan failed", error.message, error.details);
  } finally {
    // A newer selection can invalidate the result, but must not leave startup
    // restoration active. A newer discovery owns its own completion instead.
    if (studio.modelDiscoveryAttempt === attempt) {
      studio.preferencesRestoring = false;
    }
  }
}

async function configureOllamaHost(form) {
  const submit = form.querySelector('[type="submit"]');
  const requestedHost = normalizeOllamaHost(form.elements.host.value);
  submit.disabled = true;
  submit.textContent = "Checking…";
  try {
    const status = await getOllamaStatus(requestedHost);
    const endpoint = normalizeOllamaHost(status.endpoint || requestedHost);
    const changed = endpoint !== studio.ollamaHost;
    if (changed) studio.ollamaTier = null;
    const ollamaWasSelected = studio.selectedModel?.family === "ollama";
    studio.ollamaHost = endpoint;
    studio.ollamaModelName = loadOllamaModel(localStorage, endpoint);
    studio.ollamaStatus = status;
    studio.ollamaError = status.error || null;
    studio.ollamaHostSettingsOpen = false;
    studio.ollamaStorageHelpOpen = false;
    saveOllamaHost(localStorage, endpoint);
    form.elements.host.value = endpoint;
    studio.models = [...studio.models.filter((model) => model.family !== "ollama"), ...(status.compatible_models || [])];
    studio.promptResidency.ollama = [];
    const model = ollamaModelForSettings();
    if (studio.settingsProvider === "ollama" && model) {
      selectModel(model);
    } else if (ollamaWasSelected) {
      selectModel(
        studio.models.find((candidate) => candidate.family !== "ollama" && candidate.runtime_ready) || null,
        { preserveSettingsProvider: true },
      );
    } else {
      renderInferenceSettings();
      syncRuntimeSummary();
    }
    syncOllamaAutoDetection();
    showToast(
      changed ? "Ollama host updated" : "Ollama host checked",
      endpoint === DEFAULT_OLLAMA_HOST ? "Using Ollama on this computer." : `Using ${endpoint}.`,
    );
  } catch (error) {
    showToast(error.code || "Invalid Ollama host", error.message, error.details);
    renderInferenceSettings();
  } finally {
    submit.disabled = false;
    submit.textContent = "Apply";
  }
}

async function refreshOllama({ automatic = false } = {}) {
  if (studio.ollamaRefreshBusy) return;
  studio.ollamaRefreshBusy = true;
  clearTimeout(studio.ollamaPollTimer);
  studio.ollamaPollTimer = null;
  const control = studio.root.querySelector("[data-ollama-provider-control]");
  const refreshButton = control?.querySelector("[data-ollama-refresh]");
  const refreshLabel = refreshButton?.innerHTML;
  if (refreshButton && !automatic) {
    refreshButton.disabled = true;
    refreshButton.textContent = "Checking…";
  }
  try {
    const requestedHost = studio.ollamaHost;
    const status = await getOllamaStatus(requestedHost);
    if (requestedHost !== studio.ollamaHost) return;
    studio.ollamaStatus = status;
    studio.ollamaError = status.error || null;
    studio.models = [...studio.models.filter((model) => model.family !== "ollama"), ...(status.compatible_models || [])];
    const model = ollamaModelForSettings();
    if (model && studio.settingsProvider === "ollama") selectModel(model);
    else renderInferenceSettings();
    if (!automatic && status.state !== "ready" && !status.running) {
      showToast(
        status.state === "not_installed" ? "Ollama is not installed" : "Ollama is not running",
        studio.ollamaHost !== DEFAULT_OLLAMA_HOST
          ? `The Ollama service at ${studio.ollamaHost} is not responding.`
          : status.state === "not_installed"
          ? "Install the official Ollama app, then return here."
          : "Open the Ollama app, wait for its local service to start, then select Check now again.",
      );
    }
  } catch (error) {
    studio.ollamaStatus = { state: "error", running: false, compatible_models: [], error: { code: error.code, message: error.message } };
    studio.ollamaError = error;
    renderInferenceSettings();
    if (!automatic) showToast("Ollama check failed", error.message, error.details);
  } finally {
    studio.ollamaRefreshBusy = false;
    if (refreshButton?.isConnected && !automatic) {
      refreshButton.disabled = false;
      refreshButton.innerHTML = refreshLabel;
    }
    syncOllamaAutoDetection();
  }
}

function toggleRefine(open) {
  const panel = studio.root.querySelector("[data-refine-panel]");
  const outputPanel = studio.root.querySelector(".h3ps-output-panel");
  if (open && studio.mode === "Music3") toggleLyricsRefine(false);
  panel.hidden = !open;
  outputPanel.classList.toggle("is-refining", open);
  if (open) scheduleStudioFocus(() => panel.querySelector("textarea"));
}

function toggleLyricsRefine(open) {
  if (!studio) return;
  const panel = studio.root.querySelector("[data-lyrics-refine-panel]");
  if (open) toggleRefine(false);
  panel.hidden = !open;
  if (open) scheduleStudioFocus(() => panel.querySelector("textarea"));
}

async function cancelLyricsRefinement() {
  if (!studio.lyricsRequestBusy) {
    toggleLyricsRefine(false);
    return;
  }
  const submit = studio.root.querySelector("[data-lyrics-refine-submit]");
  submit.innerHTML = `<span class="h3ps-spinner"></span>Cancelling…`;
  try {
    await cancel();
  } catch (error) {
    showToast(error.code || "Cancel failed", error.message, error.details);
  }
}

async function submitLyricsRefinement() {
  const panel = studio.root.querySelector("[data-lyrics-refine-panel]");
  const submit = panel.querySelector("[data-lyrics-refine-submit]");
  const instruction = panel.querySelector("[data-lyrics-refine-instruction]").value.trim();
  const lyrics = studio.root.querySelector("[data-music-lyrics]");
  const currentLyrics = lyrics.value;
  const useMusicBrief = panel.querySelector("[data-lyrics-use-brief]").checked;
  const musicBrief = studio.root.querySelector("[data-music-brief]").value.trim();
  if (submit.disabled || studio.requestBusy) return;
  if (currentLyrics.trim() && !instruction) {
    showToast("Add a revision note", "Describe how the existing Lyrics should change.");
    return;
  }
  if (!currentLyrics.trim() && !instruction && (!useMusicBrief || !musicBrief)) {
    showToast("Describe the Lyrics", "Add an instruction or include a Music Brief to create new Lyrics.");
    return;
  }
  if (!studio.selectedModel) {
    showToast("No prompt model selected", "Choose a local model, connect llama.cpp, or configure an API provider.");
    return;
  }
  if (!studio.selectedModel.runtime_ready) {
    showToast("Model setup is incomplete", studio.selectedModel.setup_message || `Missing: ${studio.selectedModel.missing_dependencies.join(", ")}.`);
    return;
  }
  if (!generationModeIsAvailable()) return;
  if (!await prepareWriterRequest()) return;

  markActiveWriterRequest();
  studio.lyricsRequestBusy = true;
  submit.disabled = true;
  submit.innerHTML = `<span class="h3ps-spinner"></span>${currentLyrics.trim() ? "Refining…" : "Creating…"}`;
  setGenerationState("busy", currentLyrics.trim() ? "Refining lyrics" : "Creating lyrics", studio.selectedModel.name.split("/").pop());
  try {
    const result = await vramHandoffCoordinator.trackWriterRequest(refine(buildLyricsRefinePayload(studio, {
      currentLyrics,
      instruction,
      useMusicBrief,
      creativeBrief: musicBrief,
      seed: newGenerationSeed(),
    })));
    if (lyrics.value !== currentLyrics) {
      showToast("Lyrics kept", "The rewrite was not applied because you edited the Lyrics.");
      return;
    }
    studio.lyricsRestore = { lyrics: currentLyrics };
    lyrics.value = result.prompt;
    const restore = panel.querySelector("[data-lyrics-refine-restore]");
    restore.textContent = currentLyrics.trim() ? "Restore previous" : "Remove generated";
    restore.hidden = false;
    updateMusicLyricsCount();
    saveCurrentModeDraft();
    studio.desktopNotifications.notify("Lyrics request finished.");
    showToast(
      currentLyrics.trim() ? "Lyrics rewritten" : "Lyrics created",
      `${result.total_seconds.toFixed(1)}s · ${result.tokens_per_second.toFixed(1)} tok/s`,
    );
  } catch (error) {
    if (error.code !== "GENERATION_CANCELLED") studio.desktopNotifications.notify("Lyrics request failed. Open Writer for details.");
    if (error.code === "GENERATION_CANCELLED") showToast("Lyrics request cancelled", "The previous Lyrics were kept.");
    else if (error.code === "INSUFFICIENT_FREE_VRAM") showVramRetry(error, submitLyricsRefinement);
    else showToast(error.code || "Lyrics request failed", error.message, error.details);
  } finally {
    studio.lyricsRequestBusy = false;
    submit.disabled = false;
    submit.innerHTML = `${icon("write", 13)} Refine`;
    try {
      const status = await getStatus(studio.ollamaHost);
      updatePromptResidency(status);
    } catch {}
    clearActiveWriterRequest();
    setGenerationState("idle", "", "");
  }
}

async function submitRefinement() {
  if (studio.book?.queue?.handles()) return studio.book.queue.submit("refine");
  const panel = studio.root.querySelector("[data-refine-panel]");
  const submit = panel.querySelector("[data-refine-submit]");
  const instruction = panel.querySelector("textarea").value.trim();
  const output = studio.root.querySelector("[data-output]");
  if (submit.disabled || studio.requestBusy || !validSingleDuration()) return;
  if (!instruction) {
    showToast("Add a revision note", "Tell the model what should change in the current prompt.");
    return;
  }
  if (!studio.selectedModel) {
    showToast("No prompt model selected", "Choose a local model, connect llama.cpp, or configure an API provider.");
    return;
  }
  if (!studio.selectedModel.runtime_ready) {
    showToast("Model setup is incomplete", studio.selectedModel.setup_message || `Missing: ${studio.selectedModel.missing_dependencies.join(", ")}.`);
    return;
  }
  if (!generationModeIsAvailable()) return;
  const session = studio.sessionId, brief = currentBriefTextarea().value;
  if (!await prepareWriterRequest()) return;
  if (session !== studio.sessionId || currentBriefTextarea().value !== brief) return;
  const previousPrompt = output.value;
  const previousMeta = studio.root.querySelector(".h3ps-editor-meta span:last-child").textContent;
  markActiveWriterRequest();
  submit.disabled = true;
  submit.innerHTML = `<span class="h3ps-spinner"></span>Refining…`;
  setGenerationState("busy", "Refining prompt", studio.selectedModel.name.split("/").pop());
  try {
    const result = await vramHandoffCoordinator.trackWriterRequest(refine(buildRefinePayload(studio, {
      currentPrompt: previousPrompt,
      instruction,
      creativeBrief: currentBriefTextarea().value.trim(),
      lyrics: studio.mode === "Music3" ? studio.root.querySelector("[data-music-lyrics]").value : "",
      seed: newGenerationSeed(),
    })));
    if (session !== studio.sessionId || currentBriefTextarea().value !== brief) return;
    if (output.value !== previousPrompt) {
      showToast("Prompt kept", "The rewrite was not applied because you edited the prompt.");
      return;
    }
    studio.refineRestore = {
      prompt: previousPrompt,
      meta: previousMeta,
      lastModelPrompt: studio.lastModelPrompt,
      lastModelMeta: studio.lastModelMeta,
    };
    output.value = result.prompt;
    studio.lastModelPrompt = result.prompt;
    renderPromptHighlights();
    if (panel.querySelector("textarea").value.trim() === instruction) {
      panel.querySelector("textarea").value = "";
    }
    panel.querySelector("[data-refine-restore]").hidden = false;
    studio.lastModelMeta = formatGenerationMeta(result);
    syncRuntimeSummary(result);
    studio.root.querySelector(".h3ps-editor-meta span:last-child").textContent = studio.lastModelMeta;
    syncModifiedState();
    saveCurrentModeDraft();
    studio.desktopNotifications.notify("Refinement finished. Your prompt is ready.");
    showToast(
      result.thinking_fallback ? "Rewrite completed" : "Prompt rewritten",
      result.thinking_fallback
        ? thinkingFallbackMessage(result, "rewrite")
        : result.format_repair_applied
          ? result.format_repair_multimodal
            ? `The first draft failed ${result.format_repair_reason}; the existing references were checked again and repaired once.`
            : `The first draft failed ${result.format_repair_reason}; its format was repaired once without media.`
        : result.format_repair_failure
          ? `Format warning: ${result.format_repair_reason}; safe repair rejected because ${result.format_repair_failure}.`
        : `${result.total_seconds.toFixed(1)}s · ${result.tokens_per_second.toFixed(1)} tok/s · no media re-upload`,
    );
  } catch (error) {
    if (error.code !== "GENERATION_CANCELLED") studio.desktopNotifications.notify("Refinement failed. Open Writer for details.");
    if (error.code === "INSUFFICIENT_FREE_VRAM") showVramRetry(error, submitRefinement);
    else showToast(error.code || "Refinement failed", error.message, error.details);
  } finally {
    submit.disabled = false;
    submit.innerHTML = `${icon("write", 13)} Refine`;
    try {
      const status = await getStatus(studio.ollamaHost);
      updatePromptResidency(status);
    } catch {}
    clearActiveWriterRequest();
    setGenerationState("idle", "", "");
  }
}

function musicSystemPromptPanelMarkup(profile, label, description, hidden = false) {
  return `
    <div class="h3ps-system-prompt-panel" data-music-system-prompt-panel="${profile}" ${hidden ? "hidden" : ""}>
      <header class="h3ps-system-prompt-editor-heading">
        <button type="button" data-music-system-prompt-back>${icon("chevron", 12)} Back</button>
        <span><small>System prompt</small><strong>${label}</strong></span>
        <span class="h3ps-system-prompt-panel-status"><em data-system-prompt-status="${profile}">Default</em>${icon("check", 13)}</span>
      </header>
      <p>${description}</p>
      <textarea data-system-prompt="${profile}" maxlength="8000" spellcheck="true" disabled></textarea>
      <footer><small data-system-prompt-count="${profile}">0 / 8,000</small><button type="button" data-system-prompt-reset="${profile}" hidden>Restore default</button></footer>
    </div>`;
}

function syncFullscreenState() {
  if (!studio) return;
  studio.root.classList.toggle("is-fullscreen", studio.fullscreen);
  const button = studio.root.querySelector("[data-fullscreen-toggle]");
  button.setAttribute("aria-pressed", String(studio.fullscreen));
  button.setAttribute("aria-label", studio.fullscreen ? "Exit fullscreen" : "Enter fullscreen");
  button.title = studio.fullscreen ? "Exit fullscreen" : "Enter fullscreen";
  button.innerHTML = icon(studio.fullscreen ? "collapse" : "expand", 17);
}

function syncTheme() {
  if (!studio) return;
  studio.root.dataset.theme = studio.theme;
  studio.root.querySelector("[data-settings-theme]").value = studio.theme;
  studio.floatingMedia?.refresh();
  refreshWriterNodes();
  const button = studio.root.querySelector("[data-theme-toggle]");
  if (!button) return;
  const light = studio.theme === "light";
  button.innerHTML = icon(light ? "moon" : "sun", 17);
  button.setAttribute("aria-label", light ? "Switch to dark theme" : "Switch to light theme");
  button.title = light ? "Switch to dark theme" : "Switch to light theme";
  button.setAttribute("aria-pressed", String(light));
}

function setTheme(theme) {
  if (!studio) return;
  studio.theme = theme === "light" ? "light" : "dark";
  syncTheme();
  saveUserPreferences(localStorage, studio);
}

function syncInterfaceSize() {
  if (!studio) return;
  const size = INTERFACE_SIZES.includes(studio.interfaceSize) ? studio.interfaceSize : "100";
  const index = INTERFACE_SIZES.indexOf(size);
  studio.interfaceSize = size;
  studio.root.dataset.interfaceSize = size;
  studio.floatingMedia?.refresh();
  refreshWriterNodes();
  const slider = studio.root.querySelector("[data-interface-size-range]");
  const output = studio.root.querySelector("[data-interface-size-value]");
  const button = studio.root.querySelector("[data-interface-size-toggle]");
  if (slider) {
    slider.value = String(index);
    slider.setAttribute("aria-valuetext", `${size}%`);
    slider.style.setProperty("--h3ps-range", `${index / (INTERFACE_SIZES.length - 1) * 100}%`);
  }
  if (output) output.textContent = `${size}%`;
  if (button) {
    button.setAttribute("aria-label", `Interface size ${size}%`);
    button.title = `Interface size ${size}%`;
  }
}

function setInterfaceSize(size) {
  if (!studio) return;
  studio.interfaceSize = INTERFACE_SIZES.includes(String(size)) ? String(size) : "100";
  syncInterfaceSize();
  saveUserPreferences(localStorage, studio);
}

function setInterfaceSizeMenuOpen(open, restoreFocus = false) {
  if (!studio) return;
  const menu = studio.root.querySelector("[data-interface-size-menu]");
  const button = studio.root.querySelector("[data-interface-size-toggle]");
  menu.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  if (restoreFocus) button.focus();
}

function setFullscreen(fullscreen) {
  if (!HOST_CAPABILITIES.windowed) fullscreen = true;
  if (!studio || studio.fullscreen === fullscreen) return;
  studio.fullscreen = fullscreen;
  syncFullscreenState();
  requestAnimationFrame(updateBriefLayout);
  saveUserPreferences(localStorage, studio);
}

function createStudio() {
  if (studio) return studio;
  injectStyles();
  const studioBrandIcon = new URL("./assets/h3-prompt-writer-launcher.svg", import.meta.url).href;
  const root = document.createElement("div");
  root.className = "h3ps-root";
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = `
    <div class="h3ps-backdrop" data-close-studio></div>
    <section class="h3ps-modal" role="dialog" aria-label="H3 Prompt Writer" hidden>
      <header class="h3ps-header">
        <div class="h3ps-brand">
          <img class="h3ps-brandmark" src="${studioBrandIcon}" alt="H3 Prompt Writer">
          <span><strong>H3 Prompt Writer</strong></span>
        </div>
        <span class="h3ps-settings-crumb">${icon("chevron",14)} Settings</span>
        <nav class="h3ps-workspaces" aria-label="Writer workspace">
          <button type="button" data-workspace="video">H3 Video</button>
          <button type="button" data-workspace="image">H3 Image</button>
          <button type="button" data-workspace="music">Music 3</button>
        </nav>
        <div class="h3ps-header-meta">
          <div class="h3ps-guide-picker">
            <button class="h3ps-guide-button" type="button" aria-expanded="false" data-guide-toggle>Official guides ${icon("chevron", 13)}</button>
            <div class="h3ps-guide-menu" data-guide-menu hidden><span>Loading guides…</span></div>
          </div>
          <button class="h3ps-guide-button" type="button" data-open-settings-header>Settings</button>
          ${supportsWorkflowMedia() ? `<button class="h3ps-icon-button" type="button" data-open-floating-media title="Media panel" aria-label="Media panel">${icon("grid", 17)}</button>` : ""}
          <button class="h3ps-icon-button" type="button" title="Switch to light theme" aria-label="Switch to light theme" aria-pressed="false" data-theme-toggle>${icon("sun", 17)}</button>
          <div class="h3ps-interface-size-picker" data-interface-size-picker>
            <button class="h3ps-icon-button h3ps-interface-size-button" type="button" title="Interface size 100%" aria-label="Interface size 100%" aria-haspopup="true" aria-expanded="false" data-interface-size-toggle>Aa</button>
            <div class="h3ps-interface-size-menu" data-interface-size-menu hidden>
              <header><strong>Interface Size</strong><output data-interface-size-value>100%</output></header>
              <input type="range" min="0" max="3" step="1" value="0" aria-label="Interface size" data-interface-size-range>
              <div class="h3ps-interface-size-marks" aria-hidden="true"><span>100%</span><span>110%</span><span>120%</span><span>125%</span></div>
            </div>
          </div>
          <button class="h3ps-icon-button" type="button" title="Enter fullscreen" aria-label="Enter fullscreen" aria-pressed="false" data-fullscreen-toggle>${icon("expand", 17)}</button>
          <span class="h3ps-settings-heading"><button class="h3ps-secondary-button" type="button" data-close-settings hidden>${icon("back",15)} Back<span> to Generate</span></button></span>
          <button class="h3ps-icon-button" type="button" title="Close" data-close-studio>${icon("close", 18)}</button>
        </div>
      </header>

      ${settingsMarkup(icon)}

      <div class="h3ps-workspace-toolbar" data-generate-view>
        <nav class="h3ps-modes" role="tablist" aria-label="Generation mode" data-video-modes>
          ${Object.keys(MODES).map((mode) => `<button type="button" role="tab" data-mode="${mode}">${mode}</button>`).join("")}
        </nav>
        <nav class="h3ps-modes" role="tablist" aria-label="Image mode" data-image-modes hidden>
          <button type="button" role="tab" data-image-task="describe">Text to Image</button>
          <button type="button" role="tab" data-image-task="edit">Image Edit</button>
        </nav>
        <div class="h3ps-output-toolbar">
          <span data-output-label>Generated prompt</span>
          <div class="h3ps-output-badges"><button type="button" data-undo-edits hidden>Undo</button></div>
        </div>
      </div>

      <div class="h3ps-workspace" data-generate-view>
        <section class="h3ps-input-panel">
          <div data-video-inputs>
          <div class="h3ps-section-heading">
            <span><small>Media</small><strong data-h3ps-mode-title></strong></span>
            <div class="h3ps-section-actions">
              <div class="h3ps-clear-control" data-clear-control>
                ${splitMenuMarkup(icon, {label: "Actions", primary: "data-actions-menu-toggle", toggle: "data-clear-menu-toggle", menu: "data-clear-menu", ariaLabel: "Media actions", contents: `
                  ${supportsWorkflowMedia() ? `<button type="button" data-open-floating-media data-media-panel-action disabled title="Add media first"><strong>Media panel</strong><small>ADD TO WORKFLOW</small></button>` : ""}
                  <button type="button" data-open-composer disabled><strong>Compose</strong><small>Create collage</small></button>
                  <hr data-compose-separator>
                  ${supportsWorkflowMedia() ? `<button type="button" data-create-node><strong>Send to canvas</strong><small>New Writer node</small></button>` : ""}
                  <button type="button" data-draft-save><strong>Save text draft</strong><small>Download JSON</small></button>
                  <button type="button" data-draft-load><strong>Load text draft</strong><small>Open JSON</small></button>
                  <input type="file" accept=".json,application/json" data-draft-file hidden>
                  <hr data-draft-separator>
                  <button type="button" data-clear-action data-clear-media><strong>Clear media</strong><small>Keep prompts</small></button>
                  <button type="button" data-clear-action data-clear-prompts><strong>Clear prompts</strong><small>Keep media</small></button>
                  <button class="is-destructive" type="button" data-clear-action data-clear-all><strong>Clear all</strong><small>Media and prompts</small></button>
                `})}
              </div>
            </div>
          </div>
          <p class="h3ps-section-hint" data-h3ps-mode-hint></p>
          <div class="h3ps-media" data-h3ps-media></div>

          <div class="h3ps-control-grid">
            <div class="h3ps-field h3ps-duration-field"><span>Duration <b data-duration-label>10 seconds</b><button type="button" data-duration-fix hidden></button></span><div><input type="range" aria-label="Duration in seconds" min="1" max="${MAX_VIDEO_SECONDS}" step="1" value="10" data-duration-slider><i></i></div></div>
            ${aspectRatioMarkup(icon)}
          </div>

          <div class="h3ps-brief">
            <span><strong><label for="h3ps-video-brief">Creative brief</label></strong><small>Describe what should happen in the video</small></span>
            <div class="h3ps-creative-field">
              <textarea id="h3ps-video-brief" spellcheck="true" data-video-brief>Use identity and wardrobe from Picture 1 and the slow lateral camera movement from Video 1. A solitary character waits at a rain-soaked tram stop at blue hour, notices an approaching light and turns into the wind. End on a quiet, unresolved look; keep the shot cinematic, realistic and restrained.</textarea>
              <div role="separator" aria-label="Creative brief height" aria-orientation="horizontal"
                aria-controls="h3ps-video-brief" tabindex="0" data-creative-brief-grip
                title="Drag or use ↑ and ↓ to resize. Double-click or press Enter for automatic height."></div>
            </div>
            <small class="h3ps-char-count">0 characters</small>
          </div>

          </div>

          <div data-image-inputs hidden>
            <div class="h3ps-section-heading"><span><small>Media</small><strong>Reference images</strong></span></div>
            <p class="h3ps-section-hint" data-image-hint></p>
            <div class="h3ps-media" data-image-media></div>
            <div class="h3ps-brief">
              <span><strong><label for="h3ps-image-brief">Creative brief</label></strong></span>
              <div class="h3ps-creative-field">
                <textarea id="h3ps-image-brief" spellcheck="true" data-image-brief></textarea>
                <div role="separator" aria-label="Creative brief height" aria-orientation="horizontal"
                  aria-controls="h3ps-image-brief" tabindex="0" data-creative-brief-grip
                  title="Drag or use ↑ and ↓ to resize. Double-click or press Enter for automatic height."></div>
              </div>
              <small class="h3ps-char-count">0 characters</small>
            </div>
            <details class="h3ps-music-system-prompt h3ps-image-system" data-image-system>
              <summary class="h3ps-music-system-prompt-toggle"><strong>System Prompt</strong><span>${icon("chevron", 12)}</span></summary>
            </details>
          </div>

          <div class="h3ps-music-inputs" data-music-inputs hidden>
            <label class="h3ps-brief">
              <span><strong>Music brief</strong><button class="h3ps-music-clear" type="button" data-clear-music title="Clear the music brief and caption, keep lyrics">Clear prompts</button></span>
              <textarea spellcheck="true" maxlength="2000" data-music-brief>${MUSIC3_DEFAULT_DRAFT.brief}</textarea>
              <small class="h3ps-char-count">0 / 2,000</small>
            </label>
            <label class="h3ps-brief h3ps-lyrics">
              <span><strong>Lyrics</strong><small>Optional</small></span>
              <textarea spellcheck="true" maxlength="4000" data-music-lyrics placeholder="[Verse 1]&#10;...&#10;&#10;[Chorus]&#10;..."></textarea>
              <small class="h3ps-char-count">0 / 4,000</small>
            </label>
            <div class="h3ps-lyrics-refine-tools">
              <button class="h3ps-secondary-button" type="button" title="Refine Lyrics with the selected prompt model" data-lyrics-refine-toggle>${icon("write", 15)} Refine</button>
            </div>
            <section class="h3ps-refine h3ps-lyrics-refine" data-lyrics-refine-panel hidden>
              <div class="h3ps-refine-heading">
                <span><strong>Refine lyrics</strong><small>Create new Lyrics or rewrite the current text</small></span>
                <label class="h3ps-lyrics-brief-option"><input type="checkbox" data-lyrics-use-brief checked>Use Music Brief</label>
              </div>
              <textarea rows="2" data-lyrics-refine-instruction placeholder="Leave Lyrics empty to create new lyrics, or describe how to rewrite the existing lyrics."></textarea>
              <div class="h3ps-refine-actions">
                <button type="button" class="h3ps-text-button" data-lyrics-refine-restore hidden>Restore previous</button>
                <span></span>
                <button type="button" class="h3ps-text-button" data-lyrics-refine-cancel>Cancel</button>
                <button type="button" class="h3ps-refine-submit" data-lyrics-refine-submit>${icon("write", 13)} Refine</button>
              </div>
            </section>
            <section class="h3ps-music-system-prompt">
              <button class="h3ps-music-system-prompt-toggle" type="button" data-music-system-prompt-toggle aria-expanded="false">
                <strong>System prompt</strong>
                <span><em data-music-system-prompt-summary>Default</em>${icon("chevron", 12)}</span>
              </button>
              <div data-music-system-prompt-details hidden>
                <div class="h3ps-system-prompt-overview" data-music-system-prompt-overview>
                  <button type="button" data-music-system-prompt-profile="music3">
                    <span><strong>Caption</strong><small>Generated Caption</small></span>
                    <span><em data-system-prompt-summary-status="music3">Default</em><b>Edit</b>${icon("chevron", 12)}</span>
                  </button>
                  <button type="button" data-music-system-prompt-profile="music3_lyrics">
                    <span><strong>Lyrics</strong><small>Create and refine Lyrics</small></span>
                    <span><em data-system-prompt-summary-status="music3_lyrics">Default</em><b>Edit</b>${icon("chevron", 12)}</span>
                  </button>
                </div>
                <div class="h3ps-system-prompt-editor" data-music-system-prompt-editor hidden>
                  ${musicSystemPromptPanelMarkup("music3", "Caption", "Instructions used to create and refine the structured Music 3 caption.")}
                  ${musicSystemPromptPanelMarkup("music3_lyrics", "Lyrics", "Instructions used to create new Lyrics or rewrite the current Lyrics.", true)}
                </div>
              </div>
            </section>
          </div>

          ${generateModelSummaryMarkup(icon)}
        </section>

        <section class="h3ps-output-panel" aria-label="Generated result">
          <div class="h3ps-output-mobile-toolbar" aria-hidden="true"><span data-output-mobile-label>Generated prompt</span></div>
          <div class="h3ps-editor-wrap">
            <div class="h3ps-editor-highlight" data-prompt-highlights aria-hidden="true"></div>
            <textarea class="h3ps-editor" aria-label="Generated prompt" spellcheck="false" data-output>${SAMPLE_PROMPT}</textarea>
            <div class="h3ps-reference-peek" data-reference-peek hidden></div>
            <div class="h3ps-editor-meta"><span>${promptLengthMeta(SAMPLE_PROMPT)}</span></div>
          </div>
          <div class="h3ps-refine" data-refine-panel hidden>
            <div class="h3ps-refine-heading">
              <span><strong data-refine-title>Refine prompt</strong><small><span data-refine-helper>Describe only what should change</span><em data-refine-media-note>No media re-upload</em></small></span>
              <div class="h3ps-refine-heading-actions">
                <button type="button" class="h3ps-text-button" data-refine-restore hidden>Restore original</button>
                <button type="button" class="h3ps-text-button" data-refine-cancel>Cancel</button>
                <button type="button" class="h3ps-refine-submit" data-refine-submit>${icon("write", 13)} Refine</button>
              </div>
            </div>
            <textarea rows="2" data-refine-instruction placeholder="For example: make the camera movement slower and keep the ending more ambiguous."></textarea>
          </div>
          <div class="h3ps-output-actions">
            <span class="h3ps-output-primary-actions">
              <button class="h3ps-secondary-button" type="button" title="Refine with local LLM" data-refine-toggle>${icon("write", 15)} Refine</button>
            </span>
            ${copyButtonMarkup(icon, "data-copy", '<span class="h3ps-copy-text"><span data-copy-label>Copy prompt</span><span data-copy-feedback role="status"></span></span>')}
          </div>
        </section>
      </div>

      <footer class="h3ps-footer" data-generate-view>
        <div class="h3ps-footer-memory-actions">
          <button class="h3ps-memory-action" type="button" data-comfy-memory-action title="Unload models held by ComfyUI without clearing cached workflow results">${icon("memory", 15)}Free ComfyUI VRAM</button>
          <span class="h3ps-prompt-lifecycle-actions" data-prompt-lifecycle-actions></span>
        </div>
        <span data-ready-status role="status" aria-live="polite" aria-atomic="true"></span>
        <div class="h3ps-status is-busy" role="status" aria-live="polite" aria-atomic="true" data-status hidden><span><strong></strong><small data-status-detail></small></span></div>
        <div class="h3ps-footer-actions">
          <span class="h3ps-generation-options">
            <label class="h3ps-toggle-control"><input type="checkbox" data-thinking><span></span>Thinking</label>
            <label class="h3ps-toggle-control" data-keep-loaded-control title="Keep the prompt model in VRAM for the next prompt"><input type="checkbox" data-keep-loaded><span></span>Keep model loaded</label>
            ${autoVramControlMarkup(VRAM_HANDOFF_SUPPORTED)}
          </span>
          <button class="h3ps-primary-button" type="button" data-generate>${icon("generate", 16)}<span data-generate-label>Generate prompt</span></button>
        </div>
      </footer>
    </section>

    <div class="h3ps-other-models-backdrop" aria-hidden="true" data-other-models-backdrop hidden></div>
    <section class="h3ps-other-models-popover" role="dialog" aria-label="Other verified models" data-other-models-popover hidden>
      <header><span><strong>Other verified models</strong><small>Recommended GGUF and projector pairs</small></span><button class="h3ps-icon-button" type="button" aria-label="Close verified models" data-other-models-close>${icon("close", 16)}</button></header>
      <div class="h3ps-other-models-catalog" data-other-models-catalog></div>
    </section>

    <div class="h3ps-toast" data-h3ps-toast inert>
      <span class="h3ps-toast-icon" aria-hidden="true">
        ${icon("info", 17)}
        <svg viewBox="0 0 24 24" data-toast-warning><path d="M12 3 2 21h20L12 3Zm0 6v5m0 3v.1"/></svg>
        <svg viewBox="0 0 24 24" data-toast-error><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/></svg>
        <span data-toast-clock></span>
      </span>
      <span class="h3ps-toast-copy" role="status" aria-live="polite" aria-atomic="true">
        <strong data-toast-title></strong><span data-toast-message></span>
      </span>
      <button type="button" class="h3ps-toast-action" data-toast-action hidden></button>
      <button type="button" data-toast-dismiss aria-label="Dismiss notification" title="Dismiss">${icon("close", 16)}</button>
      <details data-toast-details hidden><summary>Technical details</summary><pre></pre></details>
    </div>`;
  document.body.appendChild(root);

  studio = { root, ...createStudioState({ sessionId: createSessionId(), storage: localStorage }) };
  bindToast(root.querySelector("[data-h3ps-toast]"));
  root.querySelector("[data-comfy-memory-action]").hidden = !HOST_CAPABILITIES.comfyMemory;
  if (!HOST_CAPABILITIES.windowed) {
    studio.fullscreen = true;
    root.querySelectorAll("[data-close-studio], [data-fullscreen-toggle]").forEach(control => { control.hidden = true; });
  }
  const onMediaToolOpenChange = (open) => {
    const modal = root.querySelector(".h3ps-modal");
    modal.inert = open;
    if (open) modal.removeAttribute("aria-modal");
    else if (root.classList.contains("is-open")) modal.setAttribute("aria-modal", "true");
  };
  const mediaToolUnavailable = (message) => showToast("Media tool unavailable", message);
  studio.mediaComposer = createLazyMediaTool(root, async () => {
    const { createMediaComposer } = await import("./media_composer.js");
    return createMediaComposer({
      root,
      icon,
      onAddPicture: addComposedPicture,
      getAddState: composerAddState,
      notify: (kind, message) => showToast(kind === "error" ? "Composer failed" : "Media Composer", message),
      onOpenChange: onMediaToolOpenChange,
    });
  }, mediaToolUnavailable);
  studio.mediaEditor = createLazyMediaTool(root, async () => {
    const { createMediaEditor } = await import("./media_editor.js");
    return createMediaEditor({
      root,
      icon,
      onAddFrame: async (blob, filename) => {
        const file = new File([blob], filename, { type: "image/png" });
        const action = () => uploadMedia(studio.sessionId, "Reference", [file]);
        const result = await action();
        studio.assets.push(...result.assets);
        showToast("Picture added", result.assets[0].reference);
        renderMedia(studio.mode);
      },
      onAddAudio: async (blob, filename) => {
        const action = () => uploadMedia(studio.sessionId, "Reference", [new File([blob], filename, { type: "audio/wav" })]);
        const result = await action();
        studio.assets.push(...result.assets);
        showToast("Audio added", `${result.assets[0].reference}. Connect the downloaded WAV separately in H3. Writer does not analyze sound; describe its role in the Brief.`);
        renderMedia(studio.mode);
      },
      request: (assetId, options) => editMedia(studio.sessionId, assetId, options),
      onSaved: (result) => {
        showToast("Media applied", "Crop and trim applied. The original source is preserved.");
        acceptMediaAssets(result.assets);
        renderMedia(studio.mode);
      },
      notify: (message) => showToast("Media Editor", message),
      onOpenChange: onMediaToolOpenChange,
    });
  }, mediaToolUnavailable);
  root.querySelector("[data-lyrics-use-brief]").checked = studio.musicLyricsUseBrief;
  updateDuration(root, studio.durationSeconds);
  studio.aspectControl = bindAspectRatio(root.querySelector('[data-choice-toggle="aspect"]').closest(".h3ps-choice"), studio.aspectRatio, value => {
    studio.aspectRatio = value;
    studio.book?.changed();
    saveUserPreferences(localStorage, studio);
  });
  syncTheme();
  syncInterfaceSize();
  syncFullscreenState();
  root.querySelectorAll("[data-close-studio]").forEach((el) => el.addEventListener("click", closeStudio));
  root.querySelector("[data-fullscreen-toggle]").addEventListener("click", () => setFullscreen(!studio.fullscreen));
  root.querySelector("[data-theme-toggle]").addEventListener("click", () => setTheme(studio.theme === "light" ? "dark" : "light"));
  root.querySelector("[data-settings-theme]").addEventListener("change", event => setTheme(event.target.value));
  root.querySelectorAll("[data-open-floating-media]").forEach(button => button.addEventListener("click", openFloatingMedia));
  root.querySelector("[data-create-node]")?.addEventListener("click", () => {
    setClearMenuOpen(false);
    if (validSingleDuration()) sendToCanvas();
  });
  root.querySelector("[data-open-composer]").addEventListener("click", (event) => openMediaComposer(event.currentTarget));
  root.querySelector("[data-interface-size-toggle]").addEventListener("click", () => {
    const menu = root.querySelector("[data-interface-size-menu]");
    setInterfaceSizeMenuOpen(menu.hidden);
  });
  root.querySelector("[data-interface-size-range]").addEventListener("input", (event) => {
    setInterfaceSize(INTERFACE_SIZES[Number(event.target.value)] || "100");
  });
  root.addEventListener("click", (event) => {
    if (studio.draftDefaultsArmed && !event.target.closest("[data-restore-default-drafts]")) disarmDraftDefaults();
    if (studio.toastDismissOnWorkspaceClick && !event.target.closest("[data-h3ps-toast]")) hideToast();
    if (!event.target.closest("[data-other-models-toggle], [data-other-models-popover]")) setOtherModelsPopover(false);
    if (!isRuntimeMenuInteraction(event.target)) closeRuntimeMenus();
    if (!isChoiceMenuInteraction(event.target)) {
      root.querySelectorAll("[data-choice-menu]").forEach((menu) => { menu.hidden = true; });
      root.querySelectorAll("[data-choice-toggle]").forEach((button) => button.setAttribute("aria-expanded", "false"));
    }
    if (!isGuideMenuInteraction(event.target)) {
      root.querySelectorAll("[data-guide-menu]").forEach((menu) => { menu.hidden = true; });
      root.querySelector("[data-guide-toggle]")?.setAttribute("aria-expanded", "false");
    }
    if (!event.target.closest("[data-interface-size-picker]")) setInterfaceSizeMenuOpen(false);
    if (!event.target.closest("[data-model-files-toggle], [data-model-files-menu]")) {
      root.querySelectorAll("[data-model-files-menu]").forEach((menu) => { menu.hidden = true; });
    }
    if (!event.target.closest("[data-clear-control]")) setClearMenuOpen(false);
  });
  root.querySelectorAll("[data-workspace]").forEach((button) => button.addEventListener("click", () => {
    if (studio.book) return studio.book.activate(button.dataset.workspace);
    const nextMode = button.dataset.workspace === "music" ? "Music3" : button.dataset.workspace === "image" ? "H3Image" : availableVideoMode(studio.selectedModel,studio.lastVideoMode);
    if (nextMode === studio.mode) return;
    stashCurrentModeDraft();
    if (!["Music3", "H3Image"].includes(studio.mode)) studio.lastVideoMode = studio.mode;
    studio.mode = nextMode;
    syncWorkspace();
    restoreModeDraft(studio.mode);
    renderMedia(studio.mode);
    syncRuntimeSummary();
    saveUserPreferences(localStorage, studio);
  }));
  root.querySelectorAll("[data-mode]").forEach((button) => button.addEventListener("click", () => {
    if (studio.book?.busy || !isGenerationModeAvailable(studio.selectedModel, button.dataset.mode)) return;
    if (button.dataset.mode === studio.mode) return;
    stashCurrentModeDraft();
    studio.mode = button.dataset.mode;
    studio.lastVideoMode = studio.mode;
    syncWorkspace();
    restoreModeDraft(studio.mode);
    renderMedia(studio.mode);
    syncRuntimeSummary();
    saveUserPreferences(localStorage, studio);
  }));
  root.querySelector("[data-image-system]").addEventListener("toggle", () => {
    placeImageSystemEditor(root.classList.contains("is-settings-open"));
  });
  root.querySelectorAll("[data-image-task]").forEach(button => button.addEventListener("click", () => {
    if (studio.requestBusy || studio.book?.busy || studio.imageTask === button.dataset.imageTask) return;
    stashCurrentModeDraft();
    studio.imageTask = button.dataset.imageTask;
    saveUserPreferences(localStorage, studio);
    toggleRefine(false);
    restoreModeDraft("H3Image");
    rememberReferenceInsertTarget(currentBriefTextarea());
    renderImageInput();
    studio.book?.changed();
  }));
  root.querySelector("[data-open-settings-header]").addEventListener("click", () => setSettingsOpen(true));
  root.querySelector("[data-open-settings]").addEventListener("click", () => setSettingsOpen(true));
  root.querySelector("[data-close-settings]").addEventListener("click", () => setSettingsOpen(false));
  root.querySelector("[data-clear-music]").onclick = () => clearCurrentPrompts();
  root.querySelector("[data-clear-media]").addEventListener("click", () => {
    setClearMenuOpen(false);
    clearCurrentMedia();
  });
  root.querySelectorAll("[data-clear-menu-toggle], [data-actions-menu-toggle]").forEach(toggle => toggle.addEventListener("click", () => {
    const menu = root.querySelector("[data-clear-menu]");
    if (menu.hidden) studio.actionsOpener = toggle;
    setClearMenuOpen(menu.hidden);
  }));
  root.querySelector("[data-clear-prompts]").addEventListener("click", () => {
    setClearMenuOpen(false);
    clearCurrentPrompts();
  });
  root.querySelector("[data-clear-all]").addEventListener("click", () => {
    setClearMenuOpen(false);
    clearCurrentMedia({ includePrompts: true });
  });
  root.querySelector("[data-generate]").addEventListener("click", startGenerationPreview);
  studio.desktopNotifications = createDesktopNotifications({ storage: localStorage, document, window });
  const notificationsToggle = root.querySelector("[data-desktop-notifications]");
  const syncNotifications = () => {
    notificationsToggle.checked = studio.desktopNotifications.enabled;
    root.querySelector("[data-desktop-notifications-hint]").title = studio.desktopNotifications.hint;
  };
  notificationsToggle.addEventListener("change", async () => {
    notificationsToggle.disabled = true;
    try { await studio.desktopNotifications.setEnabled(notificationsToggle.checked); }
    finally { notificationsToggle.disabled = false; syncNotifications(); }
  });
  syncNotifications();
  const hideLauncherToggle = root.querySelector("[data-hide-launcher]");
  root.querySelector("[data-launcher-settings]").hidden = !HOST_CAPABILITIES.windowed;
  syncLauncherVisibility();
  hideLauncherToggle.addEventListener("change", async () => {
    hideLauncherToggle.disabled = true;
    try {
      await app.extensionManager.setting.set(HIDE_LAUNCHER_SETTING, hideLauncherToggle.checked);
    } catch (error) {
      showToast("Setting not saved", error.message);
    } finally {
      hideLauncherToggle.disabled = false;
      syncLauncherVisibility();
    }
  });
  root.querySelector("[data-draft-save]").onclick=()=>{ setClearMenuOpen(false); saveTextDraft(); };
  const draftInput=root.querySelector("[data-draft-file]");
  root.querySelector("[data-draft-load]").onclick=()=>{ if(!studio.requestBusy) { setClearMenuOpen(false); draftInput.click(); } };
  draftInput.onchange=async()=>{
    const file=draftInput.files[0]; draftInput.value="";
    if(!file || studio.requestBusy) return;
    try {
      if(file.size>2_000_000) throw Error("Draft file is too large (maximum 2 MB).");
      const value=parseDraft(await file.text());
      showToast("Load text draft?", "Opens in a new tab without media. Single drafts also restore their system instructions in Settings.",
        value.media.length ? {references:value.media} : null, {label:"Load draft",onClick:()=>loadTextDraft(value)},
        {sticky:true, tone:"neutral"});
    } catch(error) { showToast("Load draft",error.message); }
  };
  root.querySelector("[data-restore-default-drafts]").addEventListener("click", restoreDefaultDrafts);
  root.querySelector("[data-comfy-memory-action]").addEventListener("click", () => releaseComfyVram());
  root.querySelector("[data-guide-toggle]").addEventListener("click", async () => {
    const menu = root.querySelector("[data-guide-menu]");
    menu.hidden = !menu.hidden;
    root.querySelector("[data-guide-toggle]").setAttribute("aria-expanded", String(!menu.hidden));
    if (menu.hidden) return;
    if (studio.mode === "H3Image") {
      menu.innerHTML = `<a href="https://github.com/MiniMax-AI/MiniMax-H3-Image/blob/40850901ab938303b5274122b5f305ebc5b75c80/skills/h3-image-prompt-writing/SKILL.md" target="_blank" rel="noopener noreferrer"><strong>MiniMax H3 Image</strong><small>Official prompt-writing skill</small></a>`;
      return;
    }
    if (studio.mode === "Music3") {
      menu.innerHTML = `<a href="${MUSIC3_GUIDE_URL}" target="_blank" rel="noopener noreferrer"><strong>Music Caption Rewriter</strong><small>Official MiniMax Music 3 guide</small></a>`;
      return;
    }
    try {
      if (!studio.guides.length) {
        const result = await getGuides();
        studio.guides = result.guides;
      }
      menu.innerHTML = studio.guides.map((guide) => `<a href="${escapeHtml(guide.source_url)}" target="_blank" rel="noopener noreferrer"><strong>${escapeHtml(guide.filename)}</strong><small>${escapeHtml(guide.modes.join(" · "))}</small></a>`).join("");
    } catch (error) {
      showToast(error.code || "Guide unavailable", error.message, error.details);
    }
  });

  root.querySelector("[data-duration-fix]").addEventListener("click", () => {
    const slider = root.querySelector("[data-duration-slider]");
    slider.value = String(MAX_VIDEO_SECONDS);
    slider.dispatchEvent(new Event("input",{bubbles:true}));
    slider.focus();
  });
  root.querySelector("[data-duration-slider]").addEventListener("input", (event) => {
    const seconds = Number(event.target.value);
    studio.durationSeconds = seconds;
    updateDuration(root, seconds);
    saveUserPreferences(localStorage, studio);
  });
  root.querySelector("[data-runtime-defaults]").addEventListener("click", () => {
    closeRuntimeMenus();
    if (studio.settingsProvider === "ollama") {
      studio.ollamaContextTokens = null;
      root.querySelector("[data-ollama-context-input]").value = "";
    } else {
      studio.contextProfile = studio.kvCache = studio.reasoningEffort = "auto";
      studio.contextTokens = null;
    }
    studio.generationBudget = "auto";
    studio.generationBudgetTokens = null;
    rememberRuntimePreferences();
    syncRuntimeSummary();
    syncThinkingAvailability();
    saveUserPreferences(localStorage, studio);
    root.querySelector(studio.settingsProvider === "ollama" ? "[data-ollama-context-input]" : '[data-runtime-toggle="context"]').focus();
  });
  root.querySelectorAll("[data-runtime-toggle]").forEach((button) => button.addEventListener("click", (event) => {
    event.preventDefault();
    const name = button.dataset.runtimeToggle;
    const menu = root.querySelector(`[data-runtime-menu="${name}"]`);
    const open = menu.hidden;
    closeRuntimeMenus();
    setRuntimeMenuOpen(name, open);
  }));
  root.querySelectorAll("[data-runtime-option]").forEach((button) => button.addEventListener("click", (event) => applyRuntimeOption(button, event)));
  root.querySelector("[data-custom-context-input]").addEventListener("input", (event) => {
    const value = Number(event.target.value);
    studio.contextTokens = Number.isInteger(value) && value > 0 ? value : null;
    syncRuntimeSummary();
    syncThinkingAvailability();
    rememberRuntimePreferences();
    saveUserPreferences(localStorage, studio);
  });
  root.querySelector("[data-ollama-context-input]").addEventListener("change", ({ target }) => {
    if (!target.reportValidity()) {
      showToast("Ollama context", target.validationMessage);
      target.value = studio.ollamaContextTokens ?? "";
      return;
    }
    studio.ollamaContextTokens = target.value === "" ? null : target.valueAsNumber;
    syncThinkingAvailability();
    syncRuntimeSummary();
    saveUserPreferences(localStorage, studio);
  });
  root.querySelector("[data-custom-generation-budget-input]").addEventListener("input", (event) => {
    const value = Number(event.target.value);
    studio.generationBudgetTokens = Number.isInteger(value) && value > 0 ? value : null;
    syncRuntimeSummary();
    rememberRuntimePreferences();
    saveUserPreferences(localStorage, studio);
  });
  syncRuntimeSummary();
  root.querySelectorAll("[data-system-prompt-profile]").forEach((button) => button.addEventListener("click", () => {
    setSystemPromptProfile(button.dataset.systemPromptProfile);
  }));
  root.querySelectorAll("[data-music-system-prompt-profile]").forEach((button) => button.addEventListener("click", () => {
    setMusicSystemPromptProfile(button.dataset.musicSystemPromptProfile);
    setMusicSystemPromptEditorOpen(true);
  }));
  root.querySelectorAll("[data-music-system-prompt-back]").forEach((button) => button.addEventListener("click", () => {
    setMusicSystemPromptEditorOpen(false);
  }));
  root.querySelector("[data-music-system-prompt-toggle]").addEventListener("click", () => {
    setMusicSystemPromptExpanded(!studio.musicSystemPromptExpanded);
  });
  root.querySelectorAll("[data-system-prompt]").forEach(textarea => textarea.addEventListener("input", () => editSystemPrompt(textarea)));
  root.querySelectorAll("[data-system-prompt-save]").forEach(button => button.addEventListener("click", () => {
    const textarea = button.closest("[data-system-prompt-panel]").querySelector("textarea");
    commitSystemPrompt(textarea);
    textarea.focus({preventScroll:true});
  }));
  root.querySelectorAll("[data-system-prompt-cancel]").forEach(button => button.addEventListener("click", () => {
    const profile = button.dataset.systemPromptCancel;
    promptEdits(studio.customSystemPrompts).delete(profile);
    syncSystemPromptEditor(profile);
    button.closest("[data-system-prompt-panel]").querySelector("textarea").focus({preventScroll:true});
  }));
  root.querySelectorAll("[data-system-prompt-reset]").forEach((button) => button.addEventListener("click", () => {
    const profile = button.dataset.systemPromptReset;
    const textarea = button.closest(".h3ps-system-prompt-panel").querySelector("textarea");
    textarea.value = studio.systemPromptDefaults[profile];
    editSystemPrompt(textarea);
    textarea.focus({preventScroll:true});
    if (!button.closest("[data-settings-view]")) showToast("System Prompt reset", "The built-in prompt is active.");
  }));
  root.querySelector("[data-thinking]").addEventListener("change", (event) => {
    studio.thinking = event.target.checked;
    syncRuntimeSummary();
  });
  root.querySelector("[data-keep-loaded]").addEventListener("change", (event) => {
    studio.keepModelLoaded = event.target.checked;
  });
  root.querySelector("[data-vram-handoff]")?.addEventListener("change", (event) => {
    studio.vramHandoff = event.target.checked;
    saveUserPreferences(localStorage, studio);
  });
  const updateBriefCount = () => {
    updateBriefLayout();
    saveCurrentModeDraft();
  };
  root.querySelectorAll("[data-video-brief], [data-music-brief], [data-image-brief]").forEach((brief) => brief.addEventListener("input", updateBriefCount));
  root.querySelector("[data-music-lyrics]").addEventListener("input", () => {
    updateMusicLyricsCount();
    saveCurrentModeDraft();
  });
  root.querySelector("[data-lyrics-use-brief]").addEventListener("change", (event) => {
    studio.musicLyricsUseBrief = event.target.checked;
    saveUserPreferences(localStorage, studio);
  });

  bindSettingsNavigation(root, visitSettings);
  root.querySelector("[data-model-refresh]").addEventListener("click", async () => {
    await refreshModels();
    const count = localModels().length;
    showToast("Models refreshed", `${count} supported local model${count === 1 ? "" : "s"} found.`);
  });
  root.querySelector("[data-installed-model]").addEventListener("change", (event) => {
    selectModel(localModels().find((model) => model.id === event.target.value));
  });
  root.querySelector("[data-provider-detail]").addEventListener("click", (event) => {
    const ollamaHostSummary = event.target.closest("[data-ollama-host-settings] summary");
    if (ollamaHostSummary) {
      studio.ollamaHostSettingsOpen = !ollamaHostSummary.closest("details").open;
      return;
    }
    const ollamaStorageSummary = event.target.closest("[data-ollama-storage-help] summary");
    if (ollamaStorageSummary) {
      studio.ollamaStorageHelpOpen = !ollamaStorageSummary.closest("details").open;
      return;
    }
    const apiPreset = event.target.closest("[data-api-preset]");
    if (apiPreset) {
      chooseApiProviderPreset(apiPreset.dataset.apiPreset);
      return;
    }
    const apiDisconnect = event.target.closest("[data-api-disconnect]");
    const samplingReset = event.target.closest("[data-api-sampling-reset]");
    if (samplingReset) {
      saveApiSampling(samplingReset.closest("form"), true);
      return;
    }
    if (apiDisconnect) {
      disconnectConfiguredApiProvider();
      return;
    }
    const apiModelRefresh = event.target.closest("[data-api-model-refresh]");
    if (apiModelRefresh) {
      refreshApiProviderModels();
      return;
    }
    const ollamaRefresh = event.target.closest("[data-ollama-refresh]");
    if (ollamaRefresh) {
      refreshOllama();
      return;
    }
    const copyOllamaCommand = event.target.closest("[data-copy-ollama-command]");
    if (copyOllamaCommand) {
      const command = copyOllamaCommand.dataset.copyOllamaCommand;
      navigator.clipboard.writeText(command);
      showToast("Command copied", `${command} · paste it into Terminal or PowerShell.`);
      return;
    }
    const ollamaAddModel = event.target.closest("[data-ollama-add-model]");
    if (ollamaAddModel) {
      studio.ollamaAddModelOpen = !studio.ollamaAddModelOpen;
      renderInferenceSettings();
      root.querySelector("[data-ollama-add-model]")?.focus({preventScroll:true});
      return;
    }
    const copyDirectRuntimeCommand = event.target.closest("[data-copy-direct-runtime-command]");
    if (copyDirectRuntimeCommand) {
      const command = copyDirectRuntimeCommand.dataset.copyDirectRuntimeCommand;
      navigator.clipboard.writeText(command);
      showToast("Command copied", "Paste it into PowerShell or CMD from the ComfyUI portable folder.");
      return;
    }
    const externalDisconnect = event.target.closest("[data-external-server-disconnect]");
    if (externalDisconnect) {
      disconnectExternalServer();
      return;
    }
    const otherModelsToggle = event.target.closest("[data-other-models-toggle]");
    if (otherModelsToggle) {
      const popover = root.querySelector("[data-other-models-popover]");
      setOtherModelsPopover(popover.hidden);
      return;
    }
    const filesToggle = event.target.closest("[data-model-files-toggle]");
    if (filesToggle) {
      const menu = filesToggle.closest(".h3ps-model-files").querySelector("[data-model-files-menu]");
      root.querySelectorAll("[data-model-files-menu]").forEach((item) => { if (item !== menu) item.hidden = true; });
      menu.hidden = !menu.hidden;
      return;
    }
    const copyPath = event.target.closest("[data-copy-model-path]");
    if (copyPath) {
      navigator.clipboard.writeText(studio.modelDirectory || "ComfyUI/models/LLM/");
      showToast("Model path copied", studio.modelDirectory || "ComfyUI/models/LLM/");
      return;
    }
  });
  root.querySelector("[data-provider-detail]").addEventListener("change", (event) => {
    if (event.target.matches("[data-ollama-tier]")) {
      studio.ollamaTier = event.target.value;
      renderInferenceSettings();
      root.querySelector("[data-ollama-tier]")?.focus({preventScroll:true});
      return;
    }
    const apiModel = event.target.closest("[data-api-model]");
    if (apiModel) {
      const model = studio.apiProviderModels.find((item) => item.remote_model === apiModel.value);
      if (model) selectModel(model);
      return;
    }
    const select = event.target.closest("[data-ollama-model]");
    if (select) {
      const model = ollamaModels().find((item) => item.remote_model === select.value);
      if (model) selectModel(model);
    }
  });
  root.querySelector("[data-provider-detail]").addEventListener("submit", (event) => {
    const samplingForm = event.target.closest("[data-api-sampling-form]");
    if (samplingForm) {
      event.preventDefault();
      saveApiSampling(samplingForm);
      return;
    }
    const ollamaHostForm = event.target.closest("[data-ollama-host-form]");
    if (ollamaHostForm) {
      event.preventDefault();
      configureOllamaHost(ollamaHostForm);
      return;
    }
    const apiForm = event.target.closest("[data-api-provider-form]");
    if (apiForm) {
      event.preventDefault();
      connectConfiguredApiProvider(apiForm);
      return;
    }
    const form = event.target.closest("[data-external-server-form]");
    if (!form) return;
    event.preventDefault();
    connectExternalServer(form);
  });
  root.querySelector("[data-other-models-close]").addEventListener("click", () => setOtherModelsPopover(false));
  root.querySelector("[data-other-models-popover]").addEventListener("click", (event) => {
    const filesToggle = event.target.closest("[data-model-files-toggle]");
    if (!filesToggle) return;
    const menu = filesToggle.closest(".h3ps-model-files").querySelector("[data-model-files-menu]");
    root.querySelectorAll("[data-model-files-menu]").forEach((item) => { if (item !== menu) item.hidden = true; });
    menu.hidden = !menu.hidden;
  });
  root.querySelector(".h3ps-input-panel").addEventListener("scroll", () => setOtherModelsPopover(false));
  root.querySelector("[data-settings-scroll]").addEventListener("scroll", () => setOtherModelsPopover(false));
  window.addEventListener("resize", () => {
    updateBriefCount();
  });
  root.querySelector("[data-refine-toggle]").addEventListener("click", () => toggleRefine(root.querySelector("[data-refine-panel]").hidden));
  root.querySelector("[data-refine-cancel]").addEventListener("click", () => toggleRefine(false));
  root.querySelector("[data-refine-submit]").addEventListener("click", submitRefinement);
  root.querySelector("[data-lyrics-refine-toggle]").addEventListener("click", () => {
    toggleLyricsRefine(root.querySelector("[data-lyrics-refine-panel]").hidden);
  });
  root.querySelector("[data-lyrics-refine-cancel]").addEventListener("click", cancelLyricsRefinement);
  root.querySelector("[data-lyrics-refine-submit]").addEventListener("click", submitLyricsRefinement);
  root.querySelector("[data-lyrics-refine-restore]").addEventListener("click", () => {
    if (studio.lyricsRestore == null) return;
    const lyrics = root.querySelector("[data-music-lyrics]");
    const previousLyrics = studio.lyricsRestore.lyrics;
    lyrics.value = previousLyrics;
    studio.lyricsRestore = null;
    root.querySelector("[data-lyrics-refine-restore]").hidden = true;
    updateMusicLyricsCount();
    saveCurrentModeDraft();
    showToast(
      previousLyrics.trim() ? "Previous Lyrics restored" : "Generated Lyrics removed",
      "The AI Lyrics change was discarded.",
    );
  });
  root.querySelector("[data-refine-restore]").addEventListener("click", () => {
    if (studio.refineRestore == null) return;
    const output = root.querySelector("[data-output]");
    output.value = studio.refineRestore.prompt;
    studio.lastModelPrompt = studio.refineRestore.lastModelPrompt;
    studio.lastModelMeta = studio.refineRestore.lastModelMeta;
    renderPromptHighlights();
    root.querySelector(".h3ps-editor-meta span:last-child").textContent = studio.refineRestore.meta;
    studio.refineRestore = null;
    root.querySelector("[data-refine-restore]").hidden = true;
    syncModifiedState();
    saveCurrentModeDraft();
    showToast("Previous prompt restored", "The AI rewrite was discarded.");
  });
  root.querySelector("[data-undo-edits]").addEventListener("click", () => {
    if (typeof studio.lastModelPrompt !== "string") return;
    const output = root.querySelector("[data-output]");
    output.value = studio.lastModelPrompt;
    root.querySelector(".h3ps-editor-meta span:last-child").textContent = studio.lastModelMeta;
    renderPromptHighlights();
    syncModifiedState();
    saveCurrentModeDraft();
    showToast("Edits undone", "Restored the latest AI-generated prompt.");
  });
  root.querySelector("[data-copy]").addEventListener("click", () => copyPromptText(root.querySelector("[data-output]").value, studio.mode === "Music3" ? "caption" : "prompt"));
  root.querySelector("[data-output]").addEventListener("input", () => {
    syncModifiedState();
    renderPromptHighlights();
    syncOutputLengthMeta();
    saveCurrentModeDraft();

  });
  root.querySelector("[data-output]").addEventListener("scroll", renderPromptHighlights);
  const editor = root.querySelector("[data-output]");
  new ResizeObserver(renderPromptHighlights).observe(editor);
  const supportedReferenceEditors = root.querySelectorAll("[data-video-brief], [data-image-brief], [data-output], [data-refine-instruction]");
  supportedReferenceEditors.forEach((field) => {
    ["focus", "click", "keyup", "select", "input"].forEach((type) => field.addEventListener(type, () => rememberReferenceInsertTarget(field)));
  });
  const editorWrap = root.querySelector(".h3ps-editor-wrap");
  const peek = root.querySelector("[data-reference-peek]");
  editor.addEventListener("focus", () => {
    editorWrap.classList.add("is-editing");
    peek.hidden = true;
  });
  editor.addEventListener("blur", () => setTimeout(() => editorWrap.classList.remove("is-editing"), 80));
  root.querySelector("[data-prompt-highlights]").addEventListener("pointerover", (event) => {
    const mark = event.target.closest("[data-prompt-reference]");
    if (!mark || editorWrap.classList.contains("is-editing")) return;
    const reference = mark.dataset.promptReference;
    const asset = studio.assets.find((item) => item.mode === studio.mode && item.reference === reference);
    if (!asset) return;
    const visual = asset.type === "audio"
      ? `<span class="h3ps-peek-audio">${icon("audio", 18)}</span>`
      : `<img src="${asset.preview_url}" alt="">`;
    peek.innerHTML = `${visual}<span><strong>${escapeHtml(reference)}</strong><small>${escapeHtml(asset.filename)}</small></span>`;
    const markRect = mark.getBoundingClientRect();
    const wrapRect = editorWrap.getBoundingClientRect();
    peek.style.left = `${Math.max(8, Math.min(markRect.left - wrapRect.left, wrapRect.width - 190))}px`;
    peek.style.top = `${Math.max(8, markRect.top - wrapRect.top - 62)}px`;
    peek.hidden = false;
  });
  root.querySelector("[data-prompt-highlights]").addEventListener("pointerout", (event) => {
    if (event.target.closest("[data-prompt-reference]")) peek.hidden = true;
  });
  root.querySelector("[data-prompt-highlights]").addEventListener("click", () => editor.focus());
  studio.sequence = createSequenceWorkspace({
    root, icon, storage: localStorage, assets: () => studio.assets,
    get ownsWorkspace() { return Boolean(studio.book); },
    editingVideo: () => Boolean(studio.book) && !["H3Image","Music3"].includes(studio.mode),
    onPersist: () => studio.book?.changed(),
    isBusy: () => studio.requestBusy || Boolean(studio.book?.queue?.busy),
    snapshot: () => {
      if (!studio.selectedModel?.runtime_ready) throw new Error("Select a ready prompt model in Settings.");
      studio.modelSelectionRevision = (studio.modelSelectionRevision || 0) + 1;
      return buildGeneratePayload(studio, { creativeBrief: "", seed: newGenerationSeed() });
    },
    prepare: prepareWriterRequest,
    run: (payload, onEvent) => vramHandoffCoordinator.trackWriterRequest(generateSequence(payload, onEvent)),
    cancel: (operationId) => cancelSequence(operationId, studio.sessionId),
    busy: (busy) => {
      if (busy) markActiveWriterRequest(); else clearActiveWriterRequest();
      setGenerationState(busy ? "busy" : "idle", "Generating sequence", "Completed prompts are kept as each chunk finishes");
      root.querySelector(".h3ps-generation-options").inert = busy;
      root.querySelector("[data-settings-view]").inert = busy;
      if (!busy) void refreshSequenceResidency(studio, getStatus, status => {
        updatePromptResidency(status);
        syncLifecycleActions();
      });
    },
    refresh: () => { syncWorkspace(); renderMedia(studio.mode); },
    clearMedia: () => clearCurrentMedia(),
    settled: (status) => studio.desktopNotifications.notify(status === "complete" ? "Sequence generation finished." : "Sequence needs attention. Open Writer for details."),
    error(error) {
      const chunk = error.chunkId && Array.from(root.querySelectorAll("[data-chunk]")).find(el => el.dataset.chunk === error.chunkId);
      const note = chunk?.querySelector("[data-seq-attention]");
      const action = note ? { label:"Review chunk", onClick() {
        if (!note.isConnected || note.hidden) return;
        note.open = true;
        note.scrollIntoView({block:"center"});
        focusAvailableControl(note.querySelector("summary"));
      } } : null;
      showToast("Sequence", error.message, error.details || null, action,
        {...sequenceNotificationOptions(error), tone:error.severity === "warning" ? "warning" : "error"});
    },
    copy: (text) => copyPromptText(text, "sequence", null),
    insert: (editor, reference) => insertReferenceAtCaret(editor, reference, editor.selectionStart),
  });
  syncWorkspace();
  restoreModeDraft(studio.mode);
  renderMedia(studio.mode);
  renderPromptHighlights();
  syncSystemPromptEditors();
  setMusicSystemPromptProfile(studio.musicSystemPromptProfile);
  studio.book = createWriterWorkspace({
    studio, icon, escape:escapeHtml, uid:createSessionId, toast:showToast, dismiss:hideToast, fields:currentDraftFields, saveTextDraft,
    hasCanvas:HOST_CAPABILITIES.workflowMedia,
    history:createBookHistory, queue:createBookQueue, inference:workInference(), brief:currentBriefTextarea, copy:copyPromptText,
    clearPrompts:clearCurrentPrompts, clearMedia:clearCurrentMedia,
    modified:syncModifiedState, refine:toggleRefine,
    refresh() {
      syncWorkspace(); restoreModeDraft(studio.mode); renderMedia(studio.mode);
      syncRuntimeSummary(); syncSystemPromptEditors();
    },
  });
  studio.briefSizes = new Map(Array.from(root.querySelectorAll("[data-video-brief], [data-image-brief]"),
    field => [field, bindCreativeBriefSize(field, () => studio.book.storage.viewScope, localStorage)]));
  studio.bookLoaded = studio.book.open();
  studio.discovery = studio.bookLoaded.then(refreshModels);
  return studio;
}

function supportsWorkflowMedia() {
  return HOST_CAPABILITIES.workflowMedia && !!(app.canvas?.graph && window.LiteGraph?.createNode && app.clientPosToCanvasPos);
}

async function openFloatingMedia() {
  const current = createStudio();
  if (current.bookLoaded) await current.bookLoaded;
  const hasMedia = () => current.assets.some(asset => ["image", "video", "audio"].includes(asset.type) && asset.content_url);
  if (!hasMedia()) { openStudio(); showToast("Add media first", ""); return; }
  if (!supportsWorkflowMedia()) { openStudio(); showToast("Workflow canvas unavailable", ""); return; }
  const request = ++mediaPanelRequest;
  try {
    if (!current.floatingMedia) {
      current.floatingMediaPending ||= Promise.all([
        import("./floating_media.js"), import("./workflow_media.js"), import("/scripts/api.js"),
      ]).then(([{ createFloatingMediaPanel }, { createWorkflowMediaTransfer, createMediaMaterializer, workflowMediaSnapshot }, { api }]) => {
        current.floatingMedia = createFloatingMediaPanel({
          app, getState: () => current, icon, openWriter: openStudio,
          transfer: createWorkflowMediaTransfer({ app, liteGraph: window.LiteGraph,
            getWorkflowRevision: () => workflowRevision,
            isCurrentMedia: snapshot => workflowMediaSnapshot(current.assets.find(asset => asset.id === snapshot.id))?.url === snapshot.url,
            materialize: createMediaMaterializer((...args) => api.fetchApi(...args)) }),
        });
      }).finally(() => { current.floatingMediaPending = null; });
      await current.floatingMediaPending;
    }
    if (request !== mediaPanelRequest) return;
    if (!hasMedia()) { openStudio(); showToast("Add media first", ""); return; }
    if (closeStudio() === false) return;
    current.floatingMedia.open();
  } catch (error) { showToast("Media panel unavailable", error.message); }
}

function focusAvailableControl(element) {
  if (
    !element?.isConnected ||
    element.disabled ||
    element.closest('[hidden], [inert], [aria-hidden="true"]') ||
    !element.getClientRects().length
  ) return false;
  element.focus({ preventScroll: true });
  return document.activeElement === element;
}

function scheduleStudioFocus(target) {
  const current = studio;
  const epoch = studioFocusEpoch;
  requestAnimationFrame(() => {
    if (
      studio !== current ||
      epoch !== studioFocusEpoch ||
      !current.root.classList.contains("is-open")
    ) return;
    focusAvailableControl(target());
  });
}

function openStudio() {
  mediaPanelRequest++;
  const current = createStudio();
  if (current.root.classList.contains("is-open")) return;
  studioFocusEpoch++;
  current.floatingMedia?.suspend(true);
  const modal = current.root.querySelector(".h3ps-modal");
  const opener = document.activeElement;
  studioReturnFocus = opener instanceof HTMLElement && !current.root.contains(opener) ? opener : null;
  setMusicSystemPromptExpanded(false);
  syncMusicSystemPromptSummary();
  modal.hidden = false;
  modal.inert = false;
  modal.setAttribute("aria-modal", "true");
  current.root.classList.add("is-open");
  current.root.setAttribute("aria-hidden", "false");
  document.body.classList.add("h3ps-modal-open");
  modal.tabIndex = -1;
  updateBriefLayout();
  scheduleStudioFocus(() => modal.querySelector("[data-close-settings]:not([hidden])") ||
    modal.querySelector("button[data-close-studio]:not([hidden])") || modal);
}

function closeStudio() {
  if (!HOST_CAPABILITIES.windowed) return false;
  mediaPanelRequest++;
  if (!studio?.root.classList.contains("is-open")) return;
  const modal = studio.root.querySelector(".h3ps-modal");
  if (studio.mediaEditor?.close() === false) return false;
  if (studio.mediaComposer?.close() === false) return false;
  studio.book?.close();
  studio.sequence?.onHide();
  studioFocusEpoch++;
  const returnToNode = studio.returnToNode;
  const provider = studio.settingsProvider;
  studio.returnToNode = null;
  setSettingsOpen(false, false);
  setOtherModelsPopover(false);

  if (studio.root.querySelector("[data-h3ps-toast].is-visible")) hideToast();
  modal.removeAttribute("aria-modal");
  modal.hidden = true;
  modal.inert = true;
  studio.root.classList.remove("is-open");
  studio.root.setAttribute("aria-hidden", "true");
  document.body.classList.remove("h3ps-modal-open");
  studio.floatingMedia?.suspend(false);
  if (studio.root.contains(document.activeElement)) document.activeElement.blur();
  if (!focusAvailableControl(studioReturnFocus)) focusAvailableControl(app.canvas?.canvas);
  studioReturnFocus = null;
  returnToNode?.(provider === "direct" ? "gguf" : provider);
}

function syncLauncherVisibility(hidden = app.extensionManager?.setting?.get(HIDE_LAUNCHER_SETTING) === true) {
  const launcher = document.querySelector("[data-h3ps-launcher]");
  if (launcher) launcher.hidden = hidden;
  const toggle = studio?.root.querySelector("[data-hide-launcher]");
  if (toggle) toggle.checked = hidden;
}

function onLauncherVisibilityChange(hidden, previous) {
  syncLauncherVisibility(hidden === true);
  // ComfyUI also calls onChange during registration; only explain a user change.
  if (!HOST_CAPABILITIES.windowed || hidden !== true || previous !== false) return;
  const message = "Open Writer from the Comfy menu → Extensions → H3 Prompt Writer → Open H3 Prompt Writer.";
  if (studio?.root.classList.contains("is-open")) {
    showToast("H3 button hidden", message, null, null, { dismissOnWorkspaceClick: true });
  } else {
    const notice = { severity: "info", summary: "H3 button hidden", detail: message, life: 0, closable: true };
    app.extensionManager.toast.add(notice);
    document.addEventListener("pointerdown", () => app.extensionManager.toast.remove(notice), { once: true });
  }
}

function installLauncher() {
  if (!HOST_CAPABILITIES.windowed) return;
  const existingLauncher = document.querySelector("[data-h3ps-launcher]");
  if (existingLauncher?.dataset.h3psLauncherVersion === LAUNCHER_SCHEMA_VERSION) {
    syncLauncherVisibility();
    return;
  }
  existingLauncher?.remove();
  document.querySelector("[data-h3ps-launcher-group]")?.remove();
  const launcher = document.createElement("button");
  launcher.type = "button";
  launcher.className = "h3ps-floating-launcher";
  launcher.dataset.h3psLauncher = "true";
  launcher.dataset.h3psLauncherVersion = LAUNCHER_SCHEMA_VERSION;
  launcher.setAttribute("aria-label", "Open H3 Prompt Writer");
  launcher.title = "Open H3 Prompt Writer · drag to move";
  const launcherIcon = new URL("./assets/h3-prompt-writer-launcher.svg", import.meta.url).href;
  launcher.innerHTML = `<img src="${launcherIcon}" alt="H3 Prompt Writer">`;
  document.body.appendChild(launcher);

  const positionKey = "h3ps-launcher-position";
  const edgeGap = 10;
  const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(value, maximum));
  const savePosition = (position) => localStorage.setItem(positionKey, JSON.stringify(position));
  const applyPosition = (position) => {
    const maxX = Math.max(edgeGap, window.innerWidth - launcher.offsetWidth - edgeGap);
    const maxY = Math.max(edgeGap, window.innerHeight - launcher.offsetHeight - edgeGap);
    const horizontalOffset = clamp(Number(position.horizontalOffset) || edgeGap, edgeGap, maxX);
    const verticalOffset = clamp(Number(position.verticalOffset) || edgeGap, edgeGap, maxY);
    launcher.style.left = position.horizontalAnchor === "left" ? `${horizontalOffset}px` : "auto";
    launcher.style.right = position.horizontalAnchor === "right" ? `${horizontalOffset}px` : "auto";
    launcher.style.top = position.verticalAnchor === "top" ? `${verticalOffset}px` : "auto";
    launcher.style.bottom = position.verticalAnchor === "bottom" ? `${verticalOffset}px` : "auto";
  };
  const positionFromRect = (rect) => {
    const horizontalAnchor = rect.left + rect.width / 2 <= window.innerWidth / 2 ? "left" : "right";
    const verticalAnchor = rect.top + rect.height / 2 <= window.innerHeight / 2 ? "top" : "bottom";
    return {
      version: 3,
      horizontalAnchor,
      verticalAnchor,
      horizontalOffset: Math.round(horizontalAnchor === "left" ? rect.left : window.innerWidth - rect.right),
      verticalOffset: Math.round(verticalAnchor === "top" ? rect.top : window.innerHeight - rect.bottom),
    };
  };

  let saved = JSON.parse(localStorage.getItem(positionKey) || "null");
  if (saved?.version === 3) {
    applyPosition(saved);
  } else if (saved) {
    // Reset absolute and early edge-relative positions to the intended first-run corner.
    saved = {
      version: 3,
      horizontalAnchor: "right",
      verticalAnchor: "bottom",
      horizontalOffset: 24,
      verticalOffset: 104,
    };
    applyPosition(saved);
    savePosition(saved);
  }
  let drag = null;
  launcher.addEventListener("pointerdown", (event) => {
    const rect = launcher.getBoundingClientRect();
    drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top, moved: false };
    launcher.setPointerCapture(event.pointerId);
  });
  launcher.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const x = Math.max(10, Math.min(event.clientX - drag.dx, window.innerWidth - launcher.offsetWidth - 10));
    const y = Math.max(10, Math.min(event.clientY - drag.dy, window.innerHeight - launcher.offsetHeight - 10));
    drag.moved ||= Math.abs(event.movementX) + Math.abs(event.movementY) > 1;
    launcher.style.left = `${x}px`;
    launcher.style.top = `${y}px`;
    launcher.style.right = "auto";
    launcher.style.bottom = "auto";
  });
  launcher.addEventListener("pointerup", (event) => {
    if (!drag) return;
    launcher.releasePointerCapture(event.pointerId);
    const rect = launcher.getBoundingClientRect();
    if (drag.moved) {
      saved = positionFromRect(rect);
      applyPosition(saved);
      savePosition(saved);
    }
    else openStudio();
    drag = null;
  });
  window.addEventListener("resize", () => {
    if (!saved || drag) return;
    applyPosition(saved);
  });
  syncLauncherVisibility();
}

document.addEventListener("keydown", (event) => {
  if (!studio?.root.classList.contains("is-open")) return;
  const openComposer = studio.root.querySelector(".h3ps-composer.is-open");
  const openEditor = studio.root.querySelector(".h3ps-media-editor.is-open");
  const toast = studio.root.querySelector("[data-h3ps-toast].is-visible");
  if (event.key === "Escape" && toast?.contains(event.target)) {
    event.preventDefault();
    hideToast();
    return;
  }
  if (event.key === "Tab") {
    const openPopover = studio.root.querySelector("[data-other-models-popover]:not([hidden])");
    const focusScope = openEditor?.querySelector(".h3ps-ed-dialog") || openComposer?.querySelector(".h3ps-cmp-dialog") || openPopover || studio.root.querySelector(".h3ps-modal");
    const focusable = Array.from(focusScope.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'))
      .filter((element) => element.getClientRects().length && !element.closest("[hidden]"));
    if (toast && !openPopover) {
      const controls = Array.from(toast.querySelectorAll("button, summary")).filter(el => !el.closest("[hidden]"));
      // The fixed notice is a sibling of the modal, not a row in its layout.
      if (!event.shiftKey && document.activeElement === focusable.at(-1)) {
        event.preventDefault();
        controls[0].focus();
        return;
      }
      if (event.shiftKey && document.activeElement === controls[0] && focusable.length) {
        event.preventDefault();
        focusable.at(-1).focus();
        return;
      }
      focusable.push(...controls);
    }
    if (focusable.length) {
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }
  if (openComposer || openEditor) return;
  if (event.key === "Escape") {
    event.preventDefault();
    if (!studio.root.querySelector("[data-clear-menu]").hidden) {
      setClearMenuOpen(false);
      focusAvailableControl(studio.actionsOpener);
      return;
    }
    const guideMenu = studio.root.querySelector("[data-guide-menu]");
    const interfaceSizeMenu = studio.root.querySelector("[data-interface-size-menu]");
    const choiceMenu = Array.from(studio.root.querySelectorAll("[data-choice-menu]")).find((menu) => !menu.hidden);
    const runtimeMenu = Array.from(studio.root.querySelectorAll("[data-runtime-menu]")).find((menu) => !menu.hidden);
    if (!interfaceSizeMenu.hidden) {
      setInterfaceSizeMenuOpen(false, true);
    } else if (!guideMenu.hidden) {
      guideMenu.hidden = true;
      const toggle = studio.root.querySelector("[data-guide-toggle]");
      toggle.setAttribute("aria-expanded", "false");
      toggle.focus();
    } else if (choiceMenu) {
      choiceMenu.hidden = true;
      const toggle = studio.root.querySelector(`[data-choice-toggle="${choiceMenu.dataset.choiceMenu}"]`);
      toggle?.setAttribute("aria-expanded", "false");
      toggle?.focus();
    } else if (runtimeMenu) setRuntimeMenuOpen(runtimeMenu.dataset.runtimeMenu, false, true);
    else if (!studio.root.querySelector("[data-other-models-popover]").hidden) setOtherModelsPopover(false);
    else if (toast) hideToast();
    else if (studio.root.classList.contains("is-settings-open")) setSettingsOpen(false);
    else if (studio.book?.escape()) return;
    else if (studio.fullscreen) setFullscreen(false);
    else closeStudio();
  }
  if (studio.root.classList.contains("is-settings-open") && (event.ctrlKey || event.metaKey)) {
    if (event.key === "Enter") event.preventDefault();
    if (studio.settingsPane === "prompts" && event.key.toLowerCase() === "s") {
      event.preventDefault();
      event.stopPropagation();
      studio.root.querySelector(`[data-system-prompt-save="${studio.settingsPromptProfile}"]`)?.click();
    }
    return;
  }
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    if (event.target.closest("[data-lyrics-refine-panel]")) submitLyricsRefinement();
    else if (event.target.closest("[data-refine-panel]")) submitRefinement();
    else startGenerationPreview();
  }
});

const writerViews = new Map();
const sendToCanvas = createCanvasCopy({
  app, views:writerViews, studio:() => studio, draft:currentDraftFields, toast:showToast, close:closeStudio,
  revision:() => workflowRevision,
});
// A node can discover models and run without creating a Writer session,
// opening a book, or saving any of the user's workspace preferences.
const nodeModels = createNodeModels({writer:() => studio, projectorChoices, refresh:refreshWriterNodes});
const writerHost = {
  beginImport:mediaBarrier(app, () => workflowRevision),
  icon, assetGrid:(...args) => assetGrid(...args,false), models:nodeModels,
  register(node,view) { writerViews.set(node,view); },
  openProviderSettings(family, back) {
    openStudio();
    studio.returnToNode = back;
    setSettingsOpen(true, true, settingsProviderFor({family}));
  },
  capture(node) {
    // ComfyUI's mouseup snapshot precedes a DOM button's click; textareas
    // use native undo and can be missed altogether until the next canvas edit.
    if (!node.graph || (node.graph !== app.graph && node.graph !== app.rootGraph)) return;
    const tracker = app.extensionManager?.workflow?.activeWorkflow?.changeTracker;
    if (tracker?.captureCanvasState) tracker.captureCanvasState();
    else tracker?.checkState?.();
  },
  remove(node) { writerViews.delete(node); },
  async prepare(config,isCurrent) {
    const ollamaHost = nodeModels.endpoint(config.key) || vramHandoffOllamaHost();
    if (!vramHandoffIsEnabled() || config.family === "api" ||
        (config.family === "ollama" && !isLocalOllamaHost(ollamaHost))) return;
    const token = vramHandoffCoordinator.beginWriterAttempt();
    await releaseComfyVramWhenIdle({
      getStatus, freeComfyVram, ollamaHost,
      isCurrent:() => isCurrent() && writerAttemptIsCurrent(token),
      onStatus:status => { if (studio) updatePromptResidency(status); },
    });
    if (!writerAttemptIsCurrent(token)) throw Error("Run started. Generate again when the queue is free.");
  },
  track:request => vramHandoffCoordinator.trackWriterRequest(request),
};
function refreshWriterNodes() {
  for (const view of writerViews.values()) view.refresh();
}

app.registerExtension({
  name: EXTENSION_NAME,
  settings: [{
    id: HIDE_LAUNCHER_SETTING,
    name: "Hide H3 button",
    type: "boolean",
    defaultValue: false,
    onChange: onLauncherVisibilityChange,
  }],
  beforeRegisterNodeDef(nodeType,nodeData) {
    if (nodeData.name === "H3WriterMediaTray") installWriterNode(nodeType,writerHost);
  },
  beforeConfigureGraph() { workflowRevision++; },
  commands: [{ id: "h3-prompt-studio.open", label: "Open H3 Prompt Writer", function: openStudio },
    { id: "h3-prompt-studio.media", label: "Prompt Writer media over workflow", function: openFloatingMedia }],
  menuCommands: [{ path: ["Extensions", "H3 Prompt Writer"], commands: ["h3-prompt-studio.open", "h3-prompt-studio.media"] }],
  async setup() {
    injectStyles();
    installVramHandoff(app, {
      isEnabled: vramHandoffIsEnabled,
      onQueueRequested: () => vramHandoffCoordinator.invalidateWriterAttempts(),
      beforeQueue: unloadWriterModelsBeforeQueue,
      onError: showVramHandoffQueueError,
      onQueueHandoffEnd: () => vramHandoffCoordinator.finishQueueHandoff(),
    });
    installLauncher();
  },
});
