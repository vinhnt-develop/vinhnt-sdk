# Review production và đối chiếu agent SDK — 2026-11-28

## Kết luận điều hành

**Chưa có bằng chứng để tái cấu trúc hoặc tách lại package của `vinhnt-sdk`.** SDK hiện là bộ thư viện agent tổng quát, có 23 package, chia thành capability packages và dependency graph theo lớp. Các repo đối chiếu giải quyết những lớp khác nhau; sao chép nguyên harness của một coding agent sẽ làm SDK mất tính tổng quát.

**Đã sửa một lỗi quan sát request/response trong package OpenAI-compatible:** trace response của SSE có thể hoàn tất sau khi stream đã báo xong. Các hook wire giờ nhận callback đồng bộ hoặc bất đồng bộ; provider đợi callback trước khi hoàn tất request/stream, vẫn cô lập lỗi callback khỏi model call. Hình dạng HTTP request, OpenAI body, metadata truyền cho model, và adapter Google không đổi.

**Review và release gates qua:** SDK full test 36/36 task (1,097 core tests), typecheck 38/38 task, build 23/23 package, lint/docs/exports/hygiene/version-sync qua. Bản `0.26.5` đã publish đủ 21 package npm theo fixed-group policy. Agent đã cài cả 20 package SDK trực tiếp ở `0.26.5`; `tsc --noEmit -p tsconfig.build.json`, build và 42 test của ProviderFactory/Google adapter đều qua. Chưa chạy integration test toàn tuyến SDK → `vinhnt-agent` → API → WebUI trong lượt này, nên đây là trạng thái sẵn sàng để bạn test trên WebUI, chưa phải xác nhận end-to-end.

**Một quyết định cần chủ dự án chốt trước khi gọi telemetry là production-grade:** hiện `llm.request` lưu nguyên nội dung messages/tools vào event store, và agent lưu wire body vào SQLite; biến `LLM_LOG_WIRE_BODIES` chỉ giới hạn log debug, không giới hạn các event đã persist. Điều này phù hợp với mong muốn kiểm tra đầy đủ request trong môi trường dev, nhưng có thể lưu prompt, dữ liệu người dùng, tool arguments/results lâu dài ở production. Không tự đổi mặc định vì sẽ thay đổi điều bạn đang muốn xem trong Trajectory.

## Phạm vi và cách review

- Đọc các package manifest, public exports, tài liệu kiến trúc/API và thay đổi liên quan đến LLM telemetry, finish reason, request assembly, provider adapter, durable event store và trajectory mapping.
- Đối chiếu trách nhiệm SDK với `vinhnt-agent` và `vinhnt-webui`: provider-specific Google là adapter trong agent; SDK provider chuẩn hóa theo OpenAI-compatible contract.
- Chạy quality gates của SDK; đọc tài liệu/nguồn chính thức của OpenAI Agents SDK, Codex SDK, Claude Agent SDK, Cursor SDK, OpenCode, LangGraph và DeepSeek Harness.
- Không thay đổi định dạng request, không đổi database schema, không thực hiện tái cấu trúc lớn. Sau khi SDK gates qua, publish theo `patch 0.26.5` và đồng bộ agent dependency/lockfile.

### Giới hạn bằng chứng

Các repo đã có nhiều thay đổi chưa commit từ những lượt trước khi review bắt đầu (SDK khoảng 134 file modified/untracked). Không thể quy toàn bộ diff hiện tại cho lượt review này; mục “Đã sửa trong phiên” liệt kê phần thay đổi cụ thể. Sau khi chuyển fixed package group sang `0.26.5`, đã chạy lại full test, typecheck, build, lint và docs gates trên chính version đó.

## SDK hiện tại

### Vai trò và package topology

SDK là bộ thư viện TypeScript để dựng agent runtime, không phải một sản phẩm coding agent có UI/harness riêng. Workspace có 23 package: 21 package publishable và 2 package nội bộ (`security`, `test-utils`). Các capability hiện có:

