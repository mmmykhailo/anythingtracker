import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import {
  SYNC_SETTINGS_CHANGE_EVENT,
  isSyncSettingsKey,
  setGithubToken,
  removeGithubToken,
  setGistId,
  removeGistId,
  setEncryptionEnabled,
  setShowHiddenTrackers,
  getGithubToken,
} from "./user-settings";

const g = globalThis as Record<string, unknown>;
const originalWindow = g.window;
const originalLocalStorage = g.localStorage;

let events: string[];

beforeEach(() => {
  const store = new Map<string, string>();
  const fakeWindow = new EventTarget();
  fakeWindow.addEventListener(SYNC_SETTINGS_CHANGE_EVENT, (e) => events.push(e.type));
  g.window = fakeWindow;
  g.localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  };
  events = [];
});

afterEach(() => {
  g.window = originalWindow;
  g.localStorage = originalLocalStorage;
});

describe("sync settings change notifications", () => {
  test("every sync settings setter notifies after writing", () => {
    const tokensWhenNotified: (string | null)[] = [];
    (g.window as EventTarget).addEventListener(SYNC_SETTINGS_CHANGE_EVENT, () => {
      tokensWhenNotified.push(getGithubToken());
    });

    setGithubToken("token");
    expect(tokensWhenNotified).toEqual(["token"]);

    setGistId("gist");
    setEncryptionEnabled(true);
    removeGithubToken();
    removeGistId();

    expect(events.length).toBe(5);
  });

  test("unrelated settings don't notify", () => {
    setShowHiddenTrackers(true);
    expect(events).toEqual([]);
  });

  test("isSyncSettingsKey matches only sync keys", () => {
    expect(isSyncSettingsKey("github_token")).toBe(true);
    expect(isSyncSettingsKey("gist_id")).toBe(true);
    expect(isSyncSettingsKey("encryption_enabled")).toBe(true);
    expect(isSyncSettingsKey("show_hidden_trackers")).toBe(false);
    expect(isSyncSettingsKey(null)).toBe(false);
  });
});
