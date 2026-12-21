// Exercise the vendored ChatGPT stream transport using only synthetic fetch responses.
const assert = require("node:assert/strict"),
  path = require("node:path"),
  { pathToFileURL } = require("node:url");
(async () => {
  const file = path.resolve("tests/output/devkit-stream.mjs");
  await require("esbuild").build({
    entryPoints: ["vendor/siwc/responses.ts"],
    outfile: file,
    bundle: true,
    platform: "node",
    format: "esm",
    packages: "external",
    logLevel: "silent",
  });
  const { streamResponse } = await import(pathToFileURL(file).href),
    original = global.fetch;
  let mode = "done",
    calls = 0;
  global.fetch = async (url, init) => {
    calls++;
    assert.ok(String(url).startsWith("https://api.openai.com/v1/responses"));
    if(mode==="transport")throw Error("net::ERR_CONNECTION_RESET synthetic private payload");
    if(mode==="payload")return new Response("synthetic rejection",{status:413});
    const event = (e) => "data: " + JSON.stringify(e) + "\n\n";
    if (mode === "timeout") {
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(
              new TextEncoder().encode(
                event({ type: "response.output_text.delta", delta: "partial" }),
              ),
            );
            init.signal.addEventListener(
              "abort",
              () => c.error(init.signal.reason),
              { once: true },
            );
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    }
    const last =
      mode === "done"
        ? { type: "response.completed", response: { status: "completed" } }
        : mode === "limit"
          ? {
              type: "response.incomplete",
              response: { incomplete_details: { reason: "max_output_tokens" } },
            }
          : mode === "filter"
            ? {
                type: "response.incomplete",
                response: { incomplete_details: { reason: "content_filter" } },
              }
            : mode === "refusal"
              ? { type: "response.refusal.done", refusal: "synthetic refusal" }
              : null;
    return new Response(
      event({ type: "response.output_text.delta", delta: "测试文字" }) +
        (last ? event(last) : ""),
      { headers: { "content-type": "text/event-stream" } },
    );
  };
  const hold=setInterval(()=>{},100);
  try {
    const run = () =>
      streamResponse(
        "synthetic-access-token",
        {
          model: "test-vision",
          input: "synthetic input",
          timeoutMs: mode === "timeout" ? 1000 : 600000,
        },
        new AbortController().signal,
      );
    assert.equal((await run()).text, "测试文字");
    for (const [variant, code, retry] of [
      ["limit", "response_output_limit", true],
      ["filter", "content_filter", false],
      ["refusal", "response_refused", false],
      ["interrupted", "stream_interrupted", true],
      ["timeout", "request_timeout", true],
    ]) {
      mode = variant;
      await assert.rejects(
        run,
        (e) => e.code === code && e.retryable === retry,
      );
    }
    mode="transport";
    await assert.rejects(run,e=>e.code==="network_error"&&e.requestStage==="before_response"&&e.message.includes("ERR_CONNECTION_RESET")&&!e.message.includes("private"));
    mode="payload";
    await assert.rejects(run,e=>e.status===413&&e.requestStage===undefined);
    assert.equal(calls, 8);
    console.log(
      JSON.stringify({
        chatgptTransport: true,
        incompleteReasonsPreserved: true,
        boundedDeadline: true,
        filterAndRefusalNotRetried: true,
        realNetworkRequests: false,
      }),
    );
  } finally {
    clearInterval(hold);
    global.fetch = original;
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