| Lớp/capability | Package | Trách nhiệm chính |
|---|---|---|
| Hợp đồng và cấu hình | `schema`, `config` | Types, event contracts, branded IDs, settings và credential resolution |
| Runtime và điều phối | `core`, `step-executor`, `workflow`, `durable-state` | Agent kernel/run loop, thực thi bước/tool, orchestration và checkpoint/interrupt/resume |
| Model | `llm`, `provider-openai-compatible` | Model caller, registry/adapters và provider dùng OpenAI-compatible request contract |
| Tooling và kiểm soát | `tools`, `tools-browser`, `sandbox`, `permission`, `guard`, `guardrails` | Tool contracts/implementation, sandbox, permission, circuit/loop guards và input/output guardrails |
| State và quan sát | `session`, `event`, `trace`, `knowledge` | Session/event persistence interfaces, event bus, traces/costs, context/memory/skills |
| Extension và interop | `plugin`, `mcp`, `lsp` | Plugin lifecycle, Model Context Protocol và Language Server Protocol |
| Nội bộ | `security`, `test-utils` | Security helpers và reusable test fakes/utilities; không publish |

`vinhnt-agent` đóng vai trò host/application: cấu hình provider, inject store, nối adapter Google, lưu event và dựng API/trajectory. `vinhnt-webui` render dữ liệu từ API. Việc SDK không tự mở SQLite hay phụ thuộc giao diện Trajectory là boundary hợp lý cho library.

### Đường đi của một model attempt

1. `ModelCaller` tạo `attemptId`, phase và run correlation, áp dụng plugin hook, rồi clamp token budget.
2. SDK append event `llm.request` gồm model/provider, tham số generation, token budget, prompt snapshot (messages/tools) và thông tin agent/selection nếu có.
3. `ModelProvider` gửi request. Với package OpenAI-compatible, `onWireRequest` nhận URL và body JSON cuối cùng ngay trước từng HTTP attempt/retry; `callMetadata` không được serialize thành field gửi tới provider.
4. `onWireResponse` nhận response lỗi retry và response cuối. Streaming trả raw SSE body sau khi đọc xong bản clone.
5. SDK append `llm.response`/failure, token usage, cost và các tool/run events. Host quyết định cách lưu event; agent hiện lưu ở `run_events` SQLite.
6. Agent trajectory service liên kết request/response bằng `attemptId`, rồi WebUI hiển thị attempt, thời gian, outcome và phần provider wire.

Luồng Google dùng `GoogleModelProvider` ở `vinhnt-agent`, tự dịch model request thành `contents`, `systemInstruction`, `generationConfig`, `tools` và ánh xạ response. Không sửa chuẩn Google trong SDK.

## Phát hiện

### Đã xử lý

| Mức | Phát hiện | Trạng thái |
|---|---|---|
| P1 cho tính đầy đủ của trace | OpenAI-compatible provider đọc SSE clone ở nền nhưng không đợi wire response callback. Stream/run có thể hoàn tất trong khi event wire cuối còn đang được tạo hoặc persist. Callback API cũng chưa mô tả hỗ trợ logger bất đồng bộ. | Đã sửa và thêm regression test. |

### Còn tồn tại / cần chốt hướng xử lý

