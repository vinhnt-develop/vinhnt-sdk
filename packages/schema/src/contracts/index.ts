// ───────────────────────────────────────────────
// Core contracts — branded ids, run events, errors, API transport schemas.
// These are the identity + event-sourcing primitives
// the whole system depends on.
// ───────────────────────────────────────────────

export type {
  BrandedId, RunId, SessionId, AgentId, ToolCallId, MessageId, TraceId, RequestId, WorkspaceId, EnvironmentId, FilePatchId, ModelId,
} from "./branded.js";
export {
  isAgentId, isRunId, isSessionId, isMessageId, isToolCallId,
  isTraceId, isRequestId, isRecord, isWorkspaceId, isModelId,
  assertAgentId, assertRunId, assertSessionId, assertMessageId, assertWorkspaceId, assertModelId,
} from "./branded.js";

export type {
  RunEvent, KnownRunEvent,
  RunStartedData, StepStartedData, TokenStreamedData,
  ThinkingStartedData, ThinkingContentData, ThinkingCompletedData,
  ContextCompressedData, TokenCountedData, ModelCostData,
  ToolInvokedData, ToolCompletedData, ToolFailedData, ToolCancelledData, ToolSelfCorrectingData,
  StepCompletedData, StepFailedData, RunCompletedData,
  PermissionRequestedData, PermissionRepliedData, StepTypeChangedData,
  TurnStartedData, TurnEndedData, AgentHandoffData,
  LlmRetryData, LlmRetryStartedData, LlmFailoverData,
  LlmCallPhase,
  ApprovalAskedData, ApprovalDecidedData,
  TodoItem, TodoUpdatedData,
  QuestionOption, QuestionItem, QuestionRequestedData, QuestionAnswer, QuestionRepliedData,
  ElicitationMode, ElicitationFieldSchema, ElicitationRequestedSchema,
  ElicitationRequestedData, ElicitationRepliedData,
  BlockedOnUserData,
  PlanApprovalStep, PlanRequestedData, PlanRepliedData,
  UiSurfaceTone, UiSurfaceActionItem, UiSurfaceComponent, UiSurface, UiSurfaceData,
  // Snapshot types
  LlmSnapshotMessage, LlmSnapshotToolDef, LlmSnapshotSelection,
  LlmRequestData, LlmResponseData,
} from "./events.js";

export type {
  AgentEvent,
  AgentEventBase,
  AgentStartedEvent,
  AgentCompletedEvent,
  AgentErrorEvent,
} from "./events.js";

export {
  VntError,
  AgentNotFoundError, AgentValidationError, AgentPermissionDenied,
  ToolNotFoundError, ToolExecutionError, ToolPermissionDenied,
  RunNotFoundError, RunAbortedError, RunTimeoutError,
  KernelError, CircuitBreakerOpenError, ToolInputError,
  PermissionDeniedError, ValidationError, TimeoutError,
  NetworkError, RateLimitError, AuthenticationError,
  ConfigurationError, PluginError,
  formatToolFailure, isToolFailureEnvelope, TOOL_FAILURE_HINTS,
} from "./errors/index.js";
export type { VntErrorCtx, KernelErrorCode, ToolFailureResult, ToolSuccessResult, ToolResultEnvelope } from "./errors/index.js";

// ── API transport schemas (WS, Webview, HTTP contracts) ──
export {
  WsConnectSchema, WsHeartbeatSchema, WsRunEventSchema, WsMessageSchema,
  parseWsMessage, runEventToWs,
  WebviewAppendSchema, WebviewDoneSchema, WebviewErrorSchema,
  WebviewSetMessagesSchema, WebviewEventSchema, WebviewResponseSchema,
  WebviewChatSchema, WebviewReadySchema, WebviewMessageSchema,
  PaginationSchema, RunResultSchema, ErrorResponseSchema,
  CreateShareSchema, ShareResponseSchema, SharedSessionSchema,
} from "./api/index.js";
export type {
  WsMessage, WsRunEvent, RunEventLike,
  WebviewResponse, WebviewMessage,
  RunResult, ErrorResponse, CreateShare, ShareResponse, SharedSession,
} from "./api/index.js";
