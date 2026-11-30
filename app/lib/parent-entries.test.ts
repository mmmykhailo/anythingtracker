import { describe, test, expect } from "bun:test";
import {
  reconcileParentEntries,
  MIRROR_MAX_DELAY_MS,
  type ReconcileEntry,
  type ReconcileTracker,
} from "./parent-entries";

const T0 = new Date("2026-03-01T10:00:00.000Z").getTime();
const at = (ms: number) => new Date(T0 + ms);

const entry = (
  id: string,
  trackerId: string,
  ms: number,
  extra: Partial<ReconcileEntry> = {}
): ReconcileEntry => ({
  id,
  trackerId,
  date: "2026-03-01",
  value: 1000,
  createdAt: at(ms),
  ...extra,
});

const trackers: ReconcileTracker[] = [
  { id: "body" },
  { id: "piss", parentId: "body" },
  { id: "poop", parentId: "body" },
];

const byId = (entries: ReconcileEntry[]) =>
  new Map(entries.map((e) => [e.id, e]));

describe("reconcileParentEntries", () => {
  describe("linking", () => {
    test("links a parent copy created right after the child entry", () => {
      const { changed, deletedIds } = reconcileParentEntries(
        trackers,
        [entry("c1", "piss", 0), entry("p1", "body", 40)],
        { cascadeDeletes: true }
      );

      expect(changed).toHaveLength(1);
      expect(changed[0]).toMatchObject({ id: "p1", sourceEntryId: "c1" });
      expect(deletedIds).toEqual([]);
    });

    test("links siblings to their own copies when created close together", () => {
      // piss at 0 → copy at 40; poop at 30 → copy at 70 (same date, value)
      const { changed } = reconcileParentEntries(
        trackers,
        [
          entry("piss-1", "piss", 0),
          entry("poop-1", "poop", 30),
          entry("copy-piss", "body", 40),
          entry("copy-poop", "body", 70),
        ],
        { cascadeDeletes: false }
      );

      const result = byId(changed);
      expect(result.get("copy-piss")?.sourceEntryId).toBe("piss-1");
      expect(result.get("copy-poop")?.sourceEntryId).toBe("poop-1");
    });

    test("does not link when date, value or comment differ", () => {
      const { changed } = reconcileParentEntries(
        trackers,
        [
          entry("c-date", "piss", 0),
          entry("p-date", "body", 10, { date: "2026-03-02" }),
          entry("c-value", "piss", 1000),
          entry("p-value", "body", 1010, { value: 2000 }),
          entry("c-comment", "piss", 2000, { comment: "a" }),
          entry("p-comment", "body", 2010, { comment: "b" }),
        ],
        { cascadeDeletes: false }
      );

      expect(changed).toEqual([]);
    });

    test("links a copy with the same comment", () => {
      const { changed } = reconcileParentEntries(
        trackers,
        [
          entry("c1", "piss", 0, { comment: "#morning" }),
          entry("p1", "body", 10, { comment: "#morning" }),
        ],
        { cascadeDeletes: false }
      );

      expect(changed[0]).toMatchObject({ id: "p1", sourceEntryId: "c1" });
    });

    test("does not link a parent entry created too late or before the child", () => {
      const { changed } = reconcileParentEntries(
        trackers,
        [
          entry("c1", "piss", 0),
          entry("p-late", "body", MIRROR_MAX_DELAY_MS + 1),
          entry("c2", "poop", 10_000),
          entry("p-early", "body", 9_990),
        ],
        { cascadeDeletes: false }
      );

      expect(changed).toEqual([]);
    });

    test("does not link entries of trackers that are not parent and child", () => {
      const { changed } = reconcileParentEntries(
        [{ id: "a" }, { id: "b" }],
        [entry("a1", "a", 0), entry("b1", "b", 10)],
        { cascadeDeletes: true }
      );

      expect(changed).toEqual([]);
    });

    test("leaves an entry logged directly to the parent unlinked", () => {
      // Child + its copy, then a direct parent entry with the same value soon after
      const { changed } = reconcileParentEntries(
        trackers,
        [
          entry("c1", "piss", 0),
          entry("p1", "body", 40),
          entry("direct", "body", 500),
        ],
        { cascadeDeletes: true }
      );

      expect(changed.map((e) => e.id)).toEqual(["p1"]);
    });

    test("keeps existing links and does not reuse linked copies", () => {
      const { changed } = reconcileParentEntries(
        trackers,
        [
          entry("c1", "piss", 0),
          entry("c2", "piss", 5),
          entry("p1", "body", 40, { sourceEntryId: "c2" }),
        ],
        { cascadeDeletes: false }
      );

      expect(changed).toEqual([]);
    });

    test("processes only the given parents", () => {
      const result = reconcileParentEntries(
        [...trackers, { id: "meals" }, { id: "pizza", parentId: "meals" }],
        [
          entry("c1", "piss", 0),
          entry("p1", "body", 10),
          entry("c2", "pizza", 0),
          entry("p2", "meals", 10),
        ],
        { cascadeDeletes: false, parentIds: new Set(["meals"]) }
      );

      expect(result.changed.map((e) => e.id)).toEqual(["p2"]);
    });
  });

  describe("cascading deletes", () => {
    test("deletes the copy of a deleted child entry with the same deletedAt", () => {
      const deletedAt = at(60_000);
      const { changed, deletedIds } = reconcileParentEntries(
        trackers,
        [entry("c1", "piss", 0, { deletedAt }), entry("p1", "body", 40)],
        { cascadeDeletes: true }
      );

      expect(deletedIds).toEqual(["p1"]);
      expect(changed[0]).toMatchObject({
        id: "p1",
        sourceEntryId: "c1",
        deletedAt,
      });
    });

    test("only links (no deletes) when cascadeDeletes is off", () => {
      const { changed, deletedIds } = reconcileParentEntries(
        trackers,
        [
          entry("c1", "piss", 0, { deletedAt: at(60_000) }),
          entry("p1", "body", 40),
        ],
        { cascadeDeletes: false }
      );

      expect(deletedIds).toEqual([]);
      expect(changed[0].deletedAt).toBeUndefined();
      expect(changed[0].sourceEntryId).toBe("c1");
    });

    test("keeps copies of active child entries", () => {
      const { deletedIds } = reconcileParentEntries(
        trackers,
        [entry("c1", "piss", 0), entry("p1", "body", 40, { sourceEntryId: "c1" })],
        { cascadeDeletes: true }
      );

      expect(deletedIds).toEqual([]);
    });

    test("propagates deletion through the whole parent chain", () => {
      const chain: ReconcileTracker[] = [
        { id: "drinks" },
        { id: "alcohol", parentId: "drinks" },
        { id: "beer", parentId: "alcohol" },
      ];
      const deletedAt = at(60_000);
      const { deletedIds, changed } = reconcileParentEntries(
        chain,
        [
          // Unlinked legacy copies on both levels
          entry("beer-1", "beer", 0, { deletedAt }),
          entry("alcohol-1", "alcohol", 30),
          entry("drinks-1", "drinks", 60),
        ],
        { cascadeDeletes: true }
      );

      expect(deletedIds.sort()).toEqual(["alcohol-1", "drinks-1"]);
      const result = byId(changed);
      expect(result.get("alcohol-1")).toMatchObject({
        sourceEntryId: "beer-1",
        deletedAt,
      });
      expect(result.get("drinks-1")).toMatchObject({
        sourceEntryId: "alcohol-1",
        deletedAt,
      });
    });

    test("keeps parent history of a deleted child tracker", () => {
      const deletedAt = at(60_000);
      const { deletedIds } = reconcileParentEntries(
        [{ id: "body" }, { id: "piss", parentId: "body", deletedAt }],
        [entry("c1", "piss", 0, { deletedAt }), entry("p1", "body", 40)],
        { cascadeDeletes: true }
      );

      expect(deletedIds).toEqual([]);
    });

    test("skips deleted parent trackers", () => {
      const { changed } = reconcileParentEntries(
        [{ id: "body", deletedAt: at(1) }, { id: "piss", parentId: "body" }],
        [
          entry("c1", "piss", 0, { deletedAt: at(60_000) }),
          entry("p1", "body", 40),
        ],
        { cascadeDeletes: true }
      );

      expect(changed).toEqual([]);
    });

    test("does not touch an already deleted copy", () => {
      const { changed } = reconcileParentEntries(
        trackers,
        [
          entry("c1", "piss", 0, { deletedAt: at(60_000) }),
          entry("p1", "body", 40, { sourceEntryId: "c1", deletedAt: at(5) }),
        ],
        { cascadeDeletes: true }
      );

      expect(changed).toEqual([]);
    });
  });

  test("does not mutate input and is idempotent", () => {
    const input = [
      entry("c1", "piss", 0, { deletedAt: at(60_000) }),
      entry("p1", "body", 40),
    ];
    const snapshot = structuredClone(input);

    const first = reconcileParentEntries(trackers, input, {
      cascadeDeletes: true,
    });
    expect(input).toEqual(snapshot);

    const merged = input.map((e) => byId(first.changed).get(e.id) ?? e);
    const second = reconcileParentEntries(trackers, merged, {
      cascadeDeletes: true,
    });
    expect(second.changed).toEqual([]);
  });

  test("handles a parent cycle without hanging", () => {
    const { changed } = reconcileParentEntries(
      [
        { id: "a", parentId: "b" },
        { id: "b", parentId: "a" },
      ],
      [entry("a1", "a", 0), entry("b1", "b", 10)],
      { cascadeDeletes: true }
    );

    expect(changed.length).toBeLessThanOrEqual(2);
  });
});
