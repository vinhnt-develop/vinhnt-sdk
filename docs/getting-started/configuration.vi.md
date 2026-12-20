---
title: "Configuration"
description: "Cấu hình environment, credentials và kernel settings"
lang: "vi"
type: "reference"
category: "Getting Started"
sidebarPosition: 3
sidebarLabel: "Configuration"
tags: [config, env, credentials]
lastUpdated: "2026-08-26"
---

# Configuration

## Biến Môi Trường

Tạo file `.env` trong root project:

```bash
# OpenAI
OPENAI_API_KEY=sk-your-key-here

# DeepSeek
DEEPSEEK_API_KEY=sk-your-key-here

# Anthropic (qua OpenAI-compatible endpoint)
ANTHROPIC_API_KEY=sk-ant-your-key-here

# Ollama (local, không cần key)
# OLLAMA_BASE_URL=http://localhost:11434
```

**KHÔNG commit `.env` lên git.** Thêm vào `.gitignore`:

```bash
echo ".env" >> .gitignore
```

## Kernel Configuration

`AgentKernelConfig` kiểm soát hành vi agent:

```typescript
import { AgentKernel } from "@vinhnt-sdk/core";
import { NullRunEventStore } from "@vinhnt-sdk/session";
import { OpenAICompatibleProvider } from "@vinhnt-sdk/provider-openai-compatible";

const model = new OpenAICompatibleProvider({
  baseUrl: "https://api.openai.com/v1",
  apiKey: process.env.OPENAI_API_KEY!,
  defaultModel: "gpt-4o-mini",
});

const kernel = new AgentKernel({
  // Bắt buộc
  model,                    // LLM provider
  store: new NullRunEventStore(),  // Event store

  // Tùy chọn - Hành vi agent
  maxSteps: 30,             // Số LLM calls tối đa mỗi run (mặc định: 30)
  maxTokens: 4096,          // Số tokens tối đa mỗi response (mặc định: 4096)
  maxToolCallsPerStep: 10,  // Số tool calls tối đa mỗi step (mặc định: 10)
  stepTimeout: 120000,      // Timeout mỗi step tính bằng ms (mặc định: 120000)

  // Tùy chọn - Tự sửa lỗi
  selfCorrectOnFailure: false,  // Tự retry khi tool fail
  maxSelfCorrectAttempts: 3,    // Số lần retry tối đa

  // Tùy chọn - Sub-agents
  maxSubAgentDepth: 3,      // Độ sâu nesting tối đa cho sub-agents

  // Tùy chọn - Permission
  permissions: {
    autoApprovalEnabled: false,
    externalDirectoryAccess: false,
  },

  // Tùy chọn - Sandbox
  sandbox: {
    mode: "host",           // "host" | "process" | "container"
  },
});
```

## Provider Options

### OpenAI

```typescript
const model = new OpenAICompatibleProvider({
  baseUrl: "https://api.openai.com/v1",
  apiKey: process.env.OPENAI_API_KEY!,
  defaultModel: "gpt-4o-mini",
  contextLimit: 128000,
  timeoutMs: 120000,
});
```

### DeepSeek

```typescript
const model = new OpenAICompatibleProvider({
  baseUrl: "https://api.deepseek.com/v1",
  apiKey: process.env.DEEPSEEK_API_KEY!,
  defaultModel: "deepseek-chat",
  contextLimit: 64000,
});
```

### Ollama (Local)

```typescript
const model = new OpenAICompatibleProvider({
  baseUrl: "http://localhost:11434/v1",
  defaultModel: "llama3",
  contextLimit: 8192,
});
```

### Anthropic (qua OpenAI-compatible)

```typescript
const model = new OpenAICompatibleProvider({
  baseUrl: "https://api.anthropic.com/v1",
  apiKey: process.env.ANTHROPIC_API_KEY!,
  defaultModel: "claude-3-5-sonnet-20241022",
  contextLimit: 200000,
  headers: {
    "anthropic-version": "2023-06-01",
  },
});
```

## Cấu hình provider tổng quát

Package cung cấp provider OpenAI-compatible và factory preset có thể cấu hình. Preset riêng cho từng nhà cung cấp thuộc lớp ứng dụng.

```typescript
import { createProviderFromPreset } from "@vinhnt-sdk/provider-openai-compatible";

const model = createProviderFromPreset({
  name: process.env.MODEL_PROVIDER!,
  baseUrl: process.env.MODEL_BASE_URL!,
  defaultModel: process.env.MODEL_NAME!,
  contextLimit: Number(process.env.MODEL_CONTEXT_LIMIT ?? 32000),
  capabilities: { streaming: true, toolCalling: true },
}, { apiKey: process.env.MODEL_API_KEY });
```

## Permission Rules

Kiểm soát những gì tool có thể làm:

```typescript
const kernel = new AgentKernel({
  model,
  store: new NullRunEventStore(),
  permissions: {
    // Tự approve tất cả read operations
    permissionRiskDefaults: {
      read: "allow",
      write: "ask",
      destructive: "deny",
    },

    // Global rules cho cụ thể tools
    globalPermissionRules: {
      "shell": "ask",        // Luôn hỏi cho shell commands
      "git": "allow",        // Cho phép tất cả git operations
    },

    // Top-level categories
    topLevelPermissionRules: {
      allow: ["read_file", "list_directory"],
      deny: ["delete_file"],
      ask: ["execute_command"],
    },
  },
});
```

## Circuit Breaker

Bảo vệ chống cascading failures:

```typescript
const kernel = new AgentKernel({
  model,
  store: new NullRunEventStore(),
  circuitBreakerOptions: {
    failureThreshold: 5,      // Mở sau 5 lần fail
    resetTimeoutMs: 60000,    // Thử lại sau 60s
    successThreshold: 3,      // Đóng sau 3 lần thành công
  },
});
```

## Multi-Model Routing

Fallback sang model khác khi primary fail:

```typescript
const kernel = new AgentKernel({
  model: fastModel,           // Model mặc định
  store: new NullRunEventStore(),
  modelRouting: {
    failoverModels: ["gpt-4o"],  // Fallback nếu primary fail
  },
});
```

## Bước Tiếp Theo

- [Hello World](/getting-started/hello-world) — Xây dựng agent đầu tiên
- [Creating Tools](/guides/creating-tools) — Xây dựng tool tùy chỉnh
- [Tool Permissions](/guides/tool-permissions) — Kiểm soát permission chi tiết
