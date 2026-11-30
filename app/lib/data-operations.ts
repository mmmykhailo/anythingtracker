import {
  downloadDataAsJson,
  loadDataFromFile,
  importData,
  validateExportData,
  assertImportIntegrity,
  type ExportData,
} from "./data";
import { debouncedDataChange } from "./data-change-events";
import { isSyncConfigured } from "./github-gist-sync";
import { overwriteRemoteData } from "./sync";

export type ImportMode = "merge" | "replace";

export interface ImportUserDataDeps {
  isSyncConfigured: () => boolean;
  overwriteRemoteData: (data: ExportData) => Promise<boolean>;
  now: () => Date;
}

const defaultImportDeps: ImportUserDataDeps = {
  isSyncConfigured,
  overwriteRemoteData: (data) => overwriteRemoteData(data),
  now: () => new Date(),
};

/**
 * Import user-provided data (e.g. a backup file) in merge or replace mode.
 *
 * Data is fully validated before anything is changed. In replace mode with
 * GitHub sync configured, the Gist is overwritten first and marked with
 * `replacedAt`, so that the next sync on this and other devices doesn't merge
 * old data back. If that upload fails, nothing is changed.
 *
 * @throws Error with a user-facing message if import is not possible
 */
export async function importUserData(
  data: unknown,
  mode: ImportMode,
  deps: ImportUserDataDeps = defaultImportDeps
): Promise<void> {
  if (!validateExportData(data)) {
    throw new Error("Invalid data format");
  }
  assertImportIntegrity(data);

  if (mode === "merge") {
    await importData(data, false);
    return;
  }

  let replacement: ExportData = { ...data, replacedAt: undefined };

  if (deps.isSyncConfigured()) {
    replacement = { ...data, replacedAt: deps.now().toISOString() };
    const uploaded = await deps.overwriteRemoteData(replacement);
    if (!uploaded) {
      throw new Error(
        "Couldn't upload data to GitHub Gist. Nothing was changed."
      );
    }
  }

  try {
    await importData(replacement, true);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown error";
    throw new Error(
      deps.isSyncConfigured()
        ? `Gist was updated, but local data couldn't be replaced (${reason}). Local data is unchanged; it will be replaced on next sync.`
        : `Couldn't replace data (${reason}). Nothing was changed.`
    );
  }
}

export interface DataOperationResult {
  success: boolean;
  message: string;
}

/**
 * Export all tracker data to a JSON file
 * @returns Promise with operation result
 */
export async function exportAllData(): Promise<DataOperationResult> {
  try {
    await downloadDataAsJson();
    return {
      success: true,
      message: "Data exported successfully",
    };
  } catch (error) {
    console.error("Failed to export data:", error);
    return {
      success: false,
      message: "Failed to export data. Check console for details.",
    };
  }
}

/**
 * Import data from a JSON file, replacing all existing data
 * @returns Promise with operation result
 */
export async function importAllData(): Promise<DataOperationResult> {
  try {
    const data = await loadDataFromFile();

    if (!validateExportData(data)) {
      throw new Error("Invalid data format");
    }

    await importData(data, true);
    debouncedDataChange.dispatch("data_imported");
    return {
      success: true,
      message: "Data imported successfully. Please refresh the page.",
    };
  } catch (error) {
    console.error("Failed to import data:", error);
    return {
      success: false,
      message: "Failed to import data. Check console for details.",
    };
  }
}

/**
 * Import data from a JSON file with confirmation
 * @returns Promise with operation result or null if cancelled
 */
export async function importAllDataWithConfirmation(): Promise<DataOperationResult | null> {
  if (!confirm("Import data? This will replace all existing data.")) {
    return null;
  }

  return importAllData();
}
