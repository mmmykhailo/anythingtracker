export interface ExportData {
  version: string;
  exportDate: string;
  lastChangeDate?: string;
  /**
   * Set when data was replaced (not merged) as a whole. Synced devices compare
   * it to decide whether to drop data from before the replace instead of merging.
   */
  replacedAt?: string;
  trackers: Array<{
    id: string;
    title: string;
    type: string;
    isNumber: boolean;
    goal?: number;
    parentId?: string;
    deletedAt?: string;
    updatedAt?: string;
    entries: Array<{
      id: string;
      date: string;
      value: number;
      comment?: string;
      createdAt: string;
      deletedAt?: string;
      /** For a copy in a parent tracker: id of the child entry it mirrors */
      sourceEntryId?: string;
    }>;
  }>;
  tags: Array<{
    id: string;
    entryId: string;
    trackerId: string;
    tagName: string;
    tagNameWithOriginalCasing?: string;
  }>;
}
