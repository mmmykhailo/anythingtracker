import {
  exportData,
  importData,
  validateExportData,
  filterChangesSince,
  type ExportData,
} from "../data";
import {
  uploadJsonToGist,
  fetchGistFile,
  type GistDownloadResult,
} from "../github-gist-sync";
import type { SyncResult } from "./types";

const GIST_FILENAME = "anythingtracker-data.json";
const GIST_DESCRIPTION = "AnythingTracker backup data";

/**
 * Remote storage used by sync. Injectable for tests.
 */
export interface SyncRemote {
  upload: (data: ExportData) => Promise<boolean>;
  download: () => Promise<GistDownloadResult>;
}

export const gistRemote: SyncRemote = {
  upload: (data) =>
    uploadJsonToGist(data, {
      filename: GIST_FILENAME,
      description: GIST_DESCRIPTION,
    }),
  download: () => fetchGistFile({ filename: GIST_FILENAME }),
};

/**
 * Overwrite remote data as is, without merging with what's there
 * @returns true if upload succeeded
 */
export async function overwriteRemoteData(
  data: ExportData,
  remote: SyncRemote = gistRemote
): Promise<boolean> {
  return remote.upload(data);
}

const replacedAtTime = (data: ExportData) =>
  data.replacedAt ? new Date(data.replacedAt).getTime() : -Infinity;

const setLastSyncTime = (date: Date) => {
  try {
    localStorage.setItem("last_sync_time", date.toISOString());
  } catch {
    // localStorage unavailable
  }
};

/**
 * Performs a complete bidirectional sync operation
 *
 * Strategy: merge at entity level, unless one side replaced its data
 * (`replacedAt`) more recently than the other:
 * - remote replaced later: local data is replaced with remote, keeping only
 *   local changes made after that replace
 * - local replaced later: remote data is overwritten with local, keeping only
 *   remote changes made after that replace
 * - same replace generation: regular entity-level merge
 *
 * Flow:
 * 1. Export local data
 * 2. Download remote data from Gist
 * 3. Merge / replace according to the strategy above
 * 4. Upload result back to cloud
 * 5. Both devices end up with identical data
 *
 * @returns Promise<SyncResult> with status, message, and whether data changed
 */
export async function performSync(
  remote: SyncRemote = gistRemote
): Promise<SyncResult> {
  try {
    // Step 1: Export local data
    const localData = await exportData();

    // Step 2: Download remote data
    const download = await remote.download();

    // Never treat a failed download as "no remote data": that would
    // overwrite whatever is in the Gist with local data
    if (download.status === "error") {
      return {
        status: "error",
        message: "Sync failed",
        dataChanged: false,
        error: download.error,
      };
    }

    // Step 3: Handle first-time sync (no remote data)
    if (download.status === "missing") {
      // No remote data exists yet - upload local data
      const uploadSuccess = await remote.upload(localData);

      if (!uploadSuccess) {
        return {
          status: "error",
          message: "Sync failed",
          dataChanged: false,
          error: "Failed to upload to cloud",
        };
      }

      const now = new Date();
      setLastSyncTime(now);

      return {
        status: "success",
        message: "Synced",
        dataChanged: false,
        timestamp: now,
      };
    }

    const remoteData = download.data;

    // Validate remote data
    if (!validateExportData(remoteData)) {
      return {
        status: "error",
        message: "Sync failed",
        dataChanged: false,
        error: "Invalid remote data format",
      };
    }

    // Step 4: Check if local is empty (first sync on this device)
    const isFirstTimeSync = localData.trackers.length === 0;
    let dataChanged = isFirstTimeSync;

    // Step 5: Combine local and remote
    const localReplacedAt = replacedAtTime(localData);
    const remoteReplacedAt = replacedAtTime(remoteData);

    if (remoteReplacedAt > localReplacedAt) {
      // Remote data was replaced after our last replace: drop local data from
      // before that moment, keep what was done locally since
      await importData(remoteData, true);
      await importData(
        filterChangesSince(localData, new Date(remoteReplacedAt)),
        false
      );
      dataChanged = true;
    } else if (localReplacedAt > remoteReplacedAt) {
      // Remote is from before our replace (e.g. a device that hasn't seen it
      // yet uploaded its data): only take what was done there since
      await importData(
        filterChangesSince(remoteData, new Date(localReplacedAt)),
        false
      );
    } else {
      // Same generation: entity-level merge handles conflicts
      await importData(remoteData, false);
    }

    // Step 6: Get the merged result
    const mergedData = await exportData();

    // Step 7: Upload merged result back to cloud
    // This ensures both devices eventually converge to the same state
    const uploadSuccess = await remote.upload(mergedData);

    if (!uploadSuccess) {
      return {
        status: "error",
        message: "Sync failed",
        dataChanged, // Data still changed locally even if upload failed
        error: "Failed to upload merged data to cloud",
      };
    }

    const now = new Date();
    setLastSyncTime(now);

    return {
      status: "success",
      message: "Synced",
      dataChanged,
      timestamp: now,
    };
  } catch (error) {
    console.error("Sync failed:", error);

    let errorMessage =
      error instanceof Error ? error.message : "Unknown error";

    // Provide more specific error messages for encryption-related failures
    const lowerMessage = errorMessage.toLowerCase();
    if (lowerMessage.includes("encrypt")) {
      errorMessage = "Encryption failed. Check your GitHub token.";
    } else if (lowerMessage.includes("decrypt")) {
      errorMessage =
        "Decryption failed. The data may be encrypted with a different token.";
    } else if (lowerMessage.includes("invalid password")) {
      errorMessage = "Unable to decrypt data. GitHub token may have changed.";
    }

    return {
      status: "error",
      message: "Sync failed",
      dataChanged: false,
      error: errorMessage,
    };
  }
}
