// Saves that the server hasn't confirmed, so the user can still find out about one
// after leaving the page it was made on (components/SaveNotices.tsx). Kept in
// localStorage because a weak signal turns a link into a full page load, and iOS
// closes apps in the background: both drop the code that waits for the reply.
//
// Only tells the user. Nothing here is ever sent again.

const KEY = "cardio-unconfirmed-saves";

export interface UnconfirmedSave {
  id: string;
  /** What was being saved, e.g. "Dark Magician: 1 → 2". Never the text of a note:
   *  this is also shown in Store mode. */
  label: string;
  path: string;
  /** Why it wasn't saved, or null when nobody knows whether it was. */
  error: string | null;
  /** The reply can still arrive. */
  running: boolean;
}

type Stored = Omit<UnconfirmedSave, "id" | "running">;

let saves: Map<string, Stored> | null = null;
const running = new Set<Stored>();
// Shown by the page they were made on, next to the card.
const onPage = new Set<string>();

const EMPTY: UnconfirmedSave[] = [];
let visible = EMPTY;
const listeners = new Set<() => void>();

function load() {
  if (saves) return saves;
  try {
    saves = new Map(JSON.parse(localStorage.getItem(KEY) ?? "[]"));
  } catch {
    saves = new Map();
  }
  update();
  return saves;
}

function update() {
  visible = [...saves!]
    .filter(([id]) => !onPage.has(id))
    .map(([id, save]) => ({ id, ...save, running: running.has(save) }));
}

function changed() {
  try {
    if (saves!.size === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify([...saves!]));
  } catch {
    // Storage is full or blocked: the notice still works until the next full load.
  }
  update();
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** What the page on the screen doesn't show by itself. */
export function unconfirmedSaves(): UnconfirmedSave[] {
  load();
  return visible;
}

export const noUnconfirmedSaves = () => EMPTY;

export function forgetSave(id: string) {
  if (load().delete(id)) changed();
}

export function forgetAllSaves() {
  if (load().size === 0) return;
  saves!.clear();
  changed();
}

/** The saves made on one page while it is on the screen. */
export class PageSaves {
  private readonly ids = new Set<string>();
  private left = false;
  constructor(private readonly path: string) {}

  start(key: string, label: string) {
    const id = `${this.path}#${key}`;
    const save: Stored = { label, path: this.path, error: null };
    load().set(id, save);
    running.add(save);
    if (!this.left) {
      this.ids.add(id);
      onPage.add(id);
    }
    changed();
    // A newer save of the same thing has replaced this one.
    const isLatest = () => load().get(id) === save;
    return {
      saved: () => {
        running.delete(save);
        if (isLatest()) forgetSave(id);
      },
      /** Pass null when no reply came back. */
      failed: (error: string | null) => {
        running.delete(save);
        save.error = error;
        if (isLatest()) changed();
      },
    };
  }

  /** Forgets what the page has settled since, e.g. because the user cancelled. */
  keepOnly(openKeys: string[]) {
    const open = new Set(openKeys.map((key) => `${this.path}#${key}`));
    for (const id of this.ids) {
      const save = load().get(id);
      if (open.has(id) || (save && running.has(save))) continue;
      this.ids.delete(id);
      onPage.delete(id);
      forgetSave(id);
    }
  }

  enter() {
    this.left = false;
  }

  leave() {
    this.left = true;
    for (const id of this.ids) onPage.delete(id);
    this.ids.clear();
    if (load().size > 0) changed();
  }
}
