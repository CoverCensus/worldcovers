/**
 * The Town/City box keeps letters, spaces, hyphens and apostrophes only. That
 * is a naming convention for new towns, not a safeguard: the server matches a
 * town name ignoring case, spacing and punctuation within a state
 * (backend/common/submission_apply.py _find_post_office), so a period cannot
 * list the same town twice. Whether the box should accept periods is a
 * question for the editors.
 *
 * The filter applies to what is typed or pasted, never to text that was
 * already in the box: a stored name such as "St. Louis" is shown, and sent
 * back, exactly as it is stored.
 */
const TOWN_DISALLOWED = /[^a-zA-Z\s\-']/g;

export interface TownEdit {
  /** The box's new value: the old text kept as it was, the new text filtered. */
  value: string;
  /** Each character that was left out of the new text, once, in typing order. */
  dropped: string[];
}

/**
 * Work out what a change to the Town/City box becomes. `previous` is what the
 * box held, `next` what the browser now reports. Only the part that changed
 * (between the unchanged start and the unchanged end) is filtered.
 */
export function applyTownEdit(previous: string, next: string): TownEdit {
  let start = 0;
  const shortest = Math.min(previous.length, next.length);
  while (start < shortest && previous[start] === next[start]) start += 1;
  let end = 0;
  while (
    end < shortest - start &&
    previous[previous.length - 1 - end] === next[next.length - 1 - end]
  ) {
    end += 1;
  }
  const inserted = next.slice(start, next.length - end);
  const dropped: string[] = [];
  const kept = inserted.replace(TOWN_DISALLOWED, (char) => {
    if (!dropped.includes(char)) dropped.push(char);
    return "";
  });
  return { value: next.slice(0, start) + kept + next.slice(next.length - end), dropped };
}

/** Punctuation that is hard to tell apart, or to see at all, when printed bare. */
const CHARACTER_NAMES: Record<string, string> = {
  ".": "period",
  ",": "comma",
  ";": "semicolon",
  ":": "colon",
  '"': "double quote",
  "`": "backtick",
  "_": "underscore",
  "/": "slash",
  "\\": "backslash",
  "&": "ampersand",
  "(": "opening bracket",
  ")": "closing bracket",
};

/** "period (.)" for punctuation with a name, the character itself otherwise. */
function describeCharacter(char: string): string {
  const name = CHARACTER_NAMES[char];
  return name ? `${name} (${char})` : char;
}

/** The line shown under the box, or "" when nothing was left out. */
export function townDroppedMessage(dropped: readonly string[]): string {
  if (dropped.length === 0) return "";
  const list = dropped.map(describeCharacter).join(", ");
  return (
    `Left out: ${list}. Town names here use only letters, spaces, hyphens and apostrophes.`
  );
}
