"""Operation-local boundary evidence. Never persist notes or require a second pass."""
from __future__ import annotations

import re

from .sequence_output import LABEL, LITERAL, STAMP, without_literals


NOTE_REQUEST = ("After the complete final prompt, append one line starting <continuity> and ending </continuity>. "
                "Inside it write brief factual notes for the next writer about the actual final frame: subject and wardrobe, "
                "position and ongoing motion, objects, completed action, setting, lighting, style, camera, sounds and music. "
                "Short phrases only. No inventions.\n")


def conditioning(state, index):
    chunk = state["chunks"][index]
    refs = list(dict.fromkeys([r for r in state["references"] if r not in chunk["exclusions"]] + chunk["additions"]))
    items = [(r, "Reference") for r in refs]
    if index == 0 and state.get("first"):
        items.insert(0, (state["first"], "First frame"))
    if index == len(state["chunks"]) - 1 and state.get("last"):
        items.append((state["last"], "Last frame"))
    roles = {role for _, role in items}
    mode = "Reference" if refs else "FL2VA" if {"First frame", "Last frame"} <= roles else "I2VA" if "First frame" in roles else "L2VA" if "Last frame" in roles else "T2VA"
    return mode, items


def same_media(state, left, right):
    """Labels are local. Only share condensed evidence across identical ordered bindings."""
    return conditioning(state, left) == conditioning(state, right)


def localize_neighbor(prompt):
    """Keep the original facts but scope old labels to the neighboring clip."""
    def local(match):
        return f"(neighbor {match[1].lower()} {match[2]})"

    # Quoted speech can contain literal tags.
    parts = []
    pos = 0
    for literal in LITERAL.finditer(prompt):
        parts.extend((LABEL.sub(local, prompt[pos:literal.start()]), literal[0]))
        pos = literal.end()
    parts.append(LABEL.sub(local, prompt[pos:]))
    return "".join(parts)


def automatic_sequence(state, body):
    """Keep the original contract for explicit shot lists and small reply budgets."""
    budget = body.get("generation_budget")
    return (body["action"] != "refine"
            and not all(c["instruction"].strip() for c in state["chunks"])
            and (budget is None or isinstance(budget, int) and budget >= 2048))


def split_continuity(text):
    """Detach a private trailer only after the public music field, outside literals."""
    masked = without_literals(text)
    music = re.search(r"(?mi)^[ \t]*non_diegetic_music[ \t]*:", masked)
    if not music:
        return text, None
    tag = re.compile(r"(?i)<continuity>").search(masked, music.end())
    if not tag:
        return text, None
    prompt = text[:tag.start()].rstrip()
    trailer = text[tag.start():].strip()
    if trailer.endswith("```"):
        trailer = trailer[:-3].rstrip()
        if prompt.endswith("```") and not prompt.lstrip().startswith("```"):
            prompt = prompt[:-3].rstrip()
        elif prompt.lstrip().startswith("```") and not prompt.endswith("```"):
            prompt += "\n```"
    note = re.fullmatch(r"(?is)<continuity>(.+?)</continuity>", trailer)
    return prompt, note[1].strip() if note else None


def mark_sustained_runs(plan, state):
    """Some planners omit all markers. Require a run of three similar, undirected steps."""
    if any(step.get("sustained") for step in plan.values()):
        return

    def overlap(a, b):
        left, right = (set(re.findall(r"\w+", text.casefold())) for text in (a, b))
        return 2 * len(left & right) / max(1, len(left) + len(right))

    run = []
    for i, step in sorted(plan.items()):
        chunk = state["chunks"][i]
        if chunk["instruction"].strip() or re.search(r"\d", step["progression"] + step["ending"]):
            run = []
            continue
        if run:
            prev = plan[run[-1]]
            if (i != run[-1] + 1 or not same_media(state, i - 1, i)
                    or overlap(prev["ending"], step["ending"]) < 0.5
                    or overlap(prev["progression"], step["progression"]) < 0.25):
                run = []
        run.append(i)
        if len(run) >= 3:
            plan[run[-2]]["sustained"] = step["sustained"] = True