| Mức | Phát hiện | Ảnh hưởng và đề xuất |
|---|---|---|
| P1 — dữ liệu production | `ModelCaller` append đầy đủ messages và tool definitions vào `llm.request`; agent append raw provider request/response vào SQLite. `captureRawWireBodies()` chỉ làm log debug chi tiết hơn/ẩn bớt, không áp dụng khi persist `llm.wire.*`. | Có thể lưu system prompt, dữ liệu người dùng, file/path và tool inputs/outputs. Nên có capture policy rõ ràng: metadata-only / redacted snapshot / full raw, thời hạn lưu, quyền xem và thao tác xóa. Thay đổi default phải được bạn duyệt vì ảnh hưởng trực tiếp độ chi tiết Trajectory và dữ liệu lịch sử. |
| P1 — hợp đồng cross-layer | `llm.wire.request`/`llm.wire.response` hiện là event riêng của agent, dùng cast sang `RunEvent`; chúng không thuộc discriminated union/schema public của SDK. | Không cản app hiện tại, nhưng tool developer không có contract runtime-validated đồng nhất cho provider diagnostics. Đề xuất API event additive, có `attemptId`, phase, network retry index, timestamp/status/duration, raw body policy; phải review API/reference và compatibility trước khi triển khai. |
| P1 — release readiness | Trước release, agent resolve `provider-openai-compatible@0.26.4` và `schema/tools@0.26.3` do overrides; declaration npm 0.26.4 thiếu `onWireResponse`. | Đã bump patch `0.26.4 → 0.26.5`, publish 21 package theo fixed group, cập nhật agent pins/overrides/lockfile. Agent typecheck/build và 42 test adapter qua. E2E WebUI vẫn chờ test người dùng. |
| P2 — độ tin cậy của tài liệu | `AGENTS.md` trong workspace vẫn mô tả status `0.22.0`/20 package công khai trong khi manifest/lint xác nhận 21 package publishable ở `0.26.5`. File này bị git-ignore nên không phải developer reference được phát hành. | Cần đồng bộ local instructions hoặc chuyển thông tin chuẩn vào docs tracked/CI-generated metadata. README hiện có phần mô tả reference product nhưng chưa thay thế status/package governance trong AGENTS. |
| P2 — lỗi có thể bị che | Diagnostic callback được cố tình cô lập lỗi để không phá model call. Agent log warning khi DB append reject; ở provider interface caller không nhận được trạng thái persist. | Đúng cho robustness inference, nhưng observability nên phân biệt “wire captured”, “capture failed” và “not enabled”. Không nên đổi failure telemetry thành failure của model run. |

Không thấy bằng chứng trong review này cho thấy cần gộp/tách packages hoặc thay SDK thành graph framework. Việc tiếp tục mở thêm package cho từng adapter/trace concern nên dựa trên người dùng thực tế, bundle/dependency pain và test isolation; hiện Google adapter là application integration nên giữ ở agent là phù hợp.

## Đã sửa trong phiên

1. Mở rộng kiểu callback `onWireRequest` và `onWireResponse` của `@vinhnt-sdk/provider-openai-compatible` để chấp nhận `void | Promise<void>`.
2. Đợi request diagnostics trước từng lần fetch, đợi response diagnostics cho HTTP/error/retry, và đợi callback đọc raw SSE clone trước khi stream kết thúc hoặc bị consumer hủy.
3. Giữ nguyên quy tắc diagnostic failure không được làm hỏng model call.
4. Thêm test xác nhận provider không kết thúc stream trước khi callback persist bất đồng bộ hoàn thành.
5. Cập nhật tài liệu provider tiếng Việt/Anh và regenerate dữ liệu API reference.
6. Sửa fixture test ở `vinhnt-agent`: mock dependency `SqliteRunEventStore` mới được inject vào `ProviderFactory`.

### API và tương thích ngược

- Public API thay đổi **additive** ở return type của hai callback: từ callback chỉ sync sang sync hoặc async. Callback sync đang dùng vẫn hợp lệ; callback mới có thể `await` persistence.
- Không đổi `ModelRequest`, cấu trúc JSON OpenAI, headers, auth, retry policy, database row schema, tên event hay adapter Google.
- Có hai thay đổi hành vi cần lưu ý với consumer: `FileReadTracker` dùng `ToolExecutionError` cho lỗi precondition thay vì `ToolPermissionDenied` để lỗi này đi vào self-correction; durable-state bỏ các thuộc tính `output`/`interrupt` khi giá trị không xác định thay vì tạo key có giá trị `undefined`. Consumer bắt exception theo class hoặc kiểm tra key bằng `in` nên rà lại.
- Nếu host callback persist chậm, provider sẽ đợi callback trước khi gửi/hoàn tất response. Đây là chi phí latency có chủ đích để không báo stream hoàn tất trước khi diagnostic sink xong. Lỗi callback bị swallow để giữ model behavior.
- Không phát hiện migration DB bắt buộc cho thay đổi này.

## Quality gates

