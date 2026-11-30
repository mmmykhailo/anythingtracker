import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { fetchGistFile, downloadJsonFromGist } from "./api";

const GIST_ID = "gist-1";
const FILENAME = "anythingtracker-data.json";
const RAW_URL = "https://gist.githubusercontent.com/u/gist-1/raw/abc/anythingtracker-data.json";
const options = { token: "test-token", gistId: GIST_ID, filename: FILENAME };

const fullData = { version: "1.0.0", trackers: [{ id: "t1" }], tags: [] };
const fullJson = JSON.stringify(fullData, null, 2);

type Route = (init?: RequestInit) => Response | Promise<Response>;

const originalFetch = globalThis.fetch;
let routes: Record<string, Route>;
let requests: { url: string; init?: RequestInit }[];

beforeEach(() => {
  routes = {};
  requests = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, init });
    const route = routes[url];
    if (!route) throw new TypeError(`Unexpected fetch ${url}`);
    return route(init);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const apiUrl = `https://api.github.com/gists/${GIST_ID}`;

const gistResponse = (files: Record<string, object>) =>
  Response.json({ id: GIST_ID, files });

const file = (overrides: object = {}) => ({
  filename: FILENAME,
  raw_url: RAW_URL,
  size: fullJson.length,
  content: fullJson,
  ...overrides,
});

describe("fetchGistFile", () => {
  test("returns parsed content of a regular file", async () => {
    routes[apiUrl] = () => gistResponse({ [FILENAME]: file() });

    expect(await fetchGistFile(options)).toEqual({ status: "found", data: fullData });
    expect(requests.map((r) => r.url)).toEqual([apiUrl]);
  });

  test("fetches truncated (>1MB) files in full from raw_url", async () => {
    routes[apiUrl] = () =>
      gistResponse({
        [FILENAME]: file({ truncated: true, content: fullJson.slice(0, 20) }),
      });
    routes[RAW_URL] = () => new Response(fullJson);

    expect(await fetchGistFile(options)).toEqual({ status: "found", data: fullData });
    expect(requests.map((r) => r.url)).toEqual([apiUrl, RAW_URL]);
    // simple GET without auth header: no CORS preflight, token not sent to raw host
    expect(requests[1].init).toBeUndefined();
  });

  test("reports missing file as missing, not as error", async () => {
    routes[apiUrl] = () => gistResponse({ "gistfile1.txt": file({ filename: "gistfile1.txt" }) });

    expect(await fetchGistFile(options)).toEqual({ status: "missing" });
  });

  test("reports HTTP errors as error", async () => {
    routes[apiUrl] = () => new Response("Bad credentials", { status: 401, statusText: "Unauthorized" });

    const result = await fetchGistFile(options);
    expect(result.status).toBe("error");
    expect(result).toMatchObject({ error: expect.stringContaining("401") });
  });

  test("reports network errors as error", async () => {
    routes[apiUrl] = () => {
      throw new TypeError("Failed to fetch");
    };

    expect(await fetchGistFile(options)).toMatchObject({
      status: "error",
      error: expect.stringContaining("Failed to fetch"),
    });
  });

  test("reports failed raw_url download as error", async () => {
    routes[apiUrl] = () => gistResponse({ [FILENAME]: file({ truncated: true, content: "" }) });
    routes[RAW_URL] = () => new Response("", { status: 503, statusText: "Service Unavailable" });

    expect(await fetchGistFile(options)).toMatchObject({
      status: "error",
      error: expect.stringContaining("503"),
    });
  });

  test("reports unparsable content as error (e.g. truncated content without flag)", async () => {
    routes[apiUrl] = () => gistResponse({ [FILENAME]: file({ content: fullJson.slice(0, 20) }) });

    expect(await fetchGistFile(options)).toMatchObject({
      status: "error",
      error: expect.stringContaining("Failed to parse JSON"),
    });
  });

  test("reports missing credentials as error without any request", async () => {
    expect((await fetchGistFile({ filename: FILENAME })).status).toBe("error");
    expect(requests).toEqual([]);
  });
});

describe("downloadJsonFromGist", () => {
  test("returns data when found, null otherwise", async () => {
    routes[apiUrl] = () =>
      gistResponse({ [FILENAME]: file({ truncated: true, content: "" }) });
    routes[RAW_URL] = () => new Response(fullJson);
    expect(await downloadJsonFromGist(options)).toEqual(fullData);

    routes[apiUrl] = () => gistResponse({});
    expect(await downloadJsonFromGist(options)).toBeNull();
  });
});
