import assert from "node:assert/strict";
import { resolve } from "node:path";

const path = "/v1/chat/completions";
const request = {
  model: "mock",
  messages: [{ role: "user", content: "Check Recife" }],
  tools: [{ type: "function", function: { name: "get_temperature" } }],
  tool_choice: "auto",
  stream: true,
};
const first = 'data: {"choices":[{"delta":{"tool_calls":[{"function":{"name":"get_temperature"}}]}}]}\n\n';
const last = "data: [DONE]\n\n";
const releaseLastChunk = Promise.withResolvers<void>();

const upstream = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(incoming) {
    assert.equal(new URL(incoming.url).pathname, path);
    assert.equal(incoming.headers.get("authorization"), "Bearer mock-key");
    const body = await incoming.json();
    if (body.model === "rate-limit") {
      return Response.json({ error: "rate limited" }, {
        status: 429,
        headers: { "retry-after": "1" },
      });
    }
    assert.deepEqual(body, request);
    return new Response(new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode(first));
        await releaseLastChunk.promise;
        controller.enqueue(encoder.encode(last));
        controller.close();
      },
    }), { headers: { "content-type": "text/event-stream" } });
  },
});

const proxy = Bun.spawn([resolve(import.meta.dir, "target/debug/distill-chat-proxy")], {
  env: {
    ...process.env,
    UPSTREAM_CHAT_URL: new URL(path, upstream.url).href,
    UPSTREAM_API_KEY: "mock-key",
    PROXY_PORT: "0",
  },
  stderr: "pipe",
});

try {
  const startup = await proxy.stderr.getReader().read();
  const origin = new TextDecoder().decode(startup.value).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(origin, "Proxy did not report its listening address");
  const send = (body: unknown, headers = {}) => fetch(origin + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const response = await send(request);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "text/event-stream");
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let received = "";
  while (received.length < first.length) {
    const chunk = await reader.read();
    assert.equal(chunk.done, false);
    received += decoder.decode(chunk.value);
  }
  assert.equal(received, first);
  releaseLastChunk.resolve();
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    received += decoder.decode(chunk.value);
  }
  assert.equal(received, first + last);

  const limited = await send({ model: "rate-limit" });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "1");
  assert.deepEqual(await limited.json(), { error: "rate limited" });
  assert.equal((await send(request, { origin: "https://example.com" })).status, 403);
  console.log("Verified tool payload, incremental SSE, upstream errors and browser-origin rejection.");
} finally {
  releaseLastChunk.resolve();
  proxy.kill();
  await proxy.exited;
  upstream.stop(true);
}
