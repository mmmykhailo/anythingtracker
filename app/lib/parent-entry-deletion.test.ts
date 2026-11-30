import { describe, test, expect, beforeEach, afterAll } from "bun:test";
import { openDB, deleteDB } from "idb";
import {
  clearAllData,
  closeDB,
  createEntry,
  createEntryWithId,
  deleteEntry,
  deleteEntryById,
  deleteTracker,
  getDB,
  getEntryHistory,
  getEntryTags,
  saveTrackerWithId,
} from "./db";
import { exportData, importData, validateExportData } from "./data";
import type { ExportData } from "./data";

// Mock IndexedDB for testing
import "fake-indexeddb/auto";

const DATE = "2026-03-01";

async function addTracker(id: string, parentId?: string) {
  await saveTrackerWithId(
    { id, title: id, type: "none", isNumber: true, parentId },
    true
  );
}

async function rawEntries(trackerId: string) {
  const db = await getDB();
  return db.getAllFromIndex("entries", "by-tracker", trackerId);
}

const activeTotal = async (trackerId: string) =>
  (await getEntryHistory(trackerId)).reduce((sum, e) => sum + e.value, 0);

/** Body → Piss/Poop, Drinks → Alcohol → Beer */
async function setupTrackers() {
  await addTracker("body");
  await addTracker("piss", "body");
  await addTracker("poop", "body");
  await addTracker("drinks");
  await addTracker("alcohol", "drinks");
  await addTracker("beer", "alcohol");
}

describe("Parent copies of child entries", () => {
  beforeEach(async () => {
    await clearAllData();
    await setupTrackers();
  });

  describe("createEntry", () => {
    test("links the parent copy to the child entry", async () => {
      await createEntry("piss", DATE, 1000);

      const [child] = await rawEntries("piss");
      const [copy] = await rawEntries("body");
      expect(child.sourceEntryId).toBeUndefined();
      expect(copy.sourceEntryId).toBe(child.id);
    });

    test("links copies up the whole chain", async () => {
      await createEntry("beer", DATE, 500);

      const [beer] = await rawEntries("beer");
      const [alcohol] = await rawEntries("alcohol");
      const [drinks] = await rawEntries("drinks");
      expect(alcohol.sourceEntryId).toBe(beer.id);
      expect(drinks.sourceEntryId).toBe(alcohol.id);
    });
  });

  describe("deleteEntryById", () => {
    test("deletes the parent copy too", async () => {
      await createEntry("piss", DATE, 1000);
      await createEntry("piss", DATE, 2000);
      const [, second] = (await rawEntries("piss")).sort(
        (a, b) => a.value - b.value
      );

      await deleteEntryById(second.id);

      expect(await activeTotal("piss")).toBe(1000);
      expect(await activeTotal("body")).toBe(1000);
      const db = await getDB();
      const deletedChild = await db.get("entries", second.id);
      const copy = (await rawEntries("body")).find(
        (e) => e.sourceEntryId === second.id
      );
      expect(copy?.deletedAt).toEqual(deletedChild?.deletedAt);
    });

    test("deletes copies up the whole chain", async () => {
      await createEntry("beer", DATE, 500);
      const [beer] = await rawEntries("beer");

      await deleteEntryById(beer.id);

      expect(await activeTotal("beer")).toBe(0);
      expect(await activeTotal("alcohol")).toBe(0);
      expect(await activeTotal("drinks")).toBe(0);
    });

    test("deletes only the copy of the deleted sibling entry", async () => {
      await createEntry("piss", DATE, 1000, false, false, "piss #a");
      await createEntry("poop", DATE, 1000, false, false, "poop #b");
      const [poop] = await rawEntries("poop");

      await deleteEntryById(poop.id);

      const remaining = await getEntryHistory("body");
      expect(remaining).toHaveLength(1);
      expect(remaining[0].comment).toBe("piss #a");
    });

    test("removes tags of the parent copy", async () => {
      await createEntry("piss", DATE, 1000, false, false, "#night");
      const [child] = await rawEntries("piss");
      const [copy] = await rawEntries("body");
      expect(await getEntryTags(copy.id)).toEqual(["night"]);

      await deleteEntryById(child.id);

      expect(await getEntryTags(copy.id)).toEqual([]);
    });

    test("deleting a parent copy directly keeps the child entry", async () => {
      await createEntry("piss", DATE, 1000);
      const [copy] = await rawEntries("body");

      await deleteEntryById(copy.id);

      expect(await activeTotal("piss")).toBe(1000);
      expect(await activeTotal("body")).toBe(0);
    });

    test("deleting a middle copy deletes the copy above it", async () => {
      await createEntry("beer", DATE, 500);
      const [alcoholCopy] = await rawEntries("alcohol");

      await deleteEntryById(alcoholCopy.id);

      expect(await activeTotal("beer")).toBe(500);
      expect(await activeTotal("drinks")).toBe(0);
    });

    test("keeps entries logged directly to the parent", async () => {
      await createEntry("body", DATE, 3000);
      await createEntry("piss", DATE, 1000);
      const [child] = await rawEntries("piss");

      await deleteEntryById(child.id);

      expect(await activeTotal("body")).toBe(3000);
    });

    test("deletes an unlinked copy made by an older app version", async () => {
      // Old versions created copies without sourceEntryId
      const created = new Date("2026-03-01T10:00:00.000Z");
      await createEntryWithId("legacy-child", "piss", DATE, 1000, created, true);
      await createEntryWithId(
        "legacy-copy",
        "body",
        DATE,
        1000,
        new Date(created.getTime() + 45),
        true
      );

      await deleteEntryById("legacy-child");

      const db = await getDB();
      const copy = await db.get("entries", "legacy-copy");
      expect(copy?.sourceEntryId).toBe("legacy-child");
      expect(copy?.deletedAt).toBeInstanceOf(Date);
    });

    test("works for an entry without a parent", async () => {
      await createEntry("body", DATE, 1000);
      const [entry] = await rawEntries("body");

      await deleteEntryById(entry.id);

      expect(await activeTotal("body")).toBe(0);
    });
  });

  test("deleteEntry (by date) deletes parent copies too", async () => {
    await createEntry("piss", DATE, 1000);
    await createEntry("piss", DATE, 2000);
    await createEntry("poop", DATE, 1000);

    await deleteEntry("piss", DATE);

    expect(await activeTotal("piss")).toBe(0);
    expect(await activeTotal("body")).toBe(1000);
  });

  test("deleting a child tracker keeps its history in the parent", async () => {
    await createEntry("piss", DATE, 1000);

    await deleteTracker("piss");

    expect(await activeTotal("body")).toBe(1000);
  });
});

