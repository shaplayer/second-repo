import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import type { Pool } from "pg";
import type WebSocket from "ws";
import { fakeDb } from "../../scripts/testing-fake-db";
import { finish, test } from "../../scripts/testing";
import { result } from "./test-support";
import { runBenzingaStream, parseBenzingaStreamMessage, streamSession } from "./benzinga-stream";

const article = {
  id: 8273616,
  title: "Company announces a new partnership",
  url: "https://www.benzinga.com/news/example-partnership",
  created: new Date().toISOString(),
  body: "The company announced a partnership to expand its business and provide more services to customers across the United States.",
  stocks: [{ name: "AAPL", exchange: "NASDAQ" }],
};
const envelope = (action: string, content: unknown = article, id = article.id, kind = "news") =>
  JSON.stringify({ kind, data: { action, id, content } });
const versionedArticle = {
  id: 63615018,
  title: article.title,
  url: "https://www.benzinga.com/news/stream-agreement",
  created_at: new Date().toISOString(),
  body: article.body,
  securities: [{ symbol: "AAPL", exchange: "NASDAQ", primary: true }, { symbol: "MSFT", exchange: "NASDAQ" }],
};
const versionedEnvelope = (action: string, content: unknown = versionedArticle) =>
  JSON.stringify({ api_version: "websocket/v1", kind: "News/v1", data: { action, id: 111669964, content } });

class FakeSocket extends EventEmitter {
  readonly sent: string[] = [];
  terminated = false;
  opened = false;
  onSend: (text: string) => void = () => {};

  send(text: string) {
    this.sent.push(text);
    this.onSend(text);
  }

  open() {
    this.opened = true;
    this.emit("open");
  }

  message(data: string | Buffer | Buffer[], binary = false) {
    this.emit("message", typeof data === "string" ? Buffer.from(data) : data, binary);
  }

  terminate() {
    if (this.terminated) return;
    this.terminated = true;
    this.emit("close", 1006, Buffer.alloc(0));
  }
}

async function waitUntil(check: () => boolean | Promise<boolean>, message: string, timeoutMs = 1_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, message);
    await sleep(2);
  }
}

function fakePool(query: (sql: string, values: unknown[]) => Promise<ReturnType<typeof result>>): Pool {
  const db = fakeDb(query);
  return {
    query: db.query.bind(db),
    totalCount: 0,
    connect: async () => ({ query: db.query.bind(db), release() {} }),
  } as unknown as Pool;
}

function startSession(
  socket: FakeSocket,
  handlers: {
    connected: () => Promise<void>;
    enabled: () => Promise<boolean>;
    message: (text: string) => Promise<void>;
  },
  options: { autoOpen?: boolean; connectTimeoutMs?: number; pingMs?: number; sourceCheckMs?: number } = {},
) {
  const stop = new AbortController();
  const session = streamSession("unit test token", stop.signal, {
    connectTimeoutMs: options.connectTimeoutMs ?? 1_000,
    pingMs: options.pingMs ?? 60_000,
    sourceCheckMs: options.sourceCheckMs ?? 60_000,
    connect: (address) => {
      assert.equal(new URL(address).searchParams.get("token"), "unit test token");
      if (options.autoOpen !== false) queueMicrotask(() => socket.open());
      return socket as unknown as WebSocket;
    },
  }, handlers);
  return { session, stop };
}

