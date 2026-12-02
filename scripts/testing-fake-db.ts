import { Client, type QueryResult } from "pg";

/** A client that delegates promise-based text queries to the test without connecting to Postgres. */
export function fakeDb(query: (sql: string, values: unknown[]) => Promise<QueryResult>): Client {
  const db = new Client();
  Object.defineProperty(db, "query", {
    value: (...args: unknown[]) => {
      const [sql, values] = args;
      if (args.length > 2 || typeof sql !== "string" || (values !== undefined && !Array.isArray(values))) {
        throw new Error("Fake database only supports promise-based text queries with an optional values array");
      }
      return query(sql, values ?? []);
    },
  });
  Object.defineProperty(db, "connect", {
    value: async () => {
      throw new Error("Fake database cannot connect to Postgres");
    },
  });
  return db;
}
