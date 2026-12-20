import { describe, expect, it, vi } from "vitest";
import type { ModelRequest } from "@vinhnt-sdk/schema";
import { ConfigurationError } from "@vinhnt-sdk/schema";
import { OpenAICompatibleProvider } from "../src/openai-compatible-provider.js";
import type { RetryOptions } from "../src/error.js";
import { UpstreamError } from "../src/error.js";

const encoder = new TextEncoder();

function request(overrides: Partial<ModelRequest> = {}): ModelRequest {
  return { messages: [{ role: "user", content: "Hello" }], tools: [], ...overrides };
}

function jsonBody(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

function sseBody(sse: string): Response {
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(sse));
      controller.close();
    },
  }), { status: 200 });
}

function provider(fetchImpl: typeof fetch, retry?: RetryOptions) {
  return new OpenAICompatibleProvider({
    baseUrl: "https://api.example.com/v1",
    apiKey: "test-key",
    defaultModel: "model-x",
    fetchImpl,
    ...(retry !== undefined ? { retry } : {}),
  });
}

describe("OpenAICompatibleProvider", () => {
  it("reports the default provider name", () => {
    const p = provider(vi.fn() as unknown as typeof fetch);
    expect(p.provider).toBe("openai-compatible");
  });

  it("reports a custom provider name for tip packages", () => {
    const p = new OpenAICompatibleProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "k",
      defaultModel: "m",
      providerName: "deepseek",
      fetchImpl: vi.fn() as unknown as typeof fetch,
    });
    expect(p.provider).toBe("deepseek");
  });
});

describe("OpenAICompatibleProvider.baseUrl validation (RV-50)", () => {
  it("normalizes trailing slashes on a valid http(s) URL", () => {
    const p = new OpenAICompatibleProvider({
      baseUrl: "https://api.example.com/v1/",
      apiKey: "k",
      defaultModel: "m",
      fetchImpl: vi.fn() as unknown as typeof fetch,
    });
    expect((p as unknown as { baseUrl: string }).baseUrl).toBe("https://api.example.com/v1");
  });

  it("throws ConfigurationError for a bare host (no protocol)", () => {
    expect(() => new OpenAICompatibleProvider({
      baseUrl: "api.example.com/v1",
      apiKey: "k",
      defaultModel: "m",
      fetchImpl: vi.fn() as unknown as typeof fetch,
    })).toThrow(ConfigurationError);
  });

  it("throws ConfigurationError for a non-http(s) protocol", () => {
    expect(() => new OpenAICompatibleProvider({
      baseUrl: "ftp://api.example.com/v1",
      apiKey: "k",
      defaultModel: "m",
      fetchImpl: vi.fn() as unknown as typeof fetch,
    })).toThrow(ConfigurationError);
  });
});

