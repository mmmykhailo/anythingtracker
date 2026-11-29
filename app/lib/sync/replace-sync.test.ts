import "fake-indexeddb/auto";
import { describe, test, expect, beforeEach } from "bun:test";
import { clearAllData, getDB } from "../db";
import { exportData, importData, type ExportData } from "../data";
import { importUserData, type ImportUserDataDeps } from "../data-operations";
import { performSync, type SyncRemote } from "./sync-engine";
import type { GistDownloadResult } from "../github-gist-sync";

type TrackerData = ExportData["trackers"][number];
type EntryData = TrackerData["entries"][number];

const BEFORE_REPLACE = "2026-01-01T10:00:00.000Z";
const REPLACED_AT = "2026-03-01T00:00:00.000Z";
const AFTER_REPLACE = "2026-03-02T00:00:00.000Z";

const entry = (id: string, overrides: Partial<EntryData> = {}): EntryData => ({
  id,
  date: "2026-01-01",
  value: 1000,
  createdAt: BEFORE_REPLACE,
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

/** In-memory Gist: stores what was uploaded as JSON, like the real one */
class FakeRemote implements SyncRemote {
  stored: string | null = null;
  uploadSucceeds = true;
  uploads = 0;

  constructor(initial?: ExportData) {
    if (initial) this.stored = JSON.stringify(initial);
  }

  get data(): ExportData {
    return JSON.parse(this.stored!);
  }

  upload = async (value: ExportData) => {
    if (!this.uploadSucceeds) return false;
    this.uploads++;
    this.stored = JSON.stringify(value);
    return true;
  };

  downloadError: string | null = null;

  download = async (): Promise<GistDownloadResult> => {
    if (this.downloadError) return { status: "error", error: this.downloadError };
    return this.stored
      ? { status: "found", data: JSON.parse(this.stored) }
      : { status: "missing" };
  };
}

const ids = (d: ExportData) => ({
  trackers: d.trackers.map((t) => t.id).sort(),
  entries: d.trackers.flatMap((t) => t.entries.map((e) => e.id)).sort(),
});

const localIds = async () => ids(await exportData());

const deps = (
  remote: FakeRemote,
  overrides: Partial<ImportUserDataDeps> = {}
): ImportUserDataDeps => ({
  isSyncConfigured: () => true,
  overwriteRemoteData: remote.upload,
  now: () => new Date(REPLACED_AT),
  ...overrides,
});

beforeEach(async () => {
  await clearAllData();
  // Tests may leave replacedAt in metadata; start each from a clean state
  await importData(data([]), true);
});

describe("importUserData", () => {
  test("rejects invalid format and integrity errors before changing anything", async () => {
    await importData(data([tracker("A", [entry("a1")])]), true);
    const remote = new FakeRemote();

    await expect(
      importUserData({ foo: 1 }, "replace", deps(remote))
    ).rejects.toThrow("Invalid data format");
    await expect(
      importUserData(
        data([tracker("X", [], { parentId: "missing" })]),
        "merge",
        deps(remote)
      )
    ).rejects.toThrow("missing parent");

    expect(remote.uploads).toBe(0);
    expect(await localIds()).toEqual({ trackers: ["A"], entries: ["a1"] });
  });

  test("merge keeps existing data and does not touch the Gist", async () => {
    await importData(data([tracker("A", [entry("a1")])]), true);
    const remote = new FakeRemote();

    await importUserData(data([tracker("B", [entry("b1")])]), "merge", deps(remote));

    expect(remote.uploads).toBe(0);
    expect(await localIds()).toEqual({
      trackers: ["A", "B"],
      entries: ["a1", "b1"],
    });
  });

  test("replace with sync: overwrites Gist first, marks both with replacedAt", async () => {
    await importData(data([tracker("OLD", [entry("old1")])]), true);
    const remote = new FakeRemote(data([tracker("OLD", [entry("old1")])]));

    await importUserData(data([tracker("NEW", [entry("new1")])]), "replace", deps(remote));

    expect(ids(remote.data)).toEqual({ trackers: ["NEW"], entries: ["new1"] });
    expect(remote.data.replacedAt).toBe(REPLACED_AT);
    expect(await localIds()).toEqual({ trackers: ["NEW"], entries: ["new1"] });
    expect((await exportData()).replacedAt).toBe(REPLACED_AT);
  });

  test("replace with sync: failed upload leaves local data and Gist unchanged", async () => {
    await importData(data([tracker("OLD", [entry("old1")])]), true);
    const remote = new FakeRemote(data([tracker("OLD", [entry("old1")])]));
    remote.uploadSucceeds = false;

    await expect(
      importUserData(data([tracker("NEW")]), "replace", deps(remote))
    ).rejects.toThrow("Couldn't upload data to GitHub Gist. Nothing was changed.");

    expect(await localIds()).toEqual({ trackers: ["OLD"], entries: ["old1"] });
    expect(ids(remote.data)).toEqual({ trackers: ["OLD"], entries: ["old1"] });
  });

  test("replace without sync: replaces locally, no replacedAt marker", async () => {
    await importData(data([tracker("OLD")]), true);
    const remote = new FakeRemote();

    await importUserData(
      data([tracker("NEW")], { replacedAt: "2025-01-01T00:00:00.000Z" }),
      "replace",
      deps(remote, { isSyncConfigured: () => false })
    );

    expect(remote.uploads).toBe(0);
    expect((await localIds()).trackers).toEqual(["NEW"]);
    expect((await exportData()).replacedAt).toBeUndefined();
  });
});

describe("performSync after a replace", () => {
  test("same device: next sync doesn't bring removed data back", async () => {
    const gist = data([tracker("A", [entry("a1")]), tracker("OLD", [entry("old1")])]);
    await importData(gist, true);
    const remote = new FakeRemote(gist);

    await importUserData(data([tracker("A", [entry("a1")])]), "replace", deps(remote));
    const result = await performSync(remote);

    expect(result.status).toBe("success");
    expect(await localIds()).toEqual({ trackers: ["A"], entries: ["a1"] });
    expect(ids(remote.data)).toEqual({ trackers: ["A"], entries: ["a1"] });
  });

  test("other device: switches to replaced data, including type and parent changes", async () => {
    // Device B still has the old structure
    await importData(
      data([
        tracker("P"),
        tracker("C", [entry("c1", { value: 1 })], { type: "checkbox", isNumber: false }),
        tracker("GONE", [entry("gone1")]),
      ]),
      true
    );
    // Gist was replaced on device A
    const remote = new FakeRemote(
      data(
        [
          tracker("P", [entry("p1")]),
          tracker("C", [entry("c1")], { parentId: "P" }),
        ],
        { replacedAt: REPLACED_AT }
      )
    );

    const result = await performSync(remote);

    expect(result).toMatchObject({ status: "success", dataChanged: true });
    const db = await getDB();
    const child = await db.get("trackers", "C");
    expect(child?.type).toBe("none");
    expect(child?.parentId).toBe("P");
    expect((await db.get("entries", "c1"))?.value).toBe(1000);
    expect(await localIds()).toEqual({ trackers: ["C", "P"], entries: ["c1", "p1"] });
    // and B doesn't push the old structure back
    expect(ids(remote.data)).toEqual({ trackers: ["C", "P"], entries: ["c1", "p1"] });
    expect(remote.data.trackers.find((t) => t.id === "C")?.type).toBe("none");
    expect(remote.data.replacedAt).toBe(REPLACED_AT);
  });

  test("other device: keeps its own changes made after the replace", async () => {
    await importData(
      data([
        tracker("P", [
          entry("p-old"),
          entry("p-new", { createdAt: AFTER_REPLACE }),
          entry("p-deleted", { deletedAt: AFTER_REPLACE }),
        ]),
        tracker("FRESH", [], { updatedAt: AFTER_REPLACE }),
      ]),
      true
    );
    const remote = new FakeRemote(
      data([tracker("P", [entry("p-deleted"), entry("p1")])], {
        replacedAt: REPLACED_AT,
      })
    );

    await performSync(remote);

    const local = await exportData();
    expect(ids(local)).toEqual({
      trackers: ["FRESH", "P"],
      entries: ["p-deleted", "p-new", "p1"],
    });
    const deleted = local.trackers
      .flatMap((t) => t.entries)
      .find((e) => e.id === "p-deleted");
    expect(deleted?.deletedAt).toBe(AFTER_REPLACE);
    expect(ids(remote.data)).toEqual(ids(local));
  });

  test("Gist overwritten by a device from before the replace: only its newer changes are kept", async () => {
    // This device replaced its data
    await importData(
      data([tracker("A", [entry("a1")])], { replacedAt: REPLACED_AT }),
      true
    );
    // ...but a device that hasn't seen the replace uploaded its old data
    const remote = new FakeRemote(
      data([
        tracker("A", [entry("a1"), entry("a-new", { createdAt: AFTER_REPLACE })]),
        tracker("OLD", [entry("old1")]),
      ])
    );

    await performSync(remote);

    expect(await localIds()).toEqual({ trackers: ["A"], entries: ["a-new", "a1"] });
    expect(ids(remote.data)).toEqual({ trackers: ["A"], entries: ["a-new", "a1"] });
    expect(remote.data.replacedAt).toBe(REPLACED_AT);
  });

  test("same replace generation: regular merge as before", async () => {
    await importData(
      data([tracker("A", [entry("a1")])], { replacedAt: REPLACED_AT }),
      true
    );
    const remote = new FakeRemote(
      data([tracker("A", [entry("a2")]), tracker("B", [entry("b1")])], {
        replacedAt: REPLACED_AT,
      })
    );

    const result = await performSync(remote);

    expect(result.dataChanged).toBe(false);
    expect(await localIds()).toEqual({
      trackers: ["A", "B"],
      entries: ["a1", "a2", "b1"],
    });
  });

  test("invalid replaced data in Gist: sync fails, local data untouched", async () => {
    await importData(data([tracker("A", [entry("a1")])]), true);
    const remote = new FakeRemote(
      data([tracker("X", [], { parentId: "missing" })], { replacedAt: REPLACED_AT })
    );

    const result = await performSync(remote);

    expect(result.status).toBe("error");
    expect(await localIds()).toEqual({ trackers: ["A"], entries: ["a1"] });
  });
});

describe("performSync download results", () => {
  test("download error: sync fails and Gist is NOT overwritten with local data", async () => {
    await importData(data([tracker("LOCAL", [entry("l1")])]), true);
    const remote = new FakeRemote(data([tracker("REMOTE", [entry("r1")])]));
    remote.downloadError = "Failed to parse JSON from Gist: Unterminated string";

    const result = await performSync(remote);

    expect(result).toMatchObject({
      status: "error",
      dataChanged: false,
      error: "Failed to parse JSON from Gist: Unterminated string",
    });
    expect(remote.uploads).toBe(0);
    expect(ids(remote.data)).toEqual({ trackers: ["REMOTE"], entries: ["r1"] });
    expect(await localIds()).toEqual({ trackers: ["LOCAL"], entries: ["l1"] });
  });

  test("missing file: local data is uploaded as the first version", async () => {
    await importData(data([tracker("LOCAL", [entry("l1")])]), true);
    const remote = new FakeRemote();

    const result = await performSync(remote);

    expect(result.status).toBe("success");
    expect(remote.uploads).toBe(1);
    expect(ids(remote.data)).toEqual({ trackers: ["LOCAL"], entries: ["l1"] });
  });
});
