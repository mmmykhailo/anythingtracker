import { trackerTypes } from "../trackers";
import type { ExportData } from "./types";

/**
 * Validate export data format
 */
export function validateExportData(data: any): data is ExportData {
  return (
    typeof data === "object" &&
    data !== null &&
    typeof data.version === "string" &&
    typeof data.exportDate === "string" &&
    (typeof data.lastChangeDate === "string" ||
      data.lastChangeDate === undefined) &&
    (typeof data.replacedAt === "string" || data.replacedAt === undefined) &&
    Array.isArray(data.trackers) &&
    data.trackers.every(
      (tracker: any) =>
        typeof tracker.id === "string" &&
        typeof tracker.title === "string" &&
        typeof tracker.type === "string" &&
        typeof tracker.isNumber === "boolean" &&
        Array.isArray(tracker.entries) &&
        tracker.entries.every(
          (entry: any) =>
            typeof entry.id === "string" &&
            typeof entry.date === "string" &&
            typeof entry.value === "number" &&
            typeof entry.createdAt === "string" &&
            (entry.comment === undefined || typeof entry.comment === "string") &&
            (entry.deletedAt === undefined || typeof entry.deletedAt === "string") &&
            (entry.sourceEntryId === undefined ||
              typeof entry.sourceEntryId === "string")
        ) &&
        (tracker.deletedAt === undefined ||
          typeof tracker.deletedAt === "string")
    ) &&
    (data.tags === undefined ||
      (Array.isArray(data.tags) &&
        data.tags.every(
          (tag: any) =>
            typeof tag.id === "string" &&
            typeof tag.entryId === "string" &&
            typeof tag.trackerId === "string" &&
            typeof tag.tagName === "string" &&
            (tag.tagNameWithOriginalCasing === undefined ||
              typeof tag.tagNameWithOriginalCasing === "string")
        )))
  );
}

/**
 * Check referential integrity of export data that the format check can't see.
 * Problems found here would otherwise silently corrupt the database on import.
 *
 * @returns list of human-readable problems, empty if data is consistent
 */
export function findImportIntegrityErrors(data: ExportData): string[] {
  const errors: string[] = [];
  const trackerIds = new Set<string>();
  const entryIds = new Set<string>();

  for (const tracker of data.trackers) {
    if (trackerIds.has(tracker.id)) {
      errors.push(`Duplicate tracker id "${tracker.id}"`);
    }
    trackerIds.add(tracker.id);

    if (!(trackerTypes as readonly string[]).includes(tracker.type)) {
      errors.push(`Tracker "${tracker.title}" has unknown type "${tracker.type}"`);
    }

    for (const entry of tracker.entries) {
      if (entryIds.has(entry.id)) {
        errors.push(`Duplicate entry id "${entry.id}"`);
      }
      entryIds.add(entry.id);
    }
  }

  for (const tracker of data.trackers) {
    if (tracker.parentId === undefined) continue;
    if (tracker.parentId === tracker.id) {
      errors.push(`Tracker "${tracker.title}" is its own parent`);
    } else if (!trackerIds.has(tracker.parentId)) {
      errors.push(
        `Tracker "${tracker.title}" refers to missing parent "${tracker.parentId}"`
      );
    }
  }

  return errors;
}

/**
 * Throw if export data has integrity problems (see findImportIntegrityErrors)
 */
export function assertImportIntegrity(data: ExportData): void {
  const errors = findImportIntegrityErrors(data);
  if (errors.length === 0) return;

  const shown = errors.slice(0, 3).join("; ");
  const more = errors.length > 3 ? ` (and ${errors.length - 3} more)` : "";
  throw new Error(`Invalid data: ${shown}${more}`);
}
