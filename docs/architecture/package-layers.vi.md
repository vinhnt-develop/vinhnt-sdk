---
title: "Các package"
description: "Nhóm package nền tảng và mở rộng của vinhnt-sdk"
lang: "vi"
type: "concept"
category: "Architecture"
sidebarPosition: 4
---

# Các package

Monorepo hiện có **18 package**. Bảng này chia theo vai trò để giúp chọn package; đây là phân nhóm hướng dẫn, không khẳng định mọi consumer phải cài trực tiếp tất cả package Core. Cài entry point bạn dùng và để package manager giải quyết dependency bắc cầu.

## Runtime nền tảng

| Package | Vai trò |
|---|---|
| `schema` | Hợp đồng, schema, event và ID dùng chung |
| `config` | Cấu hình, settings và credential resolution |
| `llm` | Interface/provider registry cho model |
| `tools` | Tool definition, registry và tool tích hợp |
| `sandbox` | Interface cùng host/process/container backend; app chọn scope |
| `guard` | Timeout, loop/circuit guards và redaction |
| `session` | Session state/store interfaces và run events |
| `permission` | Permission rules và approval contracts/store |
| `step-executor` | Model/tool execution và run loop |
| `core` | `AgentKernel`, orchestration, lifecycle và multi-agent helpers |
| `provider-openai-compatible` | Provider cho endpoint tương thích OpenAI Chat Completions |

Ví dụ tối thiểu: cài `@vinhnt-sdk/core`, `@vinhnt-sdk/tools`, `@vinhnt-sdk/session`, provider cần dùng và `zod`; `core` khai báo các package runtime cần thiết qua dependency.

## Packages mở rộng và hỗ trợ

| Package | Vai trò / lưu ý |
|---|---|
| `plugin` | Plugin registry, manifest và hooks |
| `knowledge` | Memory, context và skill primitives |
| `event` | Typed event bus và giao tiếp tách lớp |
| `mcp` | MCP client và tích hợp tool từ server |
| `trace` | Tracing, GenAI attributes, OTLP và cost tracking |
| `security` | Tương thích/deprecated utilities; ưu tiên `guard` |
| `lsp` | Tích hợp Language Server Protocol |
| `guardrails` | Input/output guardrail primitives; kiểm tra trạng thái package |
| `workflow` | Sequential/parallel/conditional workflow primitives |
| `test-utils` | Test helpers; không phải package runtime sản phẩm |
| `tools-browser` | Browser/computer-use và image-gen tools, driver do host inject |
| `durable-state` | Graph state/checkpoint/interrupt/resume; **beta**, storage bền cần adapter |

## Chọn cấu hình tích hợp

- Bắt đầu với `core`, `tools`, `session` và một provider.
- Thêm `permission`, `sandbox`, `guardrails` theo chính sách và threat model của host app.
- Thêm `mcp`, `knowledge`, `trace`, `workflow` khi sản phẩm cần các capability đó.
- Dùng `durable-state` khi cần graph checkpoint; chọn checkpointer bền nếu cần resume qua process restart.

`vinhnt-agent` và `vinhnt-webui` là sản phẩm tham chiếu cho cách lắp các package vào một service và client. Xem [Reference Product](/docs/examples/reference-product).

## Phát hành và trạng thái

Các package public được version/release theo cấu hình Changesets của monorepo. `package.json` từng package và changelog là nguồn trạng thái package; tài liệu tổng quan không thay thế kiểm tra version đã publish hoặc nhãn beta/deprecated hiện hành.
