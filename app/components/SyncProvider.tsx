import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
import {
  useSyncState,
  useSyncScheduler,
  useDataChangeSync,
  useSyncConfiguration,
  useSettingsChangeSync,
} from "./sync-hooks";
import type { SyncState } from "~/lib/sync";

interface SyncContextValue {
  syncState: SyncState;
  isConfigured: boolean;
  encryptionEnabled: boolean;
  isRevalidating: boolean;
  handleSync: () => Promise<void>;
}

const SyncContext = createContext<SyncContextValue | undefined>(undefined);

export function SyncProvider({ children }: { children: ReactNode }) {
  const { isConfigured, encryptionEnabled, settingsVersion } =
    useSyncConfiguration();

  // Use extracted hooks
  const { syncState, isRevalidating, handleSync, loadLastSyncTime } =
    useSyncState();

  // Load last sync time once sync is (or becomes) configured
  useEffect(() => {
    if (isConfigured) {
      loadLastSyncTime();
    }
  }, [isConfigured, loadLastSyncTime]);

  // Schedule periodic auto-sync
  useSyncScheduler(handleSync, isConfigured);

  // Sync on data changes
  useDataChangeSync(handleSync, isConfigured);

  // Sync right after sync settings are saved or changed
  useSettingsChangeSync(handleSync, isConfigured, settingsVersion);

  const contextValue = useMemo(
    () => ({
      syncState,
      isConfigured,
      encryptionEnabled,
      isRevalidating,
      handleSync,
    }),
    [syncState, isConfigured, encryptionEnabled, isRevalidating, handleSync]
  );

  return (
    <SyncContext.Provider value={contextValue}>{children}</SyncContext.Provider>
  );
}

export function useSync() {
  const context = useContext(SyncContext);
  if (context === undefined) {
    throw new Error("useSync must be used within a SyncProvider");
  }
  return context;
}
