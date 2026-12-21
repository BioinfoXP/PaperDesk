function streamError(code, message, retryable = false) {
  return Object.assign(new Error(message), { code, retryable });
}
async function readAIStream(
  response,
  { responses, signal, onDelta = () => {}, onReasoning = () => {}, onUsage = () => {} },
) {
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = "",
    output = "",
    completed = false,
    eventData = [];
  const accept = (raw) => {
    if (!raw || raw === "[DONE]") return;
    let e;
    try {
      e = JSON.parse(raw);
    } catch {
      throw streamError("invalid_stream", "模型返回了无效的数据流", true);
    }
    const usage = e.usage || e.response?.usage;
    if (usage && typeof usage === "object") onUsage(usage);
    const reason = e.response?.incomplete_details?.reason,
      finish = e.choices?.[0]?.finish_reason;
    if (["response.refusal.delta", "response.refusal.done"].includes(e.type))
      throw streamError(
        "response_refused",
        "模型未生成可用解读，服务拒绝了本次响应",
      );
    if (e.type === "response.incomplete" || finish === "length")
      throw streamError(
        reason === "content_filter"
          ? "content_filter"
          : reason === "max_output_tokens" || finish === "length"
            ? "response_output_limit"
            : "response_incomplete",
        reason === "content_filter"
          ? "响应被服务的内容过滤规则停止"
          : reason === "max_output_tokens" || finish === "length"
            ? "模型输出达到上限，响应未完成"
            : "模型响应尚未完整返回",
        reason !== "content_filter",
      );
    if (finish === "content_filter")
      throw streamError("content_filter", "响应被服务的内容过滤规则停止");
    if (e.error || e.type === "error" || e.type === "response.failed") {
      const code =
        e.response?.error?.code || e.error?.code || e.code || "response_failed";
      throw streamError(
        code,
        "模型未完成响应，请检查额度或服务状态",
        code === "server_error" || code === "overloaded",
      );
    }
    if (!responses) {
      const reasoning =
        e.choices?.[0]?.delta?.reasoning_content ??
        e.choices?.[0]?.delta?.reasoning;
      if (typeof reasoning === "string" && reasoning) {
        onReasoning(reasoning);
      }
    }
    const delta = responses
      ? e.type === "response.output_text.delta"
        ? e.delta
        : ""
      : e.choices?.[0]?.delta?.content;
    if (typeof delta === "string" && delta) {
      output += delta;
      onDelta(delta);
    }
    if (
      (responses && e.type === "response.completed") ||
      (!responses && finish === "stop")
    ) {
      if (e.response?.status && e.response.status !== "completed")
        throw streamError("response_incomplete", "模型未完成响应", true);
      if (!output && responses) {
        const text =
          e.response?.output_text ||
          e.response?.output
            ?.flatMap((o) => o.content || [])
            .filter((c) => c.type === "output_text")
            .map((c) => c.text || "")
            .join("");
        if (text) {
          output = text;
          onDelta(text);
        }
      }
      completed = true;
    }
    if (output.length > 400000)
      throw streamError("response_too_large", "响应过长，请缩小单次分析范围");
  };
  const line = (text) => {
    if (!text) {
      if (eventData.length) {
        accept(eventData.join("\n"));
        eventData = [];
      }
    } else if (text.startsWith("data:"))
      eventData.push(text.slice(5).replace(/^ /, ""));
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const l of lines) line(l);
      if (done) {
        if (buffer) line(buffer);
        line("");
        break;
      }
      if (completed) break;
    }
    signal?.throwIfAborted();
    if (!completed)
      throw streamError(
        "stream_interrupted",
        "连接在模型完成前中断，已接收内容可继续处理",
        true,
      );
    if (!output.trim())
      throw streamError("empty_response", "模型未返回文字内容", true);
    return output;
  } catch (e) {
    if (signal?.aborted) throw signal.reason || e;
    if (e.code) throw e;
    throw streamError(
      "stream_interrupted",
      "连接在模型完成前中断，已接收内容可继续处理",
      true,
    );
  } finally {
    await reader.cancel().catch(() => {});
  }
}
module.exports = { streamError, readAIStream };
