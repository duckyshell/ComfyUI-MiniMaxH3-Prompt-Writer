import { writerNodeRequest } from "./api/h3studio.js";
import { CLASS_ID, readState, references, generationConfig, presetPixels } from "./writer_node_state.js";

// One-way transfer. Never attach a node to a live tab or a private system prompt.
export function createCanvasCopy(host) {
  const {app,views} = host;
  return async function sendToCanvas() {
    const studio = host.studio(), graph = app.canvas?.graph;
    if (!graph || studio.requestBusy) return;
    if (app.canvas.read_only || app.canvas.allow_interaction === false) return host.toast("Workflow is not editable");
    const token = host.revision(), mode = studio.mode, session = studio.sessionId;
    if (studio.sequence.active || !["T2VA","Reference"].includes(mode)) return;
    const button = studio.root.querySelector("[data-create-node]");
    button.disabled = true;
    try {
      const {items} = mode === "Reference"
        ? await writerNodeRequest("export",{session_id:studio.sessionId}) : {items:[]};
      if (token !== host.revision() || mode !== studio.mode || session !== studio.sessionId || graph !== app.canvas.graph || !studio.root.classList.contains("is-open")) return;
      const node = window.LiteGraph.createNode(CLASS_ID), draft = host.draft();
      const [x,y] = app.clientPosToCanvasPos([innerWidth/2,innerHeight/2]);
      node.pos = [x-node.size[0]/2,y-node.size[1]/2];
      const pixels = presetPixels(1344,768,studio.aspectRatio);
      const state = {...readState(node),items:references(items),generation:generationConfig(studio),
        seconds:studio.durationSeconds,instructions:mode === "Reference" ? "reference" : "standard"};
      views.get(node).change({...pixels,brief:draft.brief,prompt_text:draft.prompt},state);
      graph.beforeChange?.(); graph.add(node); graph.afterChange?.();
      host.close(); app.canvas.selectNode?.(node);
      views.get(node).notify("Created an independent copy.",4800,true);
    } catch (error) { host.toast("Cannot create node",error.message); }
    finally { button.disabled = false; }
  };
}
