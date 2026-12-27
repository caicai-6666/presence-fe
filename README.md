# `@artisan/presence-web`

Lightweight, zero-dependency, framework-agnostic browser SDK (`AudioWorklet` + WebSocket client) paired with the Python backend engine `presence` (located in the companion repository `presence-be`).

- **AudioWorklet DSP (`presence-sound.worklet.js`)**: `presence-ear` resamples microphone input to 16 kHz / 20 ms s16le PCM; `presence-mouth` resamples 24 kHz s16le PCM output with 5 ms click-free stop fades.
- **Reliable WebSocket Client (`presence-client.js`)**: Unified monotonic sequence numbers across audio frames and controls, optional `protocols` subprotocol/ticket factory for initial and reconnecting handshakes, 10 s offline mic buffer (500 frames) with `gap` markers, 20 s `ticket` auto-reconnect, exact `played` / `stopped` / `turned` / `placed` receipts, and silent-sentence `read` fallback.
- **TypeScript declarations included**: Ships `presence-client.d.ts` and `presence-sound.worklet.d.ts` with no build step required.
- **Zero host coupling**: No app branding, auth redirects, or runtime dependencies.

## Documentation

- [文档导航](description/readme.md)：全部说明文档入口。
- [项目目标与边界](description/project.md)：定位、硬边界与目录总览。
- [音频引擎与 WebSocket 线协议](description/architecture/protocol.md)：重采样、断线重连、实听回执与双端协议表。
- [前端宿主接入指南](description/capability/integration.md)：安装方式、框架接入示例与 API 参考。
- [安全、隐私与测试规范](description/standard/sdk-safety.md)：零依赖、同源鉴权、隐私与发包校验。
- [项目开发规范](AGENTS.md)：协作约束与开发要求。

## Installation

Choose the option that matches your deployment workflow:

```bash
# 1. Local sibling repo during development
npm install file:../presence-fe

# 2. Offline tarball (run `npm pack` inside presence-fe first)
npm install ./artisan-presence-web-0.1.0.tgz

# 3. Private npm registry (after removing `"private": true` and publishing)
npm install @artisan/presence-web
```

## Quick Start (Vue 3 / Vite)

Because browsers load `AudioWorkletProcessor` scripts from an independent URL, import the worklet entrypoint with `?url` in Vite:

```javascript
import { createPresenceClient } from "@artisan/presence-web";
import workletUrl from "@artisan/presence-web/worklet?url";

const client = createPresenceClient({
  wsUrl: "wss://your-host.example/ws/voice",
  // Optional: static string/array, or sync/async factory invoked on connect, reconnect,
  // and bounded offline stop() closeout (fixed to remaining grace window; online stop() reuses current socket).
  // Keeps short-lived tickets out of the URL query string; never logged or persisted by the SDK.
  protocols: async () => {
    const res = await fetch("/api/voice/ticket", { method: "POST", credentials: "same-origin" });
    const { ticket } = await res.json();
    return ["voice.v1", `ticket.${ticket}`];
  },
  workletUrl,
  appName: "My Assistant",
  language: "zh",
  onState: (name) => console.log("state:", name),
  onCaption: (side, text, isFinal) => console.log(side, text, isFinal),
  onSpeechLips: (speech) => console.log("lips:", speech),
  onLevel: (micLevel, speakerLevel) => console.log("levels:", micLevel, speakerLevel),
  onNotice: (kind) => console.log("notice:", kind),
  onWarning: ({ kind, number, message, quiet, dismiss }) => {
    console.log(kind, number, message, quiet);
    // Call `dismiss()` when the user confirms, or `client.ackWarning(number)`.
  },
  onPaused: (on) => console.log("paused:", on),
  onEnded: (why) => console.log("ended:", why),
});

await client.start();
// client.mute(true);
// client.hold(true);
// client.pace("slow" | "normal" | "fast");
// client.ackWarning(number);
// client.stop();
```

## Testing & Verification

```bash
npm test
npm pack --dry-run
```
