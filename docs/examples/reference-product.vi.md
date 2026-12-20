---
title: "Sản phẩm tham chiếu: Agent + WebUI"
description: "Cách vinhnt-agent và vinhnt-webui tích hợp vinhnt-sdk thành một sản phẩm agent"
lang: "vi"
type: "example"
category: "Examples"
sidebarPosition: 7
---

# Sản phẩm tham chiếu: Agent + WebUI

`vinhnt-agent` và `vinhnt-webui` là hai ứng dụng riêng dùng để chứng minh cách lấy `@vinhnt-sdk/*` làm nền tảng xây một sản phẩm agent. Chúng không nằm trong monorepo SDK và không phải dependency bắt buộc để dùng SDK.

## Ranh giới kiến trúc

```mermaid
flowchart LR
    SDK["vinhnt-sdk\nKernel · tools · permission · session · events"]
    AGENT["vinhnt-agent\nNestJS host · persistence · HTTP / WebSocket"]
    UI["vinhnt-webui\nChat · trajectory · artifacts · HITL UX"]
    MODEL["LLM provider / MCP servers"]
    MODEL --> AGENT
    SDK --> AGENT
    AGENT --> UI
```

| Tầng | Repo | Trách nhiệm |
|---|---|---|
| Thư viện | [`vinhnt-sdk`](https://github.com/vinhnt-develop/vinhnt-sdk) | Hợp đồng và capability tái sử dụng: `AgentKernel`, model/tool interfaces, tool execution, permission, run events, guardrails, tracing, MCP và workflow primitives. |
| Runtime sản phẩm | [`vinhnt-agent`](https://github.com/vinhnt-develop/vinhnt-agent) | Lắp SDK vào NestJS service; cung cấp cấu hình, kết nối provider/tools, SQLite persistence, API HTTP/WebSocket, workspace và tích hợp các capability vào vòng đời run. |
| Client sản phẩm | [`vinhnt-webui`](https://github.com/vinhnt-develop/vinhnt-webui) | Tiêu thụ API/event stream để dựng chat, session/workspace UI, trajectory, artifact và các màn hình phê duyệt/yêu cầu người dùng. |

## Ví dụ capability đi qua các lớp

| Năng lực | SDK cung cấp | Agent app chịu trách nhiệm | WebUI thể hiện |
|---|---|---|---|
| Agent run và tool execution | `core`, `step-executor`, `tools`, model contracts | Tạo/cấu hình kernel, đăng ký tool, cung cấp runtime context, chạy run qua HTTP/WS | Chat stream, tool/result rows và trajectory |
| Permission và HITL | Permission rules, approval contracts, blocked-on-user/run events | Lưu pending request, expose approval/reply/resume API, khôi phục trạng thái ở runtime | Permission/question/elicitation/plan surfaces và trạng thái đang chờ người dùng |
| Session và lịch sử | Session interfaces, event/schema contracts | SQLite repositories, run/session lifecycle, API để đọc và tiếp tục phiên | Chọn workspace/session, nạp lịch sử và marker của pipeline |
| MCP và cài đặt | MCP client/config contracts cùng tool governance primitives | Lưu cấu hình server, kết nối/ngắt kết nối và đưa MCP tools vào kernel | Form cấu hình MCP và trạng thái kết nối/governance |
| Guardrails và observability | Guard/guardrails, trace spans, GenAI attributes, OTLP exporter | Chọn policy/runtime settings, nối trace/events với persistence và API vận hành | Hiển thị trạng thái hoặc trajectory thích hợp với người dùng |

Các chi tiết adapter, API route, schema DB và giao diện thuộc ứng dụng. Một consumer khác có thể thay NestJS, SQLite, Socket.IO hoặc WebUI mà vẫn sử dụng các hợp đồng/capability SDK tương ứng.

## Điểm bắt đầu đọc mã nguồn

- Agent wiring kernel và run lifecycle: [`agent.service.ts`](https://github.com/vinhnt-develop/vinhnt-agent/blob/main/src/modules/agent/services/agent.service.ts)
- Provider adapter factory: [`provider-factory.ts`](https://github.com/vinhnt-develop/vinhnt-agent/blob/main/src/infrastructure/model/provider-factory.ts)
- Lưu pending HITL: [`hitl-request.repository.ts`](https://github.com/vinhnt-develop/vinhnt-agent/blob/main/src/modules/agent/repositories/hitl-request.repository.ts)
- WebSocket stream/session event consumer: [`use-agent-stream.ts`](https://github.com/vinhnt-develop/vinhnt-webui/blob/main/src/features/session/hooks/use-agent-stream.ts)
- Pipeline history/trajectory consumer: [`use-pipeline-history.ts`](https://github.com/vinhnt-develop/vinhnt-webui/blob/main/src/features/session/hooks/use-pipeline-history.ts)
- Settings schema được sinh từ agent: [`agent-settings.schema.generated.ts`](https://github.com/vinhnt-develop/vinhnt-webui/blob/main/src/features/settings/schemas/agent-settings.schema.generated.ts)

## Tình trạng và cách dùng tài liệu

Nội dung này phản ánh cấu trúc workspace được xem ngày **27-11-2026**. Các repo là **reference product đang phát triển**, không phải bộ benchmark độc lập chứng minh mọi package đều production-ready. Tài liệu status trong workspace có ngày cập nhật riêng; khi cần số liệu kiểm thử hoặc trạng thái release, hãy xem trạng thái hiện tại trong từng repo và version đã publish thay vì suy ra từ ví dụ này.

Để bắt đầu dùng SDK độc lập, xem [Quick Start](/docs/getting-started/quickstart). Để tìm tích hợp web/service mẫu, xem [Full Stack](/docs/examples/full-stack) và mã nguồn của hai repo tham chiếu ở trên.
