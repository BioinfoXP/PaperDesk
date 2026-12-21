// PaperDesk modification (2026-10-31): accept validated image input alongside text
// for scientific Figure reading; bounded analysis deadlines and typed incomplete
// and refusal events. Distributed under the original DevKit license.
import OpenAI from "openai";
import { apiError, ChatGPTError, isObject } from "./errors.js";
import type { StreamResponseOptions } from "./types.js";

export async function streamResponse(
  accessToken: string,
  options: StreamResponseOptions,
  signal: AbortSignal,
): Promise<{ text: string }> {
  const input = typeof options.input === "string" ? [{ role: "user" as const, content: options.input }] : options.input;
  if (!Array.isArray(input) || input.some((message) =>
    !isObject(message) || !["user", "assistant", "developer"].includes(String(message.role)) ||
    !(typeof message.content === "string" || (Array.isArray(message.content) && message.content.every((part: unknown) => isObject(part) &&
      ((part.type === "input_text" && typeof part.text === "string") ||
       (part.type === "input_image" && typeof part.image_url === "string" && part.image_url.startsWith("data:image/png;base64,"))))))
  )) {
    throw new ChatGPTError("invalid_request", "Use text messages with user, assistant, or developer roles. Put system guidance in instructions.");
  }

  // The DevKit supplies the selected ChatGPT account's refreshed OAuth token.
  // Leave org/project unset; they are not placeholders for a Platform API account.
  let receivedHeaders = false;
  const client = new OpenAI({
    apiKey: accessToken,
    baseURL: "https://api.openai.com/v1",
    organization: null,
    project: null,
    // Keep the SDK's default without inheriting OPENAI_LOG=debug, which can log clipboard text.
    logLevel: "warn",
    // Report ChatGPT sharing-limit errors immediately instead of retrying HTTP 429s.
    maxRetries: 0,
    // A redirect can forward the clipboard body to another origin.
    fetchOptions: { redirect: "error" },
    fetch: async (url, init) => {
      const result = await globalThis.fetch(url, init);
      receivedHeaders = true;
      return result;
    },
    // Also prevent OPENAI_CUSTOM_HEADERS from replacing this account's credentials or tenant.
    defaultHeaders: {
      authorization: `Bearer ${accessToken}`,
      "openai-organization": null,
      "openai-project": null,
    },
  });
  // The SDK's timeout ends at headers; keep the existing deadline on the body too.
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1000,Math.min(900_000,options.timeoutMs||180_000)))]);
  let response: Response | undefined;
  try {
    const result = await client.responses.create({
      model: options.model,
      input: input.map((message) => ({ role: message.role, content: message.content })),
      ...(options.instructions !== undefined ? { instructions: options.instructions } : {}),
      store: false,
      stream: true,
    }, { signal: requestSignal, headers: { accept: "text/event-stream" } }).withResponse();
    response = result.response;
    const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    // The direct route can return valid SSE without Content-Type. In that case,
    // validate the events below and still require response.completed for success.
    if (!response.body || (contentType && contentType !== "text/event-stream")) {
      await response.body?.cancel();
      throw new ChatGPTError("invalid_stream", "ChatGPT did not return the expected response stream.", true, response.status);
    }

    let completed = false;
    let text = "";
    for await (const event of result.data) {
      requestSignal.throwIfAborted();
      if (!isObject(event)) continue;
      if(event.type==='response.refusal.delta'||event.type==='response.refusal.done')throw new ChatGPTError('response_refused','模型未生成可用解读，服务拒绝了本次响应');
      if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
        text += event.delta;
        if (text.length > 16 * 1024 * 1024) throw new ChatGPTError("response_too_large", "The response was too large. Try a smaller request.");
        options.onDelta?.(event.delta);
      } else if (event.type === "response.failed" || event.type === "error") {
        const detail = event.type === "response.failed" ? event.response : event;
        throw apiError(detail, response.status, result.request_id);
      } else if (event.type === "response.incomplete") {
        const details=isObject(event.response)&&isObject(event.response.incomplete_details)?event.response.incomplete_details:undefined;
        const reason=details?.reason;
        throw new ChatGPTError(reason==='content_filter'?'content_filter':reason==='max_output_tokens'?'response_output_limit':'response_incomplete',reason==='content_filter'?'响应被服务的内容过滤规则停止':reason==='max_output_tokens'?'模型输出达到上限，响应未完成':'模型响应未完成，已接收的片段将保留',reason!=='content_filter');
      } else if (event.type === "response.completed") {
        completed = true;
        break;
      }
    }
    // The SDK may finish iteration on an aborted connection without throwing.
    requestSignal.throwIfAborted();
    if (!completed) throw new ChatGPTError("stream_interrupted", "The response ended before completion. You can keep the partial text or try again.", true);
    return { text };
  } catch (error) {
    if (signal.aborted) throw new ChatGPTError("cancelled", "The response was cancelled.");
    if(requestSignal.aborted||error instanceof OpenAI.APIConnectionTimeoutError){
      const message=receivedHeaders?'等待 ChatGPT 输出超时，已接收的内容已保留。':'ChatGPT 在返回 HTTP 响应前超时，请稍后重试。';
      throw new ChatGPTError('request_timeout',message,true,undefined,receivedHeaders?{}:{requestStage:'before_response'});
    }
    if (error instanceof ChatGPTError) throw error;
    // SDK errors can contain submitted text. Only expose our sanitized diagnostics,
    // including errors the SDK raises while decoding an SSE 'error' event.
    if (error instanceof OpenAI.APIError && !(error instanceof OpenAI.APIConnectionError) && !(error instanceof OpenAI.APIUserAbortError)) {
      // The SDK also unwraps the string in an OAuth { error: "code" } response.
      const detail = typeof error.error === "string" ? { error: error.error } : error.error;
      throw apiError(detail, error.status ?? response?.status, error.requestID ?? response?.headers.get("x-request-id"));
    }
    if (!receivedHeaders){
      const knownCodes=/\b(?:ERR_CONNECTION_RESET|ERR_CONNECTION_CLOSED|ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT|ERR_NAME_NOT_RESOLVED|ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED|ERR_SSL_PROTOCOL_ERROR|ERR_CERT_AUTHORITY_INVALID|ERR_HTTP2_PROTOCOL_ERROR|ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND)\b/;
      const cause=error instanceof Error?error.cause:undefined;
      const diagnostic=cause instanceof Error?knownCodes.exec(cause.message)?.[0]:undefined;
      const message='这次 ChatGPT 请求在收到服务端响应前断开'+(diagnostic?'（'+diagnostic+'）':'')+'。';
      throw new ChatGPTError("network_error",message,true,undefined,{requestStage:'before_response'});
    }
    if (error instanceof SyntaxError) throw new ChatGPTError("invalid_stream", "The response stream contained an invalid event. Try again.", true);
    throw new ChatGPTError("stream_interrupted", "The connection was interrupted. You can keep the partial text or try again.", true);
  }
}
