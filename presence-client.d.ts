export type PresenceLanguage = "zh" | "en";

export type PresenceState =
  | "connecting"
  | "ready"
  | "listening"
  | "hearing"
  | "waiting"
  | "thinking"
  | "murmur"
  | "speaking"
  | "interrupted"
  | "muted"
  | "ended";

export type PresenceCaptionSide = "mine" | "theirs";

export type PresencePace = "slow" | "normal" | "fast";

/** `[milliseconds, mouthShapeCode, weight]` tuple emitted by the backend lip-sync module. */
export type PresenceLipShape = [ms: number, shape: string, weight: number];

export interface PresenceSpeechLips {
  /** Sentence line identifier from the backend `speech` control message. */
  number: number;
  language: string | null;
  shapes: PresenceLipShape[];
  /** Estimated playback start timestamp in the `performance.now()` / `Date.now()` clock domain (ms). */
  at: number;
}

export type PresenceNoticeKind =
  | "noisy"
  | "unheard"
  | "blocked"
  | "lost"
  | "back"
  | (string & {});

export type PresenceWarningKind =
  | "last_words"
  | "unheard"
  | "silent"
  | "report"
  | "full"
  | "gap"
  | "sending"
  | "no_answer"
  | "paused"
  | "replaced"
  | "expired"
  | "deaf"
  | "lost"
  | (string & {});

export interface PresenceWarning {
  kind: PresenceWarningKind;
  number: number | null;
  message: string;
  quiet: boolean;
  dismiss: () => void;
}

export type PresenceEndReason =
  | "left"
  | "gone"
  | "full"
  | "limit"
  | "deaf"
  | "stopped"
  | "fault"
  | "replaced"
  | "expired"
  | "disconnected"
  | "locked"
  | "ended"
  | "link"
  | "paused"
  | "lost"
  | (string & {});

export type PresenceWebSocketProtocols =
  | string
  | readonly string[]
  | (() => string | readonly string[] | Promise<string | readonly string[]>);

export interface PresenceClientOptions {
  /** Same-origin or host-controlled WebSocket URL owned by the host application. */
  wsUrl: string;
  /**
   * Optional WebSocket subprotocol(s) passed to `new WebSocket(wsUrl, protocols)`.
   * Accepts a non-empty string, a non-empty array of non-empty strings, or a sync/async
   * factory invoked before the initial connection and every automatic reconnect.
   */
  protocols?: PresenceWebSocketProtocols;
  /** URL pointing to `presence-sound.worklet.js`. Defaults to resolving relative to this module. */
  workletUrl?: string | URL;
  /** Host application display name used in user-facing warning text. */
  appName?: string;
  /** Initial UI language hint. Auto-detected from document/navigator when omitted. */
  language?: PresenceLanguage;
  onState?: (state: PresenceState) => void;
  onCaption?: (side: PresenceCaptionSide, text: string, final: boolean) => void;
  onSpeechLips?: (speech: PresenceSpeechLips | null) => void;
  onLevel?: (micLevel: number, speakerLevel: number) => void;
  onNotice?: (kind: PresenceNoticeKind | null) => void;
  onWarning?: (warning: PresenceWarning) => void;
  onPaused?: (on: boolean) => void;
  onEnded?: (why: PresenceEndReason) => void;
}

export interface PresenceClient {
  /** True until the session and its WebSocket/timers are completely torn down. */
  readonly busy: boolean;
  /** Initialize the AudioContext, load the AudioWorklet module, and open the WebSocket connection. */
  start(): Promise<void>;
  /** Gracefully stop the session, flush pending messages, and release audio hardware. */
  stop(): void;
  /** Mute or unmute the microphone uplink. */
  mute(on: boolean): void;
  /** Push-to-talk hold override while muted. */
  hold(on: boolean): void;
  /** Update playback pace preference (`"slow" | "normal" | "fast"`). */
  pace(name: PresencePace): void;
  /** Acknowledge a warning notification by its server-assigned sequence number. */
  ackWarning(number: number): void;
}

/**
 * Create a lightweight, framework-agnostic Presence voice client bound to a host-owned WebSocket URL.
 */
export function createPresenceClient(options: PresenceClientOptions): PresenceClient;