describe("Import and sync of parent copies", () => {
  beforeEach(async () => {
    await clearAllData();
  });

  const legacyExport = (): ExportData => ({
    version: "1.0.15",
    exportDate: "2026-03-02T00:00:00.000Z",
    lastChangeDate: "2026-03-02T00:00:00.000Z",
    trackers: [
      {
        id: "body",
        title: "Body",
        type: "none",
        isNumber: true,
        entries: [
          // Copy of the deleted child entry, left active by the old bug
          {
            id: "copy-1",
            date: DATE,
            value: 1000,
            createdAt: "2026-03-01T10:00:00.040Z",
          },
          {
            id: "copy-2",
            date: DATE,
            value: 2000,
            createdAt: "2026-03-01T11:00:00.040Z",
          },
        ],
      },
      {
        id: "piss",
        title: "Piss",
        type: "none",
        isNumber: true,
        parentId: "body",
        entries: [
          {
            id: "child-1",
            date: DATE,
            value: 1000,
            createdAt: "2026-03-01T10:00:00.000Z",
            deletedAt: "2026-03-01T12:00:00.000Z",
          },
          {
            id: "child-2",
            date: DATE,
            value: 2000,
            createdAt: "2026-03-01T11:00:00.000Z",
          },
        ],
      },
    ],
    tags: [],
  });

  test.each([false, true])(
    "import of old data fixes parent copies (replace: %p)",
    async (replace) => {
      await importData(legacyExport(), replace);

      expect(await activeTotal("piss")).toBe(2000);
      expect(await activeTotal("body")).toBe(2000);

      const db = await getDB();
      const copy1 = await db.get("entries", "copy-1");
      expect(copy1?.sourceEntryId).toBe("child-1");
      expect(copy1?.deletedAt?.toISOString()).toBe("2026-03-01T12:00:00.000Z");
      expect((await db.get("entries", "copy-2"))?.sourceEntryId).toBe(
        "child-2"
      );
    }
  );

  test("export and import keep links", async () => {
    await addTracker("body");
    await addTracker("piss", "body");
    await createEntry("piss", DATE, 1000);
    const [child] = await rawEntries("piss");

    const exported = await exportData();
    const copy = exported.trackers
      .find((t) => t.id === "body")!
      .entries.find((e) => e.sourceEntryId === child.id);
    expect(copy).toBeDefined();
    expect(validateExportData(exported)).toBe(true);

    await clearAllData();
    await importData(exported, true);
    expect((await rawEntries("body"))[0].sourceEntryId).toBe(child.id);
  });

  test("merge with data from an older app version keeps local links", async () => {
    await addTracker("body");
    await addTracker("piss", "body");
    await createEntry("piss", DATE, 1000);
    const [child] = await rawEntries("piss");

    // Older app versions drop unknown fields on export
    const fromOldDevice = await exportData();
    for (const tracker of fromOldDevice.trackers) {
      for (const entry of tracker.entries) delete entry.sourceEntryId;
    }

    await importData(fromOldDevice, false);

    expect((await rawEntries("body"))[0].sourceEntryId).toBe(child.id);
  });

  test("merge fills in a missing local link from imported data", async () => {
    await importData(legacyExport(), true);
    const db = await getDB();
    // A comment differing from the child's keeps the heuristic from linking it,
    // so only the merge can restore the link
    const copy = (await db.get("entries", "copy-2"))!;
    delete copy.sourceEntryId;
    copy.comment = "edited";
    await db.put("entries", copy);

    const data = await exportData();
    data.trackers
      .find((t) => t.id === "body")!
      .entries.find((e) => e.id === "copy-2")!.sourceEntryId = "child-2";
    await importData(data, false);

    expect((await db.get("entries", "copy-2"))?.sourceEntryId).toBe("child-2");
  });

  test("deletion synced from an older device is cascaded to the parent", async () => {
    await addTracker("body");
    await addTracker("piss", "body");
    await createEntry("piss", DATE, 1000);
    const [child] = await rawEntries("piss");

    // Old device deleted the child entry but kept the parent copy
    const fromOldDevice = await exportData();
    fromOldDevice.trackers
      .find((t) => t.id === "piss")!
      .entries[0].deletedAt = new Date().toISOString();

    await importData(fromOldDevice, false);

    expect(await activeTotal("piss")).toBe(0);
    expect(await activeTotal("body")).toBe(0);
    const [copy] = await rawEntries("body");
    expect(copy.sourceEntryId).toBe(child.id);
  });

  test("validation rejects a non-string sourceEntryId", () => {
    const data = legacyExport();
    (data.trackers[0].entries[0] as any).sourceEntryId = 42;
    expect(validateExportData(data)).toBe(false);
  });
});