def _parts(prompt, duration=None):
    """Only plain single-shot descriptions are candidates for compression."""
    if LITERAL.search(prompt) or re.search(r"\[Shot (?!1\])", prompt):
        return "", "", ""
    if STAMP.search(prompt):
        # A final local time is often just a description of the boundary. Keep
        # that sentence verbatim. Interior events and cuts need the full text.
        if not duration or not prompt.startswith("subject_definitions:"):
            return "", "", ""
        stamps = list(STAMP.finditer(prompt))
        if len(stamps) != 1 or stamps[0][0] != f"00:{duration:02d}.000":
            return "", "", ""
    if re.search(r"[<>]", LABEL.sub("", prompt)):
        return "", "", ""
    sound = re.search(r"(?mi)^[ \t]*overall_soundscape:", prompt)
    if not sound or "non_diegetic_music:" not in prompt[sound.end():]:
        return "", "", ""
    visual = prompt[:sound.start()].strip()
    prefix = ""
    if visual.startswith("subject_definitions:"):
        fields = re.fullmatch(r"(?ms)(subject_definitions:.*?)^summary:.*?^(retention_analysis:.*?)"
                              r"^detailed_description:\s*(.*?)\[Shot 1\]\s*(.+)", visual)
        if not fields:
            return "", "", ""
        prefix = "".join(fields.group(1, 2, 3)).strip() + "\n"
        visual = fields[4]
    elif visual.startswith("integrated_multimodal_description:"):
        if LABEL.search(visual):
            return "", "", ""
        visual = re.sub(r"^integrated_multimodal_description:\s*\[Shot 1\]\s*", "", visual)
    return visual, prefix, prompt[sound.start():]


def repeated_neighbor(current, other, current_duration=None, other_duration=None):
    """Compare visual prose only. Common section labels and identical sound aren't evidence."""
    a, b = _parts(current, current_duration)[0], _parts(other, other_duration)[0]
    if not a or not b:
        return False
    if a == b:
        return True
    def phrases(text):
        words = re.findall(r"\w+", text.casefold())
        return set(zip(words, words[1:], words[2:], words[3:], words[4:]))
    x, y = phrases(a), phrases(b)
    return min(len(x), len(y)) >= 15 and 2 * len(x & y) >= 0.8 * (len(x) + len(y))


def boundary(prompt, note, duration=None):
    """Keep actual sound and music. Fall back intact on a missing or unusable note."""
    if not isinstance(note, str) or not 40 <= len(note.strip()) <= 600:
        return None
    if STAMP.search(note) or "overall_soundscape:" in note or re.search(r"[<>]", LABEL.sub("", note)):
        return None
    if not set(LABEL.findall(note)).issubset(LABEL.findall(prompt)):
        return None
    narrative, prefix, sound = _parts(prompt, duration)
    if len(note) >= len(narrative):
        return None
    stamp = STAMP.search(narrative)
    if stamp:
        sentence = re.split(r"(?<=[.!?])\s+", narrative[:stamp.start()])[-1]
        ending = sentence + narrative[stamp.start():]
        if len(ending) + len(note) >= len(narrative):
            return None
        sound = ending + "\n" + sound
    return prefix + note.strip() + "\n" + sound


def recent_states(notes, index, previous):
    """History stops at manual edits, skipped intervals, repairs and missing notes."""
    if not notes or index - 1 not in notes:
        return previous
    states = [notes[index - 1]]
    for i in (index - 2, index - 3):
        if i not in notes:
            break
        earlier = notes[i].split("\noverall_soundscape:", 1)[0]
        if len(earlier) + sum(map(len, states)) > len(previous):
            break
        states.append(earlier)
    return ("Accepted history, oldest first. Later facts supersede earlier ones. "
            "Keep object locations and completed actions until explicitly changed.\n"
            + "\n".join(reversed(states)))
