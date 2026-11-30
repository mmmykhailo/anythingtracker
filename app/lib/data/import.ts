import {
  saveTrackerWithId,
  getLastChangeDate,
  setLastChangeDate,
  getDB,
  REPLACED_AT_KEY,
  reconcileParentEntriesInDB,
} from "../db";
import type { TrackerType } from "../trackers";
import type { ExportData } from "./types";
import { assertImportIntegrity } from "./validate";

/**
 * Import data from JSON
 *
 * @param exportData - The data to import
 * @param clearExisting - If true, clear all existing data first
 */
export async function importData(
  exportData: ExportData,
  clearExisting = false
): Promise<void> {
  if (clearExisting) {
    await clearAndReplace(exportData);
  } else {
    await mergeImportData(exportData);
  }

  // Data may come from an older app version (e.g. another device via sync)
  // that kept parent copies of deleted child entries
  try {
    await reconcileParentEntriesInDB();
  } catch (error) {
    // Imported data is already saved; this only fixes parent totals
    console.error("Failed to reconcile parent entries after import:", error);
  }
}

/**
 * Clear existing data and replace with imported data.
 *
 * Runs in a single IndexedDB transaction: if anything fails, nothing is
 * cleared and existing data stays as it was.
 */
async function clearAndReplace(exportData: ExportData): Promise<void> {
  assertImportIntegrity(exportData);

  const db = await getDB();
  const tx = db.transaction(
    ["trackers", "entries", "entry_tags", "metadata"],
    "readwrite"
  );
  const trackers = tx.objectStore("trackers");
  const entries = tx.objectStore("entries");
  const entryTags = tx.objectStore("entry_tags");
  const metadata = tx.objectStore("metadata");

  const writes: Promise<unknown>[] = [];

  try {
    writes.push(
      trackers.clear(),
      entries.clear(),
      entryTags.clear(),
      metadata.put({
        key: "lastChangeDate",
        value: (exportData.lastChangeDate
          ? new Date(exportData.lastChangeDate)
          : new Date()
        ).toISOString(),
      }),
      exportData.replacedAt
        ? metadata.put({
            key: REPLACED_AT_KEY,
            value: new Date(exportData.replacedAt).toISOString(),
          })
        : metadata.delete(REPLACED_AT_KEY)
    );

    for (const trackerData of exportData.trackers) {
      writes.push(
        trackers.put({
          id: trackerData.id,
          title: trackerData.title,
          type: trackerData.type as TrackerType,
          isNumber: trackerData.isNumber,
          goal: trackerData.goal,
          parentId: trackerData.parentId,
          values: {},
          deletedAt: trackerData.deletedAt
            ? new Date(trackerData.deletedAt)
            : undefined,
          updatedAt: trackerData.updatedAt
            ? new Date(trackerData.updatedAt)
            : new Date(),
        })
      );

      for (const entry of trackerData.entries) {
        writes.push(
          entries.put({
            id: entry.id,
            trackerId: trackerData.id,
            date: entry.date,
            value: entry.value,
            comment: entry.comment,
            createdAt: new Date(entry.createdAt),
            deletedAt: entry.deletedAt ? new Date(entry.deletedAt) : undefined,
            sourceEntryId: entry.sourceEntryId,
          })
        );
      }
    }

    for (const tag of exportData.tags ?? []) {
      writes.push(
        entryTags.put({
          id: tag.id,
          entryId: tag.entryId,
          trackerId: tag.trackerId,
          tagName: tag.tagName,
          tagNameWithOriginalCasing:
            tag.tagNameWithOriginalCasing || tag.tagName,
        })
      );
    }

    await Promise.all([...writes, tx.done]);
  } catch (error) {
    // A request can fail synchronously (e.g. DataCloneError) before the
    // transaction knows about it: abort explicitly so nothing is committed
    try {
      tx.abort();
    } catch {
      // Already aborted
    }
    // Swallow the resulting AbortErrors of pending requests
    await Promise.allSettled([...writes, tx.done]);
    throw error;
  }
}

/**
 * Keep only changes made after `since`: trackers created/updated/deleted and
 * entries created/deleted after that moment. Used to carry over work done
 * after a replace without bringing back data the replace removed.
 */
export function filterChangesSince(
  exportData: ExportData,
  since: Date
): ExportData {
  const after = (iso?: string) => iso !== undefined && new Date(iso) > since;

  const trackers = exportData.trackers
    .map((tracker) => ({
      ...tracker,
      entries: tracker.entries.filter(
        (entry) => after(entry.createdAt) || after(entry.deletedAt)
      ),
    }))
    .filter(
      (tracker) =>
        tracker.entries.length > 0 ||
        after(tracker.updatedAt) ||
        after(tracker.deletedAt)
    );

  const entryIds = new Set(
    trackers.flatMap((tracker) => tracker.entries.map((entry) => entry.id))
  );

  return {
    ...exportData,
    trackers,
    tags: (exportData.tags ?? []).filter((tag) => entryIds.has(tag.entryId)),
  };
}

/**
 * Merge imported data with existing data (entity-level conflict resolution)
 *
 * Strategy:
 * - For trackers: Keep newer metadata (title, goal), respect deletedAt from either side
 * - For entries: Keep entry with newer createdAt, respect deletedAt from either side
 * - For tags: Only import if entry exists, no duplicates
 */