async function main() {
  console.log("Benzinga stream unit tests");

  await test("stream envelopes accept created events and ignore updates, deletions and pong", () => {
    assert.deepEqual(parseBenzingaStreamMessage(envelope("Created")), article);
    assert.equal(parseBenzingaStreamMessage(envelope("updated")), null);
    assert.equal(parseBenzingaStreamMessage(envelope("Deleted")), null);
    assert.equal(parseBenzingaStreamMessage("pong"), null);
  });

  await test("stream envelopes reject malformed events and normalize versioned news", () => {
    assert.throws(() => parseBenzingaStreamMessage("{"), /invalid JSON/);
    assert.throws(() => parseBenzingaStreamMessage(JSON.stringify({ kind: "other", data: {} })), /invalid news envelope/);
    assert.throws(() => parseBenzingaStreamMessage(envelope("Created", { ...article, id: 0 })), /invalid created/);
    assert.throws(() => parseBenzingaStreamMessage(envelope("Created", article, article.id + 1)), /invalid created/);
    assert.throws(() => parseBenzingaStreamMessage(envelope("Created", article, Number.MAX_SAFE_INTEGER + 1)), /invalid created/);

    const normalized = parseBenzingaStreamMessage(versionedEnvelope("Created"));
    assert.ok(normalized);
    assert.equal(normalized.created, versionedArticle.created_at);
    assert.deepEqual(normalized.stocks, [
      { symbol: "AAPL", exchange: "NASDAQ", primary: true, name: "AAPL" },
      { symbol: "MSFT", exchange: "NASDAQ", name: "MSFT" },
    ]);
    assert.equal(parseBenzingaStreamMessage(versionedEnvelope("Updated")), null);
  });

  await test("sessions replay on connect, preserve message order and clear an answered heartbeat", async () => {
    const socket = new FakeSocket();
    socket.onSend = (text) => {
      if (text === "ping") socket.message("pong");
    };
    const received: string[] = [];
    const { session, stop } = startSession(socket, {
      connected: async () => {},
      enabled: async () => true,
      message: async (text) => {
        if (text === "first") await sleep(15);
        received.push(text);
      },
    }, { pingMs: 15 });

    try {
      await waitUntil(() => socket.opened && socket.sent.includes("replay"), "session did not request replay");
      socket.message(Buffer.from("first"));
      socket.message([Buffer.from("second")]);
      await waitUntil(() => received.length === 2 && socket.sent.includes("ping"), "messages or heartbeat were not processed");
      assert.deepEqual(received, ["first", "second"]);
      assert.ok(!socket.terminated, "a pong should keep the connection alive");
    } finally {
      stop.abort();
      await session;
    }
  });

  await test("sessions terminate on an unanswered heartbeat, binary data, or a failed message handler", async () => {
    const heartbeatSocket = new FakeSocket();
    const heartbeat = startSession(heartbeatSocket, {
      connected: async () => {},
      enabled: async () => true,
      message: async () => {},
    }, { pingMs: 10 });
    await waitUntil(() => heartbeatSocket.terminated, "heartbeat timeout did not terminate the socket");
    await heartbeat.session;

    const binarySocket = new FakeSocket();
    const binary = startSession(binarySocket, {
      connected: async () => {},
      enabled: async () => true,
      message: async () => {},
    });
    await waitUntil(() => binarySocket.opened, "binary test socket did not open");
    binarySocket.message(Buffer.from("binary"), true);
    await binary.session;
    assert.ok(binarySocket.terminated);

    const failedSocket = new FakeSocket();
    const handled: string[] = [];
    const failed = startSession(failedSocket, {
      connected: async () => {},
      enabled: async () => true,
      message: async (text) => {
        handled.push(text);
        throw new Error("storage failed");
      },
    });
    await waitUntil(() => failedSocket.opened, "failure test socket did not open");
    failedSocket.message("first");
    failedSocket.message("second");
    await failed.session;
    assert.deepEqual(handled, ["first"]);
    assert.ok(failedSocket.terminated);
  });

  await test("sessions close when the source is disabled or its permissions cannot be checked", async () => {
    for (const enabled of [async () => false, async () => { throw new Error("database unavailable"); }]) {
      const socket = new FakeSocket();
      let checks = 0;
      const { session } = startSession(socket, {
        connected: async () => {},
        enabled: async () => { checks++; return enabled(); },
        message: async () => {},
      }, { sourceCheckMs: 10 });
      await waitUntil(() => socket.terminated, "source check did not close the socket");
      await session;
      assert.equal(checks, 1);
    }
  });

  await test("connection timeout terminates the socket and abort closes an open session", async () => {
    const timedOutSocket = new FakeSocket();
    const timedOut = startSession(timedOutSocket, {
      connected: async () => {},
      enabled: async () => true,
      message: async () => {},
    }, { autoOpen: false, connectTimeoutMs: 10 });
    await timedOut.session;
    assert.ok(timedOutSocket.terminated);

    const socket = new FakeSocket();
    const active = startSession(socket, {
      connected: async () => {},
      enabled: async () => true,
      message: async () => {},
    });
    await waitUntil(() => socket.opened, "abort test socket did not open");
    active.stop.abort();
    assert.ok(socket.terminated);
    assert.ok(await active.session > 0);
  });

  await test("disabled sources do not connect, and enabled sources require a token", async () => {
    let connects = 0;
    const disabledQueries: string[] = [];
    const disabledPool = fakePool(async (sql) => {
      disabledQueries.push(sql);
      return result();
    });
    const disabledStop = new AbortController();
    const disabledRun = runBenzingaStream(disabledPool, disabledStop.signal, {
      token: "",
      sourceCheckMs: 10,
      connect: () => {
        connects++;
        return new FakeSocket() as unknown as WebSocket;
      },
    });
    await waitUntil(
      () => disabledQueries.some((sql) => sql.includes("where key = 'benzinga' and enabled")),
      "disabled source was not checked",
    );
    disabledStop.abort();
    await disabledRun;
    assert.equal(connects, 0);

    const enabledPool = fakePool(async (sql) =>
      sql.includes("where key = 'benzinga' and enabled") ? result([{ value: 1 }]) : result());
    await assert.rejects(runBenzingaStream(enabledPool, new AbortController().signal, {
      token: "",
      connect: () => {
        connects++;
        return new FakeSocket() as unknown as WebSocket;
      },
    }), /BENZINGA_API_TOKEN is required/);
    assert.equal(connects, 0);
  });

  await test("malformed stream events are ignored, but storage failures roll back and reconnect", async () => {
    const malformedSocket = new FakeSocket();
    const malformedQueries: string[] = [];
    const malformedPool = fakePool(async (sql) => {
      malformedQueries.push(sql);
      return sql.includes("where key = 'benzinga' and enabled") ? result([{ value: 1 }]) : result();
    });
    const malformedStop = new AbortController();
    const malformedRun = runBenzingaStream(malformedPool, malformedStop.signal, {
      token: "test-token",
      connect: () => {
        queueMicrotask(() => {
          malformedSocket.open();
          malformedSocket.message("{");
        });
        return malformedSocket as unknown as WebSocket;
      },
    });
    await waitUntil(() => malformedSocket.opened, "malformed-event socket did not open");
    await sleep(10);
    malformedStop.abort();
    await malformedRun;
    assert.ok(!malformedQueries.includes("begin"), "invalid input must not start a storage transaction");

    const storageSockets: FakeSocket[] = [];
    const storageQueries: { sql: string; values: unknown[] }[] = [];
    const storagePool = fakePool(async (sql, values) => {
      storageQueries.push({ sql, values });
      if (sql.includes("select can_store_body")) throw new Error("simulated storage failure");
      if (sql.includes("where key = 'benzinga' and enabled")) return result([{ value: 1 }]);
      return result();
    });
    const storageStop = new AbortController();
    const storageRun = runBenzingaStream(storagePool, storageStop.signal, {
      token: "test-token",
      retryMs: 10,
      connect: () => {
        const socket = new FakeSocket();
        const firstConnection = storageSockets.length === 0;
        storageSockets.push(socket);
        queueMicrotask(() => {
          socket.open();
          if (firstConnection) socket.message(envelope("Created"));
        });
        return socket as unknown as WebSocket;
      },
    });
    await waitUntil(() => storageSockets.length >= 2, "storage failure did not reconnect");
    assert.ok(storageSockets[0].terminated);
    await waitUntil(() => storageSockets[1].opened, "reconnected socket did not open");
    storageStop.abort();
    await storageRun;
    assert.ok(storageQueries.some(({ sql }) => sql === "rollback"));
    assert.ok(storageQueries.some(({ values }) => values.includes("benzinga-stream")));
  });

  if (!finish("Benzinga stream unit tests")) process.exit(1);
}

main().catch((error: unknown) => {
  console.error("Benzinga stream unit tests could not run:", error);
  process.exit(1);
});