| Lệnh | Kết quả |
|---|---|
| `pnpm test` | Qua sau versioning: 36/36 Turbo test task, không dùng cache; SDK core 1,097 tests pass |
| `pnpm typecheck` | Qua trên SDK `0.26.5`: 38/38 Turbo task và test project |
| `pnpm build` | Qua trên SDK `0.26.5`: 23/23 package |
| `pnpm lint` | Qua: 23/23 package; dead export 0/1,269, hygiene OK, version sync 21 package `0.26.5` |
| `pnpm docs:check` | Qua: docs-vs-exports 139/139 |
| `npm pack --dry-run --json` provider/schema | Qua; tarball provider có declarations `onWireRequest` và `onWireResponse` kiểu sync/async |
| `pnpm changeset publish` | Publish thành công 21/21 package ở `0.26.5`; package provider được registry resolve sau khi npm hoàn tất kiểm tra publish |
| Agent `pnpm exec tsc --noEmit -p tsconfig.build.json` | Qua với các package SDK `0.26.5` |
| Agent ProviderFactory/Google adapter Jest | Qua: 2 suite, 42 tests |
| Agent `pnpm build` | Qua (`nest build`) |
| `git diff --check` trên các file sửa trong phiên | Qua |

Lint vẫn hiện warning unused-variable/import ở nhiều package; command không fail. Một lần `pnpm changeset publish` báo đã upload trong khi một số version chưa đọc được ngay từ registry; đây là thời gian npm kiểm tra/phân phối publish. Đợi registry resolve được packages rồi agent mới cài đủ `0.26.5`; không bump lại version.

## Đối chiếu agent SDK / harness

Đây là so sánh theo mục đích và ranh giới sản phẩm, không phải bảng xếp hạng tính năng. OpenAI Agents SDK và LangGraph thiên về runtime/framework; Codex, Claude Code, Cursor và OpenCode là coding-agent harness/sản phẩm; DeepSeek Harness là dự án harness mã nguồn mở có session log/event architecture.

| Dự án | Mô hình/tầng | Quan sát hữu ích cho vinhnt-sdk | Không nên sao chép nguyên trạng |
|---|---|---|---|
| OpenAI Agents SDK (JS) | Runtime agent native, tracing và exporters | Trace mặc định có hierarchy Task → Agent → Turn → generation/tool/guardrail/handoff; có bật/tắt dữ liệu nhạy cảm riêng. Dùng làm chuẩn cho span hierarchy và privacy control. | Mặc định exporter/trace conventions gắn với OpenAI product. vinhnt-sdk cần giữ model contract OpenAI-compatible nhưng provider-agnostic về telemetry sink. |
| Codex TypeScript SDK / app-server | SDK bọc CLI qua JSONL; app-server là giao thức app để tạo thread/turn, stream event, approval | Rõ tầng tích hợp theo use case; event stream, approval, resume và CLI/process boundary được công bố. | Đây là harness coding agent đầy đủ. vinhnt-sdk hướng tới thư viện runtime nhúng vào host; không cần biến thành binary/CLI-first. |
| Claude Agent SDK | Claude Code agent loop chạy qua CLI subprocess, có sessions/tools/hooks/permissions/OTel | Phân định chính xác Client SDK gọi model với Agent SDK chạy cả loop; OTel spans + prompt/tool logs có opt-in; session resume và tool lifecycle rõ. | Phụ thuộc Claude Code CLI/model product; không phải neutral library. |
| Cursor SDK | Agent API thống nhất local/cloud, typed run stream và state | `requestId` liên kết run với backend logs; stream có event envelope, model/status/usage/cancel/steer; tài liệu nhấn rõ dữ liệu tool call không ổn định. | Dịch vụ Cursor hosted/runtime và billing là product assumptions; không hợp với SDK local-first/host-neutral. |
| OpenCode | Coding agent server/API với phiên bản event rất rộng | Có event lifecycle chi tiết cho execution, step, text/reasoning, tool, retry, compaction, permission và session; tham khảo khi thiết kế projection Trajectory/UI. | Surface event lớn, product-driven, còn event experimental; không nên đưa toàn bộ vào core SDK contracts. |
| DeepSeek Harness | Coding harness package ecosystem, append-only session log | Pattern đáng học nhất cho auditability: typed append-only session events, history là projection, phân biệt assistant message thành công với assistant attempt thất bại/retry/cancel; persistence backend là capability seam. | Repo còn thay đổi nhanh và xử lý coding agent-specific raw stream. Có thể lấy nguyên tắc, không cần adopt package topology/harness behavior. |
| LangGraph | Graph/state-machine orchestration + checkpointer | Node-level checkpoint, retry policy, interrupt/resume, per-step visibility; granular failure recovery và replay là mô hình tham chiếu cho durable workflows. | Ép toàn bộ vinhnt runtime thành graph sẽ thay đổi mental model/API đáng kể; chỉ dùng durable-state cho workflow nào cần graph/checkpoint. |

