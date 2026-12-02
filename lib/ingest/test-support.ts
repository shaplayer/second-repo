import { readFileSync } from "node:fs";
import { SecHttpError, type SecClient } from "../sec/client";

export const fixture = (name: string) => readFileSync(`lib/sec/fixtures/${name}`, "utf8");
export const result = (rows: Record<string, unknown>[] = []) => ({
  command: "SELECT", rowCount: rows.length, oid: 0, fields: [], rows,
});

export function stubSec(routes: Record<string, string | (() => string)>, pausedUntil: number | null = null) {
  const calls: string[] = [];
  const text = async (url: string) => {
    calls.push(url);
    const route = routes[url];
    if (route === undefined) throw new SecHttpError(404, url);
    return typeof route === "function" ? route() : route;
  };
  const client: SecClient = {
    text,
    json: async <T = unknown>(url: string) => JSON.parse(await text(url)) as T,
    stats: () => ({ requests: calls.length, retries: 0, pausedUntil }),
  };
  return { client, calls };
}
