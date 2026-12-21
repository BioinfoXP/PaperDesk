const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  http = require("node:http");
const {
    FigureAnalysis,
    captionLabels,
    extractPanels,
  } = require("../electron/figure-analysis.cjs"),
  { streamError } = require("../electron/streaming.cjs"),
  { AI } = require("../electron/ai.cjs");
const panel = (l) =>
  Object.fromEntries(
    [
      "子图",
      "研究问题",
      "实验与对照",
      "观察结果",
      "说明什么",
      "原文依据",
      "不确定性",
    ].map((k) => [
      k,
      k === "子图" ? l : k + ": " + l + ' 的证据（含 "引号" 和 } 字符）',
    ]),
  );
const overview = {
  研究问题: "测试问题",
  实验方法: "对照实验",
  作者结论: "根据已有证据说明",
  延伸解读: "仅作软件测试",
  局限与注意点: "不是研究结论",
  原文依据: "PDF 第 3 页",
};
const input = {
  doc: { title: "Synthetic", authors: "Test" },
  figure: { label: "Figure 3", page: 3, caption: "(A–D) Four actual panels." },
  pages: [{ page: 3, text: "Evidence of Figure 3." }],
  image: "synthetic-image",
};
const config = () => ({
  model: "test-vision",
  provider: "api",
  baseURL: "http://localhost",
  mode: "responses",
});
const emit = (text, delta) => {
  delta?.(text);
  return text;
};
test('complete labelled overview is accepted and previously rejected output resumes without a model call', async () => {
 const checkpoints=[]; let calls=0;
 const labelled=Object.entries(overview).map(([key,value])=>`${key}：${value}`).join('\n\n');
 const ai={config,request:async(prompt,_image,_signal,delta)=>{calls++;if(prompt.includes('【任务：子图目录】'))return emit(JSON.stringify({子图标签:['A'],研究问题:'问题',实验方法:'方法'}),delta);if(prompt.includes('【任务：逐子图分段解读】'))return emit(JSON.stringify({子图解析:[panel('A')]}),delta);return emit(labelled,delta);}};
 const engine=new FigureAnalysis({ai,onCheckpoint:d=>checkpoints.push(d),retryDelayMs:1});
 const args={...input,figure:{...input.figure,caption:'(A) One panel.'},signal:new AbortController().signal};
 const result=await engine.run(args);assert.equal(result.作者结论,overview.作者结论);assert.equal(calls,3);
 const original=checkpoints.findLast(d=>d.partial?.stepLabel==='整合整图结论');assert.ok(original);
 original.overviewError='旧版误判';calls=0;
 const recovered=await engine.run({...args,draft:original});assert.equal(recovered.作者结论,overview.作者结论);assert.equal(calls,0);
});
test('complete panel results remain available when the final overview is malformed',async()=>{
 const checkpoints=[];let overviewCalls=0;
 const ai={config,request:async(prompt,_image,_signal,delta)=>{if(prompt.includes('【任务：子图目录】'))return emit(JSON.stringify({子图标签:['A'],研究问题:'问题',实验方法:'方法'}),delta);if(prompt.includes('【任务：逐子图分段解读】'))return emit(JSON.stringify({子图解析:[panel('A')]}),delta);overviewCalls++;return emit('{"作者结论":"不完整',delta);}};
 const engine=new FigureAnalysis({ai,onCheckpoint:d=>checkpoints.push(d),retryDelayMs:1});const result=await engine.run({...input,figure:{...input.figure,caption:'(A) One panel.'},signal:new AbortController().signal});assert.equal(result._overviewIncomplete,true);assert.equal(overviewCalls,2);const saved=checkpoints.at(-1);assert.equal(saved.panels.length,1);assert.equal(saved.panels[0].子图,'A');assert.ok(saved.overviewError);assert.equal(saved.partial.text,'{"作者结论":"不完整');
});
test("partial JSON salvage accepts only complete subfigure objects, including escaped strings and grouped caption labels", () => {
  const a = JSON.stringify(panel("A"));
  assert.deepEqual(
    extractPanels(
      '{"子图解析":[' + a + "," + JSON.stringify(panel("B")).slice(0, -15),
    ),
    [panel("A")],
  );
  assert.deepEqual(
    extractPanels('{"子图解析":[{"子图":"A","观察结果":"half'),
    [],
  );
  assert.deepEqual(captionLabels("(A–C) data. (D, E) more. (A) again."), [
    "A",
    "B",
    "C",
    "D",
    "E",
  ]);
});
test("output truncation saves completed A and automatically requests only missing B, then C/D and conclusions", async () => {
  const requests = [],
    snapshots = [],
    progress = [];
  let interrupted = false;
  const ai = {
    config,
    request: async (prompt, image, signal, delta, options) => {
      requests.push(prompt);
      assert.equal(options.timeoutMs, 600000);
      if (prompt.includes("【任务：子图目录】"))
        return emit(
          JSON.stringify({
            子图标签: ["A", "B", "C", "D"],
            研究问题: "问题",
            实验方法: "实验",
          }),
          delta,
        );
      if (prompt.includes("【任务：整图结论】"))
        return emit(JSON.stringify(overview), delta);
      if (prompt.includes("本段只解释子图 A、B") && !interrupted) {
        interrupted = true;
        delta(
          '{"子图解析":[' +
            JSON.stringify(panel("A")) +
            "," +
            JSON.stringify(panel("B")).slice(0, -20),
        );
        throw streamError("response_output_limit", "达到输出上限", true);
      }
      const wanted = prompt.match(/本段只解释子图 ([^，]+)/)[1].split("、");
      return emit(JSON.stringify({ 子图解析: wanted.map(panel) }), delta);
    },
  };
  const engine = new FigureAnalysis({
      ai,
      onCheckpoint: (d) => snapshots.push(d),
      onProgress: (p) => progress.push(p),
      retryDelayMs: 0,
    }),
    result = await engine.run({
      ...input,
      signal: new AbortController().signal,
    });
  assert.deepEqual(
    result.子图解析.map((p) => p.子图),
    ["A", "B", "C", "D"],
  );
  assert.equal(requests.length, 5);
  assert.ok(requests[2].includes("本段只解释子图 B，"));
  assert.ok(!requests[2].includes("本段只解释子图 A"));
  assert.ok(
    snapshots.some((d) => d.panels.length === 1 && d.panels[0].子图 === "A"),
  );
  assert.ok(progress.some((p) => p.stage === "recovering"));
  assert.equal(result.作者结论, overview.作者结论);
});
test("explicit cancellation stops further requests; persisted checkpoint resumes without regenerating A or the plan", async () => {
  let saved,
    calls = 0;
  const controller = new AbortController();
  const ai = {
    config,
    request: async (prompt, image, signal, delta) => {
      calls++;
      if (prompt.includes("【任务：子图目录】"))
        return emit(
          JSON.stringify({
            子图标签: ["A", "B"],
            研究问题: "问题",
            实验方法: "实验",
          }),
          delta,
        );
      delta('{"子图解析":[' + JSON.stringify(panel("A")) + ",");
      controller.abort();
      throw controller.signal.reason;
    },
  };
  await assert.rejects(() =>
    new FigureAnalysis({
      ai,
      onCheckpoint: (d) => {
        saved = JSON.parse(JSON.stringify(d));
      },
      retryDelayMs: 0,
    }).run({
      ...input,
      figure: { ...input.figure, caption: "(A) one. (B) two." },
      signal: controller.signal,
    }),
  );
  assert.equal(calls, 2);
  assert.deepEqual(
    saved.panels.map((p) => p.子图),
    ["A"],
  );
  const resumed = [];
  ai.request = async (prompt, image, signal, delta) => {
    resumed.push(prompt);
    return emit(
      JSON.stringify(
        prompt.includes("【任务：整图结论】")
          ? overview
          : { 子图解析: [panel("B")] },
      ),
      delta,
    );
  };
  const result = await new FigureAnalysis({ ai, retryDelayMs: 0 }).run({
    ...input,
    figure: { ...input.figure, caption: "(A) one. (B) two." },
    draft: saved,
    signal: new AbortController().signal,
  });
  assert.equal(resumed.length, 2);
  assert.ok(resumed[0].includes("本段只解释子图 B，"));
  assert.deepEqual(
    result.子图解析.map((p) => p.子图),
    ["A", "B"],
  );
});
test("quota and filtering errors do not automatically retry", async () => {
  for (const code of ["insufficient_quota", "content_filter"]) {
    let n = 0;
    const ai = {
      config,
      request: async () => {
        n++;
        throw streamError(code, "服务停止响应", false);
      },
    };
    await assert.rejects(() =>
      new FigureAnalysis({ ai, retryDelayMs: 0 }).run({
        ...input,
        signal: new AbortController().signal,
      }),
    );
    assert.equal(n, 1);
  }
});
test("API parser distinguishes length/filter/EOF from successful terminal events and handles no final newline", async () => {
  let variant = "complete";
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (e) => res.write("data: " + JSON.stringify(e) + "\n\n");
    if (variant === "chat-length") {
      send({ choices: [{ delta: { content: "partial" } }] });
      send({ choices: [{ delta: {}, finish_reason: "length" }] });
      res.end("data: [DONE]\n\n");
      return;
    }
    send({ type: "response.output_text.delta", delta: "完整中文" });
    if (variant === "complete") res.end('data: {"type":"response.completed"}');
    else if (variant === "limit" || variant === "filter") {
      send({
        type: "response.incomplete",
        response: {
          incomplete_details: {
            reason:
              variant === "limit" ? "max_output_tokens" : "content_filter",
          },
        },
      });
      res.end();
    } else res.end("data: [DONE]\n\n");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const ai = new AI("", {}, null, {});
  ai.config = () => ({
    provider: "api",
    model: "test",
    baseURL: `http://127.0.0.1:${server.address().port}`,
    mode: variant.startsWith("chat") ? "chat" : "responses",
  });
  ai.key = () => "synthetic-key";
  try {
    assert.equal(
      await ai.request("x", null, new AbortController().signal),
      "完整中文",
    );
    for (const [v, code, retry] of [
      ["limit", "response_output_limit", true],
      ["filter", "content_filter", false],
      ["EOF", "stream_interrupted", true],
      ["chat-length", "response_output_limit", true],
    ]) {
      variant = v;
      await assert.rejects(
        () => ai.request("x", null, new AbortController().signal),
        (e) => e.code === code && e.retryable === retry,
      );
    }
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});

test("multi-image input reaches ChatGPT, Responses and Chat Completions while old single images remain supported",async()=>{
 const {AI}=require('../electron/ai.cjs');const images=['cG5nLW9uZQ==','cG5nLXR3bw=='];
 let chatGPTInput,body;
 const ai=new AI('',{}, {streamResponse:async v=>{chatGPTInput=v;return{text:'ok'};}},{});
 ai.config=()=>({provider:'chatgpt',model:'test'});
 assert.equal(await ai.request('question',images,new AbortController().signal),'ok');
 assert.equal(chatGPTInput.input[0].content.filter(p=>p.type==='input_image').length,2);
 await ai.request('question',images[0],new AbortController().signal);
 assert.equal(chatGPTInput.input[0].content.filter(p=>p.type==='input_image').length,1);
 const server=http.createServer((req,res)=>{let raw='';req.on('data',c=>raw+=c);req.on('end',()=>{body=JSON.parse(raw);res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(req.url==='/responses'?'data: {"type":"response.output_text.delta","delta":"ok"}\n\ndata: {"type":"response.completed"}\n\n':'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');});});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));ai.key=()=> 'synthetic';
 try{for(const mode of ['responses','chat']){ai.config=()=>({provider:'api',model:'test',mode,baseURL:`http://127.0.0.1:${server.address().port}`});assert.equal(await ai.request('question',images,new AbortController().signal),'ok');const parts=mode==='responses'?body.input[0].content:body.messages[1].content;assert.equal(parts.length,3);assert.ok(JSON.stringify(parts).includes(images[0])&&JSON.stringify(parts).includes(images[1]));}}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
 await assert.rejects(()=>ai.request('question',[{}],new AbortController().signal),/PNG base64/);
});
