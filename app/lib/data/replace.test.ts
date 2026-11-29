import "fake-indexeddb/auto";
import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { clearAllData, getDB, getReplacedAt, getLastChangeDate } from "../db";
import {
  exportData,
  importData,
  filterChangesSince,
  findImportIntegrityErrors,
  type ExportData,
} from ".";

type TrackerData = ExportData["trackers"][number];
type EntryData = TrackerData["entries"][number];

const entry = (id: string, overrides: Partial<EntryData> = {}): EntryData => ({
  id,
  date: "2026-01-01",
  value: 1000,
  createdAt: "2026-01-01T10:00:00.000Z",
  ...overrides,
});

const tracker = (
  id: string,
  entries: EntryData[] = [],
  overrides: Partial<TrackerData> = {}
): TrackerData => ({
  id,
  title: id,
  type: "none",
  isNumber: true,
  updatedAt: "2026-01-01T00:00:00.000Z",
  entries,
  ...overrides,
});

const data = (
  trackers: TrackerData[],
  overrides: Partial<ExportData> = {}
): ExportData => ({
  version: "1.0.0",
  exportDate: "2026-01-01T00:00:00.000Z",
  trackers,
  tags: [],
  ...overrides,
});

const snapshot = async () => {
  const db = await getDB();
  return {
    trackers: (await db.getAll("trackers")).map((t) => t.id).sort(),
    entries: (await db.getAll("entries")).map((e) => e.id).sort(),
    tags: (await db.getAll("entry_tags")).map((t) => t.id).sort(),
  };
};

describe("findImportIntegrityErrors", () => {
  test("accepts consistent data, including children of deleted parents", () => {
    const valid = data([
      tracker("P", [entry("p1")], { deletedAt: "2026-02-01T00:00:00.000Z" }),
      tracker("C", [entry("c1")], { parentId: "P" }),
    ]);
    expect(findImportIntegrityErrors(valid)).toEqual([]);
  });

  test("reports duplicate tracker ids", () => {
    const errors = findImportIntegrityErrors(data([tracker("A"), tracker("A")]));
    expect(errors).toEqual(['Duplicate tracker id "A"']);
  });

  test("reports duplicate entry ids across trackers", () => {
    const errors = findImportIntegrityErrors(
      data([tracker("A", [entry("e")]), tracker("B", [entry("e")])])
    );
    expect(errors).toEqual(['Duplicate entry id "e"']);
  });

  test("reports unknown tracker type", () => {
    const errors = findImportIntegrityErrors(
      data([tracker("A", [], { type: "bogus" })])
    );
    expect(errors).toEqual(['Tracker "A" has unknown type "bogus"']);
  });

  test("reports missing and self-referencing parents", () => {
    const errors = findImportIntegrityErrors(
      data([
        tracker("A", [], { parentId: "nope" }),
        tracker("B", [], { parentId: "B" }),
      ])
    );
    expect(errors).toEqual([
      'Tracker "A" refers to missing parent "nope"',
      'Tracker "B" is its own parent',
    ]);
  });
});