describe("Database migration to v8", () => {
  const DB_NAME = "AnythingTrackerDB";

  /** Create a database the way app versions with DB_VERSION 7 left it */
  async function createV7Database(
    trackers: Array<Record<string, unknown>>,
    entries: Array<Record<string, unknown>>,
    tags: Array<Record<string, unknown>> = []
  ) {
    closeDB();
    await deleteDB(DB_NAME);
    const db = await openDB(DB_NAME, 7, {
      upgrade(db) {
        const trackersStore = db.createObjectStore("trackers", {
          keyPath: "id",
        });
        trackersStore.createIndex("by-title", "title");
        const entriesStore = db.createObjectStore("entries", { keyPath: "id" });
        entriesStore.createIndex("by-tracker", "trackerId");
        entriesStore.createIndex("by-date", "date");
        entriesStore.createIndex("by-tracker-date", ["trackerId", "date"]);
        db.createObjectStore("metadata", { keyPath: "key" });
        const tagsStore = db.createObjectStore("entry_tags", { keyPath: "id" });
        tagsStore.createIndex("by-entry", "entryId");
        tagsStore.createIndex("by-tracker", "trackerId");
        tagsStore.createIndex("by-tracker-tag", ["trackerId", "tagName"]);
      },
    });
    for (const t of trackers) await db.put("trackers", t);
    for (const e of entries) await db.put("entries", e);
    for (const t of tags) await db.put("entry_tags", t);
    await db.put("metadata", {
      key: "lastChangeDate",
      value: "2026-03-02T00:00:00.000Z",
    });
    db.close();
  }

  const tracker = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    title: id,
    type: "none",
    isNumber: true,
    values: {},
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...extra,
  });

  const entry = (
    id: string,
    trackerId: string,
    createdAt: string,
    extra: Record<string, unknown> = {}
  ) => ({
    id,
    trackerId,
    date: DATE,
    value: 1000,
    createdAt: new Date(createdAt),
    ...extra,
  });

  afterAll(async () => {
    closeDB();
    await deleteDB(DB_NAME);
  });

  test("links copies and deletes copies of deleted child entries", async () => {
    const childDeletedAt = new Date("2026-03-01T12:00:00.000Z");
    await createV7Database(
      [
        tracker("body"),
        tracker("piss", { parentId: "body" }),
        tracker("old", { parentId: "body", deletedAt: new Date("2026-02-01") }),
      ],
      [
        entry("child-active", "piss", "2026-03-01T08:00:00.000Z"),
        entry("copy-active", "body", "2026-03-01T08:00:00.045Z"),
        entry("child-deleted", "piss", "2026-03-01T09:00:00.000Z", {
          deletedAt: childDeletedAt,
          comment: "#x",
        }),
        entry("copy-orphan", "body", "2026-03-01T09:00:00.050Z", {
          comment: "#x",
        }),
        // Logged directly to the parent: no child entry
        entry("direct", "body", "2026-03-01T10:00:00.000Z"),
        // Entries of a deleted child tracker keep their parent copies
        entry("old-child", "old", "2026-01-05T10:00:00.000Z", {
          date: "2026-01-05",
          deletedAt: new Date("2026-02-01"),
        }),
        entry("old-copy", "body", "2026-01-05T10:00:00.030Z", {
          date: "2026-01-05",
        }),
      ],
      [
        {
          id: "tag-1",
          entryId: "copy-orphan",
          trackerId: "body",
          tagName: "x",
          tagNameWithOriginalCasing: "x",
        },
      ]
    );

    const db = await getDB();
    expect(db.version).toBe(8);

    const get = (id: string) => db.get("entries", id);
    expect((await get("copy-active"))?.sourceEntryId).toBe("child-active");
    expect((await get("copy-active"))?.deletedAt).toBeUndefined();

    const orphan = await get("copy-orphan");
    expect(orphan?.sourceEntryId).toBe("child-deleted");
    expect(orphan?.deletedAt).toEqual(childDeletedAt);
    expect(await getEntryTags("copy-orphan")).toEqual([]);

    expect((await get("direct"))?.deletedAt).toBeUndefined();
    expect((await get("direct"))?.sourceEntryId).toBeUndefined();
    expect((await get("old-copy"))?.deletedAt).toBeUndefined();

    // Everything else is untouched
    expect(await get("child-active")).toMatchObject({ value: 1000, date: DATE });
    expect((await db.getAll("entries")).length).toBe(7);
    expect((await db.getAll("trackers")).length).toBe(3);

    // Sync picks up the change
    const lastChange = await db.get("metadata", "lastChangeDate");
    expect(lastChange?.value).not.toBe("2026-03-02T00:00:00.000Z");

    // copy-active + direct + old-copy
    expect(await activeTotal("body")).toBe(3000);
  });

  test("leaves consistent data as it is", async () => {
    await createV7Database(
      [tracker("body"), tracker("piss", { parentId: "body" })],
      [entry("direct", "body", "2026-03-01T10:00:00.000Z")]
    );

    const db = await getDB();
    expect(await db.get("entries", "direct")).toEqual(
      entry("direct", "body", "2026-03-01T10:00:00.000Z")
    );
    const lastChange = await db.get("metadata", "lastChangeDate");
    expect(lastChange?.value).toBe("2026-03-02T00:00:00.000Z");
  });

  test("a fresh database is created at v8", async () => {
    closeDB();
    await deleteDB(DB_NAME);

    const db = await getDB();
    expect(db.version).toBe(8);
    expect(await db.getAll("entries")).toEqual([]);
  });
});