describe("OpenAICompatibleProvider.generate", () => {
  it("waits for async wire diagnostics before a streamed call completes", async () => {
    const sse = [
      'data: {"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":null}]}',
      'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
      "data: [DONE]",
      "",
    ].join("\n\n");
    let responsePersisted = false;
    const p = new OpenAICompatibleProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      defaultModel: "model-x",
      fetchImpl: vi.fn(async () => sseBody(sse)) as unknown as typeof fetch,
      onWireResponse: async (_url, _status, body) => {
        expect(body).toMatchObject({ rawBody: sse });
        await new Promise((resolve) => setTimeout(resolve, 10));
        responsePersisted = true;
      },
    });

    for await (const _event of p.stream(request())) {
      // Consume through the terminal stream event.
    }

    expect(responsePersisted).toBe(true);
  });

  it("passes SDK call correlation to diagnostics without serializing it into the wire body", async () => {
    const fetchMock = vi.fn(async () => jsonBody({
      id: "resp-correlation", object: "chat.completion", created: 1, model: "model-x",
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
    }));
    let observedAttemptId: string | undefined;
    const p = new OpenAICompatibleProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      defaultModel: "model-x",
      fetchImpl: fetchMock as unknown as typeof fetch,
      onWireRequest: (_url, _body, callMetadata) => { observedAttemptId = callMetadata?.attemptId; },
    });

    await p.generate(request({ callMetadata: { attemptId: "attempt-wire-1", phase: "repair" } }));

    expect(observedAttemptId).toBe("attempt-wire-1");
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).not.toHaveProperty("callMetadata");
  });

  it("POSTs an OpenAI body to /chat/completions with Bearer auth", async () => {
    const fetchMock = vi.fn(async () => jsonBody({
      id: "resp-1", object: "chat.completion", created: 1, model: "model-x",
      choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }));
    const p = provider(fetchMock as unknown as typeof fetch);
    const model = "model-x";

    const res = await p.generate(request(), new AbortController().signal);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example.com/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer test-key");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe(model);
    expect(body.messages).toEqual([{ role: "user", content: "Hello" }]);
    expect(res.content).toBe("hi");
    expect(res.model).toBe("model-x");
    expect(res.usage).toEqual(expect.objectContaining({ promptTokens: 10, completionTokens: 5, totalTokens: 15 }));
  });

  it("maps tool calls from the response", async () => {
    const fetchMock = vi.fn(async () => jsonBody({
      id: "resp-2", object: "chat.completion", created: 1, model: "model-x",
      choices: [{ index: 0, message: {
        role: "assistant", content: null,
        tool_calls: [{ id: "t1", type: "function", function: { name: "read", arguments: '{"path":"a"}' } }],
      }, finish_reason: "tool_calls" }],
    }));
    const p = provider(fetchMock as unknown as typeof fetch);

    const res = await p.generate(request());
    expect(res.toolCalls).toEqual([{ id: "t1", name: "read", args: { path: "a" } }]);
    expect(res.finishReason).toBe("tool_calls");
  });

  it("retries a retryable status then succeeds", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonBody({ error: { message: "busy" } }, 503))
      .mockResolvedValueOnce(jsonBody({ id: "r", object: "chat.completion", created: 1, model: "model-x", choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }));
    const p = provider(fetchMock as unknown as typeof fetch, { maxRetries: 2, fixedBackoffMs: 1 });

    const res = await p.generate(request());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.content).toBe("ok");
  });

  it("exhausts retries and throws UpstreamError with ERR_UPSTREAM_*", async () => {
    const fetchMock = vi.fn(async () => jsonBody({ error: { message: "still busy" } }, 503));
    const p = provider(fetchMock as unknown as typeof fetch, { maxRetries: 2, fixedBackoffMs: 1 });

    await expect(p.generate(request())).rejects.toMatchObject({
      code: "ERR_UPSTREAM_503",
      retryable: true,
      status: 503,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not retry 4xx errors", async () => {
    const fetchMock = vi.fn(async () => jsonBody({ error: { message: "invalid api key" } }, 401));
    const p = provider(fetchMock as unknown as typeof fetch, { maxRetries: 3 });

    await expect(p.generate(request())).rejects.toMatchObject({
      code: "ERR_UPSTREAM_401",
      retryable: false,
      status: 401,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("throws UpstreamError and honours Retry-After", async () => {
    const fetchMock = vi.fn(async () => jsonBody({ error: { message: "slow down" } }, 429, { "retry-after": "1" }));
    const p = provider(fetchMock as unknown as typeof fetch, { maxRetries: 1, fixedBackoffMs: 1 });

    const err = await p.generate(request()).catch((e: unknown) => e) as UpstreamError;
    expect(err).toBeInstanceOf(UpstreamError);
    expect(err.retryAfterMs).toBe(1000);
  });

  it("retries a transient 429 rate limit then succeeds", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonBody({ error: { message: "rate limit", type: "rate_limit_exceeded" } }, 429, { "retry-after": "1" }))
      .mockResolvedValueOnce(jsonBody({ id: "r", object: "chat.completion", created: 1, model: "model-x", choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }));
    const p = provider(fetchMock as unknown as typeof fetch, { maxRetries: 2, fixedBackoffMs: 1 });

    const res = await p.generate(request());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.content).toBe("ok");
  });

  it("never retries a billing 429 (ERR_BILLING_REQUIRED)", async () => {
    const fetchMock = vi.fn(async () =>
      jsonBody(
        { error: { message: "You exceeded your current quota, please check your plan and billing details.", type: "insufficient_quota", code: "insufficient_quota" } },
        429,
      ),
    );
    const p = provider(fetchMock as unknown as typeof fetch, { maxRetries: 3, fixedBackoffMs: 1 });

    await expect(p.generate(request())).rejects.toMatchObject({
      code: "ERR_BILLING_REQUIRED",
      retryable: false,
      status: 429,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("throws NetworkError when fetch rejects and retries are exhausted", async () => {
    const fetchMock = vi.fn(async () => { throw new Error("ECONNREFUSED"); });
    const p = provider(fetchMock as unknown as typeof fetch, { maxRetries: 1, fixedBackoffMs: 1 });

    await expect(p.generate(request())).rejects.toMatchObject({
      name: "NetworkError",
      retryable: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("aborts do not retry", async () => {
    const fetchMock = vi.fn(async () => { throw new DOMException("aborted", "AbortError"); });
    const p = provider(fetchMock as unknown as typeof fetch, { maxRetries: 3 });
    const controller = new AbortController();
    controller.abort();

    await expect(p.generate(request(), controller.signal)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("OpenAICompatibleProvider request timeout (RV-50)", () => {
  function hungProvider(opts: { timeoutMs: number; retry: RetryOptions }, fetchImpl: typeof fetch) {
    return new OpenAICompatibleProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "k",
      defaultModel: "m",
      timeoutMs: opts.timeoutMs,
      retry: opts.retry,
      fetchImpl,
    });
  }

  it("cuts off a never-settling fetch with TimeoutError", async () => {
    const hangingFetch = vi.fn(() => new Promise<Response>(() => {}));
    const p = hungProvider({ timeoutMs: 20, retry: { maxRetries: 0 } }, hangingFetch as unknown as typeof fetch);

    await expect(p.generate(request())).rejects.toMatchObject({
      code: "TIMEOUT",
      name: "TimeoutError",
      retryable: true,
    });
    expect(hangingFetch).toHaveBeenCalledTimes(1);
  });

  it("retries timeouts until retries are exhausted", async () => {
    const hangingFetch = vi.fn(() => new Promise<Response>(() => {}));
    const p = hungProvider(
      { timeoutMs: 20, retry: { maxRetries: 2, fixedBackoffMs: 1 } },
      hangingFetch as unknown as typeof fetch,
    );

    await expect(p.generate(request())).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(hangingFetch).toHaveBeenCalledTimes(3);
  });
});

describe("OpenAICompatibleProvider includeUsage (RV-50)", () => {
  it("sends stream_options.include_usage by default when streaming", async () => {
    const fetchMock = vi.fn(async () => sseBody("data: [DONE]\n\n"));
    const p = provider(fetchMock as unknown as typeof fetch);

    for await (const _evt of p.stream(request())) { /* consume */ }

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual({ include_usage: true });
  });

  it("omits stream_options when includeUsage is disabled at the provider level", async () => {
    const fetchMock = vi.fn(async () => sseBody("data: [DONE]\n\n"));
    const p = new OpenAICompatibleProvider({
      baseUrl: "https://api.example.com/v1",
      apiKey: "k",
      defaultModel: "m",
      includeUsage: false,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    for await (const _evt of p.stream(request())) { /* consume */ }

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.stream).toBe(true);
    expect(body.stream_options).toBeUndefined();
  });

  it("per-call streamOptions.includeUsage overrides the provider default", async () => {
    const fetchMock = vi.fn(async () => sseBody("data: [DONE]\n\n"));
    const p = provider(fetchMock as unknown as typeof fetch);

    for await (const _evt of p.stream(request({ streamOptions: { includeUsage: false } }))) { /* consume */ }

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.stream_options).toBeUndefined();
  });
});

describe("OpenAICompatibleProvider authStyle", () => {
  it("authStyle 'header-x-goog' sends x-goog-api-key header, no Authorization", async () => {
    const fetchMock = vi.fn(async () => jsonBody({
      id: "resp-1", object: "chat.completion", created: 1, model: "gemini-2.5-flash",
      choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }));
    const p = new OpenAICompatibleProvider({
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      apiKey: "google-key",
      defaultModel: "gemini-2.5-flash",
      authStyle: "header-x-goog",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await p.generate(request(), new AbortController().signal);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers["x-goog-api-key"]).toBe("google-key");
    expect(headers.authorization).toBeUndefined();
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  });

  it("authStyle 'header-x-api-key' sends x-api-key header, no Authorization", async () => {
    const fetchMock = vi.fn(async () => jsonBody({
      id: "resp-1", object: "chat.completion", created: 1, model: "claude-3-haiku",
      choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
    }));
    const p = new OpenAICompatibleProvider({
      baseUrl: "https://api.anthropic.com",
      apiKey: "anthropic-key",
      defaultModel: "claude-3-haiku",
      authStyle: "header-x-api-key",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await p.generate(request(), new AbortController().signal);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("anthropic-key");
    expect(headers.authorization).toBeUndefined();
  });

  it("authStyle 'query' appends ?key= to URL, no Authorization", async () => {
    const fetchMock = vi.fn(async () => jsonBody({
      models: [{ name: "models/gemini-2.5-flash", displayName: "Gemini 2.5 Flash" }],
    }));
    const p = new OpenAICompatibleProvider({
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "google-key",
      defaultModel: "gemini-2.5-flash",
      authStyle: "query",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await p.generate(request(), new AbortController().signal);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/chat/completions?key=google-key");
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBeUndefined();
  });

  it("authStyle 'bearer' (default) sends Authorization header", async () => {
    const fetchMock = vi.fn(async () => jsonBody({
      id: "resp-1", object: "chat.completion", created: 1, model: "gpt-4o",
      choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
    }));
    const p = new OpenAICompatibleProvider({
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test",
      defaultModel: "gpt-4o",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await p.generate(request(), new AbortController().signal);

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer sk-test");
  });
});

describe("OpenAICompatibleProvider nativeChatUrl", () => {
  it("uses nativeChatUrl instead of baseUrl + /chat/completions", async () => {
    const fetchMock = vi.fn(async () => jsonBody({
      id: "resp-1", object: "chat.completion", created: 1, model: "gemini-2.5-flash",
      choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
    }));
    const p = new OpenAICompatibleProvider({
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      apiKey: "google-key",
      defaultModel: "gemini-2.5-flash",
      authStyle: "bearer",
      nativeChatUrl: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await p.generate(request(), new AbortController().signal);

    const [url] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
  });

  it("nativeChatUrl with authStyle 'query' appends ?key= to native URL", async () => {
    const fetchMock = vi.fn(async () => jsonBody({
      id: "resp-1", object: "chat.completion", created: 1, model: "gemini-2.5-flash",
      choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
    }));
    const p = new OpenAICompatibleProvider({
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "google-key",
      defaultModel: "gemini-2.5-flash",
      authStyle: "query",
      nativeChatUrl: "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await p.generate(request(), new AbortController().signal);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=google-key");
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBeUndefined();
  });
});

describe("OpenAICompatibleProvider.stream", () => {
  it("yields assembled model stream events from the SSE body", async () => {
    const sse = [
      `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: "model-x", choices: [{ index: 0, delta: { content: "Hel" }, finish_reason: null }] })}`,
      `data: ${JSON.stringify({ id: "c2", object: "chat.completion.chunk", created: 1, model: "model-x", choices: [{ index: 0, delta: { content: "lo" }, finish_reason: null }] })}`,
      `data: ${JSON.stringify({ id: "c3", object: "chat.completion.chunk", created: 1, model: "model-x", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "tc1", function: { name: "read" } }] }, finish_reason: null }] })}`,
      `data: ${JSON.stringify({ id: "c4", object: "chat.completion.chunk", created: 1, model: "model-x", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"p":"x' } }] }, finish_reason: null }] })}`,
      `data: ${JSON.stringify({ id: "c5", object: "chat.completion.chunk", created: 1, model: "model-x", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"}' } }] }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } })}`,
      "data: [DONE]",
      "",
    ].join("\n");
    const fetchMock = vi.fn(async () => sseBody(sse));
    const p = provider(fetchMock as unknown as typeof fetch);

    const events = [];
    for await (const evt of p.stream(request())) events.push(evt);

    expect(events).toContainEqual({ type: "text", content: "Hel" });
    expect(events).toContainEqual({ type: "tool_call", id: "tc1", name: "read", args: { p: "x" } });
    expect(events).toContainEqual({ type: "usage", inputTokens: 3, outputTokens: 1 });
    expect(events).toContainEqual({ type: "finish", reason: "tool_calls" });
    expect(events[events.length - 1]).toEqual({ type: "done" });
  });

  it("throws UpstreamError when the streaming response is not ok", async () => {
    const fetchMock = vi.fn(async () => jsonBody({ error: { message: "nope" } }, 400));
    const p = provider(fetchMock as unknown as typeof fetch);

    await expect((async () => {
      for await (const _evt of p.stream(request())) { /* consume */ }
    })()).rejects.toMatchObject({ code: "ERR_UPSTREAM_400", retryable: false });
  });
});
