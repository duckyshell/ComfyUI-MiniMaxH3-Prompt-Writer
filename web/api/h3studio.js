import { api } from "/scripts/api.js";
import { readApiResponse } from "./response.js";

const PREFIX = "/h3studio";
let mutate = (_session, run) => run();
export const observeWriterMedia = callback => { mutate = callback; };
export async function workspaceRequest(body) {
  const response = await api.fetchApi(PREFIX + "/workspace", {
    method:"POST", headers:{ "Content-Type":"application/json" }, body:JSON.stringify(body),
    ...(body.action === "write" && JSON.stringify(body).length < 16000 ? {keepalive:true} : {}),
  });
  return body.action === "preview" && response.ok ? response.blob() : readApiResponse(response);
}

async function request(path, options) {
  const response = await api.fetchApi(`${PREFIX}${path}`, options);
  return readApiResponse(response);
}

function post(path, body = {}, options = {}) {
  return request(path, {
    ...options,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const ollamaQuery = (name, host) => host ? `?${name}=${encodeURIComponent(host)}` : "";

export const getStatus = (ollamaHost = null) => request(`/status${ollamaQuery("ollama_host", ollamaHost)}`);
export const selectProjector = (modelId, projector) => post("/models/projector", { model_id: modelId, projector });
export const getModels = () => request("/models");
export const diagnoseGGUFRuntime = (refresh = false) => post("/runtime/gguf/diagnostics", { refresh });
export const probeExternalServer = (payload) => post("/external-server/probe", payload);
export const getOllamaStatus = (host = null) => request(`/ollama/status${ollamaQuery("host", host)}`);
export const getApiProviderPresets = () => request("/api-provider/presets");
export const probeApiProvider = (payload) => post("/api-provider/probe", payload);
export const getApiProviderModels = (connectionId) => post("/api-provider/models", { connection_id: connectionId });
export const disconnectApiProvider = (connectionId) => post("/api-provider/disconnect", { connection_id: connectionId });
export const getGuides = () => request("/guides");
export const getGuide = (mode) => request(`/guides/${encodeURIComponent(mode)}`);
export const getSystemPrompt = (mode) => request(`/system-prompt/${encodeURIComponent(mode)}`);
export const assemble = (payload) => post("/assemble", payload);
// Inference can outlast ComfyUI's default response-header timeout.
export const generate = (payload) => post("/generate", payload, { timeoutMs: null });
export const cancel = session => post(session ? `/cancel?session_id=${encodeURIComponent(session)}` : "/cancel");
export const unloadModel = (target = {}) => post("/unload", target);
export const refine = (payload) => post("/refine", payload, { timeoutMs: null });

export async function freeComfyVram() {
  const response = await api.fetchApi("/free", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ unload_models: true, free_memory: false }),
  });
  if (!response.ok) {
    throw new Error(`ComfyUI memory release failed (${response.status})`);
  }
}

export function uploadMedia(sessionId, mode, files, replaceAssetId = null) {
  const body = new FormData();
  body.append("session_id", sessionId);
  body.append("mode", mode);
  for (const file of files) body.append("file", file);
  const replace = replaceAssetId ? `&replace_asset_id=${encodeURIComponent(replaceAssetId)}` : "";
  return mutate(sessionId, () => request(`/media/upload?session_id=${encodeURIComponent(sessionId)}${replace}`, { method: "POST", body }));
}

export const listMedia = (sessionId) => request(`/media?session_id=${encodeURIComponent(sessionId)}`);
export function editMedia(sessionId, assetId, options) {
  const run = () => mediaEditRequest(sessionId, assetId, options);
  return options.action === "save" ? mutate(sessionId,run) : run();
}
async function mediaEditRequest(sessionId, assetId, options) {
  const response = await api.fetchApi(`${PREFIX}/media/${encodeURIComponent(assetId)}/edit`, {
    method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({session_id:sessionId,...options}),
  });
  if (["download", "audio"].includes(options.action) && response.ok) return response.blob();
  return readApiResponse(response);
}
export const removeMedia = (sessionId, assetId) => mutate(sessionId, () => request(
  `/media/${encodeURIComponent(assetId)}?session_id=${encodeURIComponent(sessionId)}`,
  { method: "DELETE" },
));
export const clearMedia = (sessionId, mode) => mutate(sessionId, () => request(
  `/media?session_id=${encodeURIComponent(sessionId)}&mode=${encodeURIComponent(mode)}`,
  { method: "DELETE" },
));
export const resampleMedia = (sessionId, assetId, options = {}) => mutate(sessionId, () => post(
  `/media/${encodeURIComponent(assetId)}/resample`,
  { session_id: sessionId, ...options },
));
export const reorderMedia = (sessionId, mode, assetIds) => mutate(sessionId, () => post(
  "/media/reorder",
  { session_id: sessionId, mode, asset_ids: assetIds },
));
export const getMediaManifest = (sessionId, mode) => request(
  `/media/manifest?session_id=${encodeURIComponent(sessionId)}&mode=${encodeURIComponent(mode)}`,
);

// Re-opening Writer or an editor immediately after Close must wait for the
// previous session's discard. Cancellation must never queue behind generation.
let mediaQueue = Promise.resolve();
// Session cleanup also owns the server’s media lock. Rendering the cards and
// saving a graph need not wait for it; starting a generation must.
export const mediaSettled = () => mediaQueue;
export function writerMediaJob(run) {
  const request = mediaQueue.then(run);
  mediaQueue = request.catch(() => {});
  return request;
}
export function writerNodeRequest(action, payload) {
  const run = () => post("/writer-node/" + action, payload, {timeoutMs:null});
  return ["generate", "cancel", "instructions"].includes(action) ? run() : writerMediaJob(run);
}
