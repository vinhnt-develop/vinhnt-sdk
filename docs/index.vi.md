---
title: vinhnt-sdk
description: SDK Agent AI cho TypeScript
lang: vi
type: concept
category: Getting Started
---

# Xây dựng agent AI với TypeScript

vinhnt-sdk là bộ thư viện TypeScript có thể kết hợp để xây dựng runtime agent AI. Sản phẩm tham chiếu là [`vinhnt-agent`](https://github.com/vinhnt-develop/vinhnt-agent) cùng giao diện [`vinhnt-webui`](https://github.com/vinhnt-develop/vinhnt-webui): hai dự án này minh họa cách tích hợp SDK thành một agent có API, lưu trữ và trải nghiệm người dùng hoàn chỉnh. Chúng là ứng dụng tiêu thụ SDK, không phải package bên trong SDK.

## vinhnt-sdk là gì?

vinhnt-sdk được thiết kế cho ứng dụng TypeScript cần tự làm chủ host, API và persistence. Các package cung cấp kernel, tool execution, permission, session, provider seam, MCP, guardrails, tracing và workflow. Agent và WebUI tham chiếu cho thấy các capability này được lắp vào một sản phẩm thực tế như thế nào.

### Các tính năng chính

- **Hệ thống Tool** - Định nghĩa và quản lý tool với schema type-safe và validation
- **Kiến trúc Plugin** - Mở rộng chức năng thông qua hệ thống plugin mạnh mẽ
- **Driven by Event** - Phản ứng đến các sự kiện lifecycle agent và sự kiện tùy chỉnh
- **Security-first** - Hệ thống permission tích hợp với phân loại risk-level
- **Observable** - Logging, metrics, và tracing toàn diện

## Sản phẩm tham chiếu: Agent + WebUI

`vinhnt-agent` là runtime/service NestJS sử dụng các package `@vinhnt-sdk/*`; nó kết nối kernel với tool, cấu hình, lưu trữ, MCP, permission, run lifecycle và API HTTP/WebSocket. `vinhnt-webui` là client riêng tiêu thụ API và event stream đó để hiển thị chat, trajectory, artifacts, settings và các thao tác HITL.

Đây là bằng chứng tích hợp và ví dụ kiến trúc, không phải tuyên bố rằng mọi tính năng demo đều được SDK tự cung cấp. Ví dụ, SQLite persistence và API thuộc agent app; UI và schema settings được sinh/tiêu thụ ở lớp ứng dụng. Xem [hướng dẫn sản phẩm tham chiếu](/docs/examples/reference-product) để biết ranh giới từng lớp.

## Cài đặt nhanh

```bash
pnpm add @vinhnt-sdk/core @vinhnt-sdk/tools @vinhnt-sdk/session @vinhnt-sdk/provider-openai-compatible zod
```

## Ví dụ 5 phút

```typescript
import { AgentKernel, defineTool } from '@vinhnt-sdk/core'
import { NullRunEventStore } from '@vinhnt-sdk/session'
import { OpenAICompatibleProvider } from '@vinhnt-sdk/provider-openai-compatible'
import { z } from 'zod'

const calculator = defineTool({
  name: 'calculator',
  description: 'Thực hiện tính toán cơ bản',
  risk: 'read',
  input: z.object({ expression: z.string().describe('Biểu thức toán học') }),
  async execute({ expression }) {
    return eval(expression)
  },
})

const kernel = new AgentKernel({
  model: new OpenAICompatibleProvider({
    baseUrl: 'https://api.openai.com/v1',
    apiKey: process.env.OPENAI_API_KEY!,
    defaultModel: 'gpt-4o-mini',
  }),
  store: new NullRunEventStore(),
  tools: [calculator.toDefinition()],
})

const handle = kernel.run('Tính 15 * 23', {
  requestId: 'req-1',
  traceId: 'trace-1',
  actorId: 'user-1',
  tenantId: 'default',
})
await handle.completed
```

## Bước tiếp theo

- [Bắt đầu](/docs/getting-started) - Thiết lập môi trường phát triển
- [Kiến trúc](/docs/architecture) - Hiểu thiết kế của SDK
- [Tham chiếu API](/docs/api) - Khám phá API hoàn chỉnh
- [Ví dụ](/docs/examples) - Xem các mẫu sử dụng thực tế
- [Sản phẩm tham chiếu](/docs/examples/reference-product) - Xem `vinhnt-agent` và `vinhnt-webui` tích hợp SDK như thế nào

## Cộng đồng

Tham gia cộng đồng các nhà phát triển đang xây dựng thế hệ tiếp theo của agent AI. Báo lỗi, yêu cầu tính năng, và chia sẻ dự án của bạn trên GitHub.