async function mergeImportData(exportData: ExportData): Promise<void> {
  const db = await getDB();

  // Handle lastChangeDate: use imported if newer
  if (exportData.lastChangeDate) {
    const existingLastChangeDate = await getLastChangeDate();
    const importedDate = new Date(exportData.lastChangeDate);

    if (!existingLastChangeDate || importedDate > existingLastChangeDate) {
      await setLastChangeDate(importedDate);
    }
  }

  // Process trackers
  for (const trackerData of exportData.trackers) {
    const existingTracker = await db.get("trackers", trackerData.id);

    if (existingTracker) {
      // Merge tracker - use updatedAt for conflict resolution
      const existingUpdatedAt = existingTracker.updatedAt
        ? new Date(existingTracker.updatedAt)
        : undefined;
      const importedUpdatedAt = trackerData.updatedAt
        ? new Date(trackerData.updatedAt)
        : undefined;

      // Determine which metadata to keep based on updatedAt
      let shouldUpdateMetadata = false;
      if (!importedUpdatedAt) {
        // Imported doesn't have timestamp (old export format) - update for backward compatibility
        shouldUpdateMetadata = true;
      } else if (!existingUpdatedAt) {
        // Imported has timestamp but existing doesn't - use imported
        shouldUpdateMetadata = true;
      } else {
        // Both have timestamps - use newer one
        shouldUpdateMetadata = importedUpdatedAt > existingUpdatedAt;
      }

      const updatedTracker = {
        ...existingTracker,
        // Only update metadata if imported is newer
        title: shouldUpdateMetadata ? trackerData.title : existingTracker.title,
        goal: shouldUpdateMetadata ? trackerData.goal : existingTracker.goal,
        updatedAt: shouldUpdateMetadata
          ? importedUpdatedAt
          : existingUpdatedAt,
        // Always merge deletedAt (deletion should sync)
        deletedAt: trackerData.deletedAt
          ? new Date(trackerData.deletedAt)
          : existingTracker.deletedAt, // Keep existing deletedAt if present
      };
      await db.put("trackers", updatedTracker);
    } else {
      // Create new tracker if it doesn't exist
      await saveTrackerWithId(
        {
          id: trackerData.id,
          title: trackerData.title,
          type: trackerData.type as any,
          isNumber: trackerData.isNumber,
          goal: trackerData.goal,
          parentId: trackerData.parentId,
          deletedAt: trackerData.deletedAt
            ? new Date(trackerData.deletedAt)
            : undefined,
          updatedAt: trackerData.updatedAt
            ? new Date(trackerData.updatedAt)
            : undefined,
        },
        true
      );
    }

    // Process entries: keep the one with newer createdAt
    for (const entry of trackerData.entries) {
      const existingEntry = await db.get("entries", entry.id);

      if (existingEntry) {
        const existingCreatedAt = new Date(existingEntry.createdAt);
        const importedCreatedAt = new Date(entry.createdAt);

        // Keep the entry with newer createdAt
        if (importedCreatedAt > existingCreatedAt) {
          // Imported entry is newer - use it
          await db.put("entries", {
            id: entry.id,
            trackerId: trackerData.id,
            date: entry.date,
            value: entry.value,
            comment: entry.comment,
            createdAt: importedCreatedAt,
            deletedAt: entry.deletedAt ? new Date(entry.deletedAt) : undefined,
            sourceEntryId: entry.sourceEntryId,
          });
        } else if (importedCreatedAt.getTime() === existingCreatedAt.getTime()) {
          // Same version - sync deletion and parent link if present in imported
          let changed = false;
          if (entry.deletedAt && !existingEntry.deletedAt) {
            existingEntry.deletedAt = new Date(entry.deletedAt);
            changed = true;
          }
          if (entry.sourceEntryId && !existingEntry.sourceEntryId) {
            existingEntry.sourceEntryId = entry.sourceEntryId;
            changed = true;
          }
          if (changed) {
            await db.put("entries", existingEntry);
          }
        }
        // Otherwise: Existing entry is newer (existingCreatedAt > importedCreatedAt)
        // This means the deletion is trying to delete an older version - ignore it
      } else {
        // Create new entry if it doesn't exist
        await db.put("entries", {
          id: entry.id,
          trackerId: trackerData.id,
          date: entry.date,
          value: entry.value,
          comment: entry.comment,
          createdAt: new Date(entry.createdAt),
          deletedAt: entry.deletedAt ? new Date(entry.deletedAt) : undefined,
          sourceEntryId: entry.sourceEntryId,
        });
      }
    }
  }

  // Process tags: only import tags for entries that were imported
  if (exportData.tags) {
    for (const tag of exportData.tags) {
      const entry = await db.get("entries", tag.entryId);

      // Only import tag if the entry exists
      if (entry) {
        const existingTag = await db.get("entry_tags", tag.id);

        if (!existingTag) {
          // Only add tag if it doesn't already exist
          await db.put("entry_tags", {
            id: tag.id,
            entryId: tag.entryId,
            trackerId: tag.trackerId,
            tagName: tag.tagName,
            tagNameWithOriginalCasing:
              tag.tagNameWithOriginalCasing || tag.tagName,
          });
        }
      }
    }
  }
}
