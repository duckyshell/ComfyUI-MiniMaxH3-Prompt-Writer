// Deliberately the same waveform in the Media panel and the saved-work
// browser. It represents the file type, not amplitude data from a recording.
export function audioWave() {
  return '<span class="h3ps-wave" aria-hidden="true">' + "<i></i>".repeat(9) + "</span>";
}

export function previewAsset(assets) {
  // A missing visual preview should not mislabel mixed media as audio.
  const visual = assets.filter(a=>a.type === "image" || a.type === "video");
  return visual.find(a=>a.version_key) || visual[0] || assets.find(a=>a.type === "audio");
}

// Reserve the complete add button first. Use a list only when a tab
// would not fit, accounting for the width of the list itself when shown.
export function tabLayout(total, space, ideal, listSpace, gap = 3) {
  const capacity = Math.max(1,Math.floor((space + gap)/(ideal + gap)));
  const overflow = total > capacity;
  const available = Math.max(1,Math.floor(space - (overflow ? listSpace : 0)));
  return { overflow, available, slot:Math.min(ideal,available) };
}

// Presentation-only helpers. Neither the order nor the number of open documents
// changes when the toolbar resizes. Keep a contiguous, whole set near the owner.
export function tabWindow(widths, active, available, previous = 0) {
  if (!widths.length) return [0,0];
  const size = i => widths[i] + 3;
  let left = active, right = active + 1, remaining = available - widths[active];
  function extend(start) {
    const index = start ? left - 1 : right;
    if (index < 0 || index >= widths.length || size(index) > remaining) return false;
    remaining -= size(index);
    if (start) left--;
    else right++;
    return true;
  }
  while (left > previous && extend(true)) { /* keep visible neighbors stable */ }
  while (extend(false) || extend(true)) { /* fill any remaining space */ }
  return [left,right];
}

// Jump by a whole visible group, without intermediates changing the active
// session. Shift-click is the mouse equivalent of Home/End on a focused tab.
export function tabPage(first, end, total, direction, edge = false) {
  if (end <= first || first < 0 || end > total) return null;
  if (direction < 0 && first > 0) return edge ? 0 : Math.max(0, first - (end - first));
  if (direction > 0 && end < total) return edge ? total - 1 : end;
  return null;
}

export const frameLabel = entry => entry.space === "image" || entry.mode === "H3Image"
  ? (entry.imageTask === "edit" ? "Image Edit" : "Text to Image") : entry.mode;

export function workContents(entry) {
  const count = entry.media.length;
  return [entry.brief?.trim() && "Brief", entry.prompt?.trim() && "Prompt",
    count && (count === 1 ? "1 file" : count + " files"),
    entry.space === "video" && entry.duration && entry.duration+"s",entry.space === "video" && entry.ratio]
    .filter(Boolean).join(" · ") || frameLabel(entry);
}

export const glyph = (name,size = 16) => {
  const paths = {
    page:'<path d="M5 4a1 1 0 0 1 1-1h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1ZM14 3v6h5M9 13h6m-6 4h4"/>',
    list:'<path d="M9 6h12M9 12h12M9 18h12M3 6h.7M3 12h.7M3 18h.7"/>',
    edit:'<path d="m4 15 11-11a3 3 0 1 1 4 4L8 19l-5 1ZM13 6l4 4M13 21h8"/>',
    trash:'<path d="M3 6h18M10 10v7m4-7v7M8 6V3h8v3M5 6l1 14h12l1-14"/>',
    erase:'<path d="m3 14 11-11 7 7-10 11H9L3 15ZM8 9l8 7M11 21h10"/>',
    text:'<path d="M4 5h16M4 10h11M4 15h7M4 20h8M16 15l5 5m0-5-5 5"/>',
    undo:'<path d="M4 4v7h7M4 11l4-4a8 8 0 1 1 0 12"/>',
    clock:'<path d="M3 11a9 9 0 1 1 2.2 7M3 5v6h6M12 7v5l3 2"/>',
    bookmark:'<path d="M7 3h10a1 1 0 0 1 1 1v17l-6-4-6 4V4a1 1 0 0 1 1-1z"/>',
    save:'<path d="M17 11v9l-6-4-6 4V5a2 2 0 0 1 2-2h6m6-1v6m-3-3h6"/>',
    search:'<circle cx="10" cy="10" r="6.8"/><path d="m15 15 6 6"/>',
    more:'<path d="M4 12h.2M12 12h.2M20 12h.2" stroke-width="3"/>',
    back:'<path d="M20 12H4M11 5l-7 7 7 7"/>',
    open:'<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18m-9 3v5m-2.5-2.5h5"/>',
    disk:'<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 4 16 4 16 0v-13M4 12c0 4 16 4 16 0"/>',
  };
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
};
