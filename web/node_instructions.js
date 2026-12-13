// Instructions affect only the prompt author. Gallery IDs, Picture tags and
// downstream sockets never change when a different guide is selected.
const options = {
  standard: {
    label:"Standard",
    hint:"Text-to-video without media. Image-to-video with one photo (first frame). With two photos, Picture 1 is the first frame and Picture 2 the last. Connections stay unchanged.",
  },
  reference: {
    label:"Reference",
    hint:"Use reference instructions, not fixed frames. Describe each file’s role in the brief. Audio needs a picture or video. Connections stay unchanged.",
  },
};
const standard = [
  ["T2VA","Text to video","Write from the brief, or add one or two photos."],
  ["I2VA","Image to video","Picture 1 is the first frame."],
  ["FL2VA","First → last","Picture 1 starts the shot. Picture 2 ends it."],
];

export function nodeInstructions({instructions,items}) {
  const profile = instructions ?? (items.length ? "reference" : "standard");
  const audioOnly = items.length > 0 && items.every(a => a.type === "audio");
  let mode, title, hint, warning = "";
  if (profile === "standard") {
    if (items.length > 2 || items.some(a => a.type !== "image")) {
      title = "Images only";
      hint = "Use one or two photos for Standard.";
      const limit = items.length > 2 ? "Standard accepts up to two images." : "Standard can’t use video or audio.";
      warning = limit + (audioOnly
        ? " For audio, choose Reference and add a picture or video."
        : items.length === 1 ? " Choose Reference to use this clip." : " Choose Reference to use all "+items.length+" files.");
    } else [mode,title,hint] = standard[items.length];
  } else {
    mode = "Reference"; title = "Images, video & audio";
    hint = "Use the brief to assign each reference a role.";
    if (audioOnly) {
      warning = "Add a picture or video to generate with reference audio.";
    }
  }
  if (!warning && items.some(a => a.status === "needs_edit")) {
    warning = "Trim the marked clip to 2–15 seconds and apply before generating.";
  }
  return {profile,mode,title,hint,warning,automatic:instructions == null};
}

function label(el,text) {
  if (el.textContent !== text) el.textContent = text;
}

export function bindInstructions(heading, choose) {
  const group = document.createElement("span");
  group.className = "h3wn-instructions";
  group.setAttribute("role","group");
  group.setAttribute("aria-label","Instructions");
  group.innerHTML = '<span>Instructions</span><span class="h3wn-options"></span>';
  const buttons = Object.entries(options).map(([profile,option]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.instructions = profile;
    button.textContent = option.label;
    button.onclick = () => choose(profile);
    group.lastElementChild.append(button);
    return button;
  });
  const caption = heading.querySelector("[data-mode-label]");
  const warning = document.createElement("div");
  warning.className = "h3wn-instruction-warning";
  warning.setAttribute("role","status");
  warning.hidden = true;
  heading.append(group);
  heading.after(warning);
  return {
    draw(state,busy) {
      const plan = nodeInstructions(state);
      const legacy = plan.automatic ? "This older node follows its media. Choose either option to keep it. " : "";
      for (const button of buttons) {
        const profile = button.dataset.instructions;
        button.setAttribute("aria-pressed",String(plan.profile === profile));
        button.disabled = !!busy;
        button.title = legacy + options[profile].hint;
        const source = state.system_prompts?.[profile] != null ? " Uses this workflow’s saved system prompt." :
          state.system_source === "writer" ? " Follows the saved system prompt in Writer → Settings." :
          " This older workflow uses built-in instructions.";
        button.title += source;
      }
      if (caption) {
        label(caption,plan.automatic ? "Follows media" : plan.mode && plan.mode !== "Reference" ? plan.title : "");
        caption.title = legacy || plan.hint;
        caption.hidden = !caption.textContent;
      }
      label(warning,plan.warning);
      warning.hidden = !plan.warning;
      return plan;
    },
    remove(){ group.remove(); warning.remove(); },
  };
}
