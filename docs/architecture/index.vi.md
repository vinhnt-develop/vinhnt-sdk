---
title: Kiến trúc
description: Kiến trúc hiện tại của vinhnt-sdk và ranh giới với ứng dụng tham chiếu
lang: vi
type: concept
category: Architecture
sidebarPosition: 1
---

# Kiến trúc

`vinhnt-sdk` là thư viện runtime agent cho TypeScript. Nó cung cấp capability và hợp đồng; ứng dụng tiêu thụ quyết định cách host agent, lưu trạng thái, cung cấp API và xây UI. [vinhnt-agent](https://github.com/vinhnt-develop/vinhnt-agent) và [vinhnt-webui](https://github.com/vinhnt-develop/vinhnt-webui) là sản phẩm tham chiếu minh họa ranh giới này.

## Mô hình theo lớp

```mermaid
flowchart LR
  APP["Ứng dụng host\nAPI · auth · persistence · policy"] --> CORE["@vinhnt-sdk/core\nAgentKernel · run lifecycle"]
  CORE --> EXEC["step-executor\nModel/tool dispatch · guards"]
  EXEC --> CONTRACTS["schema · llm · tools\ncontracts and tool definitions"]
  EXEC --> PERM["permission · guardrails · sandbox"]
  CORE --> SESSION["session · event"]
  CORE --> OBS["trace"]
  CORE --> EXT["MCP · plugin · knowledge\nworkflow · durable-state · LSP"]
  APP --> UI["Client / UI"]
```

Sơ đồ mô tả capability và hướng tích hợp ở mức khái niệm, không phải đồ thị dependency chính xác của từng package. Xem [dependency graph](/docs/architecture/dependency-graph) để tra quan hệ package.

## Trách nhiệm của SDK

- **Kernel và thực thi:** `core` điều phối run; `step-executor` xử lý vòng lặp, model calls, tool dispatch, permission checks và sự kiện run.
- **Hợp đồng và tích hợp:** `schema`, `llm`, `tools` và provider packages định nghĩa type/schema cùng seam để host cung cấp model và tool.
- **Kiểm soát:** `permission`, `guard`, `guardrails` và `sandbox` cung cấp các primitive có thể cấu hình. Ứng dụng vẫn phải chọn policy và backend phù hợp.
- **Trạng thái và quan sát:** `session`, `event`, `trace` cung cấp interface/event/tracing; ứng dụng chọn lưu trữ và exporter.
- **Mở rộng:** `mcp`, `plugin`, `knowledge`, `workflow`, `tools-browser`, `lsp` và `durable-state` bổ sung khả năng tùy nhu cầu. Một số package có trạng thái beta hoặc deprecated; kiểm tra README package trước khi chọn.

## Trách nhiệm của ứng dụng host

SDK không tự tạo sản phẩm chạy được. Host app chịu trách nhiệm ghép các package cần dùng, cấp credentials/model/storage, cung cấp auth/tenant context, API và persistence adapter, hiển thị các event cần cho người dùng, cũng như cấu hình sandbox/permission.

Trong sản phẩm tham chiếu, `vinhnt-agent` làm runtime NestJS và persistence/API; `vinhnt-webui` tiêu thụ HTTP/WebSocket, hiển thị trajectory và HITL. Xem [hướng dẫn sản phẩm tham chiếu](/docs/examples/reference-product).

## Quy tắc thiết kế

1. Inject model, storage và policy qua interface/config; không buộc app dùng một nhà cung cấp hoặc persistence cụ thể.
2. Giữ wire schema cho model tách khỏi metadata runtime/tool provenance.
3. Dùng event/schema có kiểu để app có thể lưu, truyền và render lifecycle.
4. Xem sandbox như một backend cần được lựa chọn và cấu hình; abstraction không tự chứng minh mức cô lập.
5. Xem `durable-state` là package beta độc lập với session runtime hiện có; cần checkpointer bền do app hoặc adapter cung cấp để tồn tại qua restart.

## Tài liệu liên quan

- [Package layers](/docs/architecture/package-layers)
- [Dependency graph](/docs/architecture/dependency-graph)
- [Design patterns](/docs/architecture/design-patterns)
- [Reference product: Agent + WebUI](/docs/examples/reference-product)
