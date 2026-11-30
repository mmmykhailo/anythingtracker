/**
 * Links between child tracker entries and their mirrored copies in parent trackers.
 *
 * When an entry is added to a child tracker, a copy ("mirror") is created in the
 * parent tracker. Mirrors created by current code store the id of the entry they
 * copy in `sourceEntryId`. Mirrors created by older app versions (or by older
 * devices via sync) have no link, so it is restored heuristically: the app
 * creates the mirror right after the child entry, with the same date, value and
 * comment.
 */

/** Max delay between a child entry and its mirror creation (observed: ~10-60ms) */
export const MIRROR_MAX_DELAY_MS = 2000;

export type ReconcileTracker = {
  id: string;
  parentId?: string;
  deletedAt?: Date;
};

export type ReconcileEntry = {
  id: string;
  trackerId: string;
  date: string;
  value: number;
  comment?: string;
  createdAt: Date;
  deletedAt?: Date;
  sourceEntryId?: string;
};

export type ReconcileOptions = {
  /**
   * Soft delete active mirrors whose source entry is deleted
   * (fixes data left by the bug where deleting a child entry kept the parent copy)
   */
  cascadeDeletes: boolean;
  /** Only process these parent trackers (default: all) */
  parentIds?: ReadonlySet<string>;
};

export type ReconcileResult<E extends ReconcileEntry> = {
  /** Changed entries (copies), to be written back */
  changed: E[];
  /** Ids of entries that were soft deleted by the cascade */
  deletedIds: string[];
};

const time = (date: Date) => new Date(date).getTime();

/**
 * Restore missing mirror links and (optionally) cascade deletions to mirrors.
 * Pure function: inputs are not mutated, changed entries are returned as copies.
 */
export function reconcileParentEntries<E extends ReconcileEntry>(
  trackers: ReconcileTracker[],
  entries: E[],
  options: ReconcileOptions
): ReconcileResult<E> {
  const trackersById = new Map(trackers.map((t) => [t.id, t]));
  const working = new Map<string, E>(entries.map((e) => [e.id, e]));
  const changedIds = new Set<string>();
  const deletedIds: string[] = [];

  const update = (entry: E, patch: Partial<E>): E => {
    const next = { ...entry, ...patch };
    working.set(entry.id, next);
    changedIds.add(entry.id);
    return next;
  };

  const entriesOf = (trackerId: string) =>
    [...working.values()]
      .filter((e) => e.trackerId === trackerId)
      .sort((a, b) => time(a.createdAt) - time(b.createdAt));

  const depth = (tracker: ReconcileTracker): number => {
    let d = 0;
    const seen = new Set<string>();
    let current: ReconcileTracker | undefined = tracker;
    while (current?.parentId && !seen.has(current.id)) {
      seen.add(current.id);
      current = trackersById.get(current.parentId);
      d++;
    }
    return d;
  };

  const childrenByParent = new Map<string, ReconcileTracker[]>();
  for (const tracker of trackers) {
    if (!tracker.parentId || tracker.parentId === tracker.id) continue;
    const parent = trackersById.get(tracker.parentId);
    if (!parent || parent.deletedAt) continue;
    if (options.parentIds && !options.parentIds.has(parent.id)) continue;
    const children = childrenByParent.get(parent.id) ?? [];
    children.push(tracker);
    childrenByParent.set(parent.id, children);
  }

  // Deepest parents first: their mirrors get deleted before their own
  // parents are processed, so deletions propagate up the whole chain
  const parents = [...childrenByParent.keys()]
    .map((id) => trackersById.get(id)!)
    .sort((a, b) => depth(b) - depth(a));

  for (const parent of parents) {
    const children = childrenByParent.get(parent.id)!;
    const childIds = new Set(children.map((c) => c.id));
    const parentEntries = entriesOf(parent.id);
    const linkedSources = new Set(
      parentEntries.flatMap((e) => (e.sourceEntryId ? [e.sourceEntryId] : []))
    );

    // 1. Restore missing links. Mirrors are created in the same order as their
    // source entries, so each source takes the earliest free matching candidate.
    const unlinkedChildEntries = children
      .flatMap((c) => entriesOf(c.id))
      .filter((e) => !linkedSources.has(e.id))
      .sort((a, b) => time(a.createdAt) - time(b.createdAt));
    const freeMirrors = parentEntries.filter((e) => !e.sourceEntryId);

    for (const source of unlinkedChildEntries) {
      const sourceTime = time(source.createdAt);
      const index = freeMirrors.findIndex((candidate) => {
        const delay = time(candidate.createdAt) - sourceTime;
        return (
          delay >= 0 &&
          delay <= MIRROR_MAX_DELAY_MS &&
          candidate.date === source.date &&
          candidate.value === source.value &&
          (candidate.comment ?? "") === (source.comment ?? "")
        );
      });
      if (index === -1) continue;
      const [mirror] = freeMirrors.splice(index, 1);
      update(mirror, { sourceEntryId: source.id } as Partial<E>);
    }

    // 2. Cascade deletions of source entries to their mirrors. Entries of
    // deleted trackers are skipped: deleting a child tracker keeps its history
    // in the parent.
    if (!options.cascadeDeletes) continue;
    for (const mirror of entriesOf(parent.id)) {
      if (mirror.deletedAt || !mirror.sourceEntryId) continue;
      const source = working.get(mirror.sourceEntryId);
      if (!source?.deletedAt || !childIds.has(source.trackerId)) continue;
      if (trackersById.get(source.trackerId)?.deletedAt) continue;
      update(mirror, { deletedAt: source.deletedAt } as Partial<E>);
      deletedIds.push(mirror.id);
    }
  }

  return {
    changed: [...changedIds].map((id) => working.get(id)!),
    deletedIds,
  };
}