describe("importData replace mode", () => {
  const existing = data([
    tracker("OLD", [entry("old1"), entry("old2")]),
  ], {
    tags: [{ id: "tag1", entryId: "old1", trackerId: "OLD", tagName: "x" }],
  });

  beforeEach(async () => {
    await clearAllData();
    await importData(existing, true);
  });

  test("replaces all trackers, entries and tags", async () => {
    await importData(data([tracker("NEW", [entry("new1")])]), true);
    expect(await snapshot()).toEqual({
      trackers: ["NEW"],
      entries: ["new1"],
      tags: [],
    });
  });

  test("rejects data with integrity errors without touching existing data", async () => {
    const before = await snapshot();
    const broken = data([
      tracker("A", [entry("dup")]),
      tracker("B", [entry("dup")]),
    ]);
    await expect(importData(broken, true)).rejects.toThrow(
      'Duplicate entry id "dup"'
    );
    expect(await snapshot()).toEqual(before);
  });

  describe("when a write fails midway", () => {
    const originalPut = IDBObjectStore.prototype.put;
    afterEach(() => {
      IDBObjectStore.prototype.put = originalPut;
    });

    const failOnNthEntryPut = (n: number) => {
      let count = 0;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args) {
        if (this.name === "entries" && ++count === n) {
          throw new DOMException("simulated failure", "DataCloneError");
        }
        return originalPut.apply(this, args as Parameters<typeof originalPut>);
      } as typeof originalPut;
    };

    test("rolls back: existing data stays as it was", async () => {
      const before = await snapshot();
      failOnNthEntryPut(2);

      await expect(
        importData(
          data([tracker("NEW", [entry("n1"), entry("n2"), entry("n3")])]),
          true
        )
      ).rejects.toThrow("simulated failure");

      IDBObjectStore.prototype.put = originalPut;
      expect(await snapshot()).toEqual(before);
    });

    test("database stays usable after a rolled back replace", async () => {
      failOnNthEntryPut(1);
      await expect(
        importData(data([tracker("NEW", [entry("n1")])]), true)
      ).rejects.toThrow();
      IDBObjectStore.prototype.put = originalPut;

      await importData(data([tracker("NEW", [entry("n1")])]), true);
      expect((await snapshot()).entries).toEqual(["n1"]);
    });
  });

  test("stores replacedAt and lastChangeDate from data, exports replacedAt", async () => {
    await importData(
      data([tracker("NEW")], {
        replacedAt: "2026-03-01T00:00:00.000Z",
        lastChangeDate: "2026-02-01T00:00:00.000Z",
      }),
      true
    );
    expect((await getReplacedAt())?.toISOString()).toBe(
      "2026-03-01T00:00:00.000Z"
    );
    expect((await getLastChangeDate())?.toISOString()).toBe(
      "2026-02-01T00:00:00.000Z"
    );
    expect((await exportData()).replacedAt).toBe("2026-03-01T00:00:00.000Z");
  });

  test("clears replacedAt when data has none", async () => {
    await importData(
      data([tracker("A")], { replacedAt: "2026-03-01T00:00:00.000Z" }),
      true
    );
    await importData(data([tracker("A")]), true);
    expect(await getReplacedAt()).toBeNull();
    expect((await exportData()).replacedAt).toBeUndefined();
  });

  test("merge mode does not change replacedAt", async () => {
    await importData(
      data([tracker("A")], { replacedAt: "2026-03-01T00:00:00.000Z" }),
      true
    );
    await importData(
      data([tracker("B")], { replacedAt: "2026-05-01T00:00:00.000Z" }),
      false
    );
    expect((await getReplacedAt())?.toISOString()).toBe(
      "2026-03-01T00:00:00.000Z"
    );
  });

  test("applies type and parent changes that merge ignores", async () => {
    await importData(
      data([
        tracker("P"),
        tracker("C", [entry("c1", { value: 1 })], {
          type: "checkbox",
          isNumber: false,
        }),
      ]),
      true
    );
    await importData(
      data([
        tracker("P", [entry("p1")]),
        tracker("C", [entry("c1")], { parentId: "P" }),
      ]),
      true
    );
    const db = await getDB();
    const child = await db.get("trackers", "C");
    expect(child?.type).toBe("none");
    expect(child?.parentId).toBe("P");
    expect((await db.get("entries", "c1"))?.value).toBe(1000);
  });
});

describe("filterChangesSince", () => {
  const since = new Date("2026-03-01T00:00:00.000Z");

  test("keeps only entries created or deleted after the moment", () => {
    const result = filterChangesSince(
      data(
        [
          tracker("A", [
            entry("before"),
            entry("created-after", { createdAt: "2026-03-02T00:00:00.000Z" }),
            entry("deleted-after", { deletedAt: "2026-03-02T00:00:00.000Z" }),
          ]),
          tracker("UNCHANGED", [entry("old")]),
          tracker("UPDATED", [], { updatedAt: "2026-03-05T00:00:00.000Z" }),
        ],
        {
          tags: [
            { id: "t1", entryId: "before", trackerId: "A", tagName: "a" },
            { id: "t2", entryId: "created-after", trackerId: "A", tagName: "b" },
          ],
        }
      ),
      since
    );

    expect(
      result.trackers.map((t) => [t.id, t.entries.map((e) => e.id)])
    ).toEqual([
      ["A", ["created-after", "deleted-after"]],
      ["UPDATED", []],
    ]);
    expect(result.tags.map((t) => t.id)).toEqual(["t2"]);
  });
});
