export type EditableKind = "text" | "href" | "placeholder" | "label" | "title" | "alt";

export interface ElementSnapshot {
  tagName: string;
  kind: EditableKind;
  value: string;
  id?: string;
  classes: string[];
  attributes: Record<string, string>;
  parentText?: string;
  siblingText?: string[];
  domPath: string;
  sourceHint?: SourceHint;
}

export interface SourceHint {
  file: string;
  line: number;
  column: number;
}

export type MatchKind = "jsx-text" | "string-literal" | "template" | "json-string" | "html-text" | "html-attribute" | "text";

export interface SourceCandidate {
  id: string;
  path: string;
  line: number;
  column: number;
  start: number;
  end: number;
  kind: MatchKind;
  confidence: number;
  context: string;
  original: string;
  fileSha: string;
  source: string;
  explicit: boolean;
}

export interface RepositoryBinding {
  id: string;
  origin: string;
  /** Path the binding covers, e.g. "/HUB/" for a GitHub Pages project site. Missing means "/". */
  pathPrefix?: string;
  owner: string;
  repo: string;
  branch: string;
  createdAt: number;
}

export interface StagedChange {
  id: string;
  bindingId: string;
  pageUrl: string;
  snapshot: ElementSnapshot;
  candidate: SourceCandidate;
  nextValue: string;
  createdAt: number;
}

export interface SavedOperation {
  id: string;
  bindingId: string;
  createdAt: number;
  branch: string;
  commitSha: string;
  prUrl?: string;
  mode: "pull-request" | "direct";
  summary: string;
}

export interface DeviceFlowStart {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

export type ExtensionMessage =
  | { type: "ACTIVATE_TAB"; tabId?: number }
  | { type: "START_DEVICE_FLOW"; clientId: string }
  | { type: "POLL_DEVICE_FLOW"; clientId: string; deviceCode: string }
  | { type: "SET_TOKEN"; token: string; remember?: boolean }
  | { type: "LOG_OUT" }
  | { type: "AUTH_STATUS" }
  | { type: "LIST_REPOS" }
  | { type: "LIST_BRANCHES"; owner: string; repo: string }
  | { type: "LIST_BINDINGS" }
  | { type: "SAVE_BINDING"; binding: RepositoryBinding }
  | { type: "DELETE_BINDING"; bindingId: string }
  | { type: "LOCATE_SOURCE"; pageUrl: string; snapshot: ElementSnapshot }
  | { type: "STAGE_CHANGE"; change: StagedChange }
  | { type: "LIST_STAGED"; bindingId: string }
  | { type: "REMOVE_STAGED"; bindingId: string; changeId: string }
  | { type: "CLEAR_STAGED"; bindingId: string }
  | { type: "COMMIT_CHANGES"; bindingId: string; mode: "pull-request" | "direct"; message: string }
  | { type: "LIST_HISTORY" }
  | { type: "SUGGEST_REPOS"; pageUrl: string; title?: string }
  | { type: "LINK_SITE"; pageUrl: string; fullName: string; branch?: string }
  | { type: "SAVE_NOW"; change: StagedChange; mode: "pull-request" | "direct" };

export interface ApiResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
  code?: string;
}