### Áp dụng vào SDK

1. **Giữ package boundaries hiện tại**, không thực hiện rearchitecture trước khi có số liệu từ integration thực.
2. Tiếp tục attempt-level observability; bảo đảm trace hierarchy có run → turn/step → model attempt → wire retry → tool lifecycle.
3. Đưa policy về raw prompt capture vào cấu hình có tên rõ ràng thay vì phụ thuộc một biến môi trường log debug. Không mặc định hiển thị hay giữ nội dung nhạy cảm khi chưa chốt với chủ SDK.
4. Nếu chuẩn hóa `llm.wire.*` thành SDK event, dùng event additive, typed và versioned; response/error events phải nói rõ source raw vs normalized, retries, timestamps và redaction.
5. Thêm một smoke test dùng fake model/provider và một integration test có provider adapter thực trong agent repo; kiểm chứng “composer setting → ModelRequest → wire body → persisted event → trajectory projection → UI”. Test trên server provider thật vẫn là bước test release riêng.
6. Tạo tài liệu “request lifecycle & trace contract” làm nguồn chuẩn: schema của event, dữ liệu được lưu, nguồn timestamp/duration, privacy modes, thứ tự retry và retention.

## Đánh giá mức độ production

| Khía cạnh | Đánh giá | Bằng chứng/điều kiện |
|---|---:|---|
| Kiến trúc package | 4/5 | 23 package, 21 publishable, dependency/lint gates đạt; không thấy lý do tái cấu trúc lớn |
| Runtime/error semantics | 4/5 | Regression suite lớn; request attempt và malformed finish handling có tests; cần xác minh end-to-end agent/API/WebUI |
| Provider observability | 3/5 | Request snapshot, exact OpenAI wire callbacks, Google wire adapter và correlation hiện diện; async race vừa được vá; wire events chưa thành SDK typed event contract |
| Privacy/retention | 2/5 | Prompt/tools/raw wire bodies được persist; policy/retention/access control chưa được chứng minh rõ trong scope |
| Tài liệu học SDK | 3/5 | Có README, architecture, generated API EN/VI; AGENTS/status cũ và request lifecycle/privacy contract cần chuẩn hóa |
| Release readiness | 4/5 | 21 package `0.26.5` đã publish; agent package set/lockfile đồng bộ, typecheck/build và adapter tests qua; còn thiếu E2E API/WebUI |

## Quyết định cần chủ dự án duyệt

Chưa cần duyệt tái cấu trúc package vì review không tìm thấy cơ sở đủ mạnh. Trước khi đưa telemetry này thành mặc định production, cần chọn chính sách raw body:

1. **Giữ đầy đủ theo mặc định** như hiện tại: thuận tiện xem prompt/wire trong Trajectory; host phải giới hạn quyền truy cập, bảo vệ DB và đặt retention.
2. **Summary/redacted mặc định, raw opt-in theo run/workspace**: an toàn hơn cho dữ liệu thật; cần thêm setting UI/API, policy và tests.

Sau lựa chọn đó mới nên chuẩn hóa typed wire events nếu bạn muốn SDK contract áp dụng được cho các host/adapter khác. Việc này là API additive nhưng thay đổi event schemas/reference và cần version/changelog; không đưa vào release `0.26.5`.
