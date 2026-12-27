// Lightweight, framework-agnostic browser client for Presence voice sessions.
//
// Connects directly to a host-owned same-origin WebSocket endpoint (`wsUrl`), manages the
// AudioWorklet microphone/speaker nodes (`presence-ear` / `presence-mouth`), keeps a unified
// sequence row for 20 ms PCM frames and control actions across disconnects, and reports exact
// playback receipts back to the server.

const DEFAULT_TRY_FOR = 20000; // default reconnect grace window (ms)
const FIRST = 4000; // how long to retry before the server has answered once
const DEAD = 5000; // server sends heartbeats every 2 s
const KEEP = 500; // unconfirmed 20 ms mic frames kept in memory (10 s)
const FULL = 64000; // max buffered bytes before pausing pump
const VOICE = 1500; // out of 32767: quieter is treated as room silence

const REASON = {
  replaced: "replaced",
  expired: "expired",
  disconnected: "expired",
  limit: "deaf",
  deaf: "deaf",
  full: "full",
};
const SILENT = new Set(["left", "locked", "ended", "stopped", "link", "paused"]);
const QUIET = { unheard: 30000 };

function warningText(kind, isZh, appName) {
  const assistant = appName || (isZh ? "助手" : "The assistant");
  const table = {
    last_words: ["Your last words may not have arrived. Please look in the chat.", "你最后说的话可能没有送到，请在聊天里看一下。"],
    unheard: ["That wasn’t clear. If you said something, please say it again.", "刚才没听清。如果你说了什么，请再说一遍。"],
    silent: ["This sentence has no sound. Please read it.", "这句话没有声音，请看文字。"],
    report: [
      `${assistant} could not be told how much of its last words you heard. It may say them again.`,
      `没能告诉${assistant}你听到了哪里，它可能会把最后几句再说一遍。`,
    ],
    full: ["All places are taken just now. Please try again in a few minutes.", "现在人数已满，请过几分钟再试。"],
    gap: ["Part of what you said was lost on the way. Please look in the chat and say it again.", "刚才有一部分话没有传到。请看一下聊天，再说一遍。"],
    sending: ["Your last words are still on their way. Please keep this page open for a moment.", "你最后说的话还在发送，请先不要关掉这个页面。"],
    no_answer: ["No answer came to that. Please say it once more.", "刚才没有回答上来，请再说一次。"],
    paused: ["This talk is paused. What you say is kept and answered later.", "谈话暂停了。你说的话会留着，恢复后再回答。"],
    replaced: ["The talk goes on in another window.", "谈话已经在另一个窗口继续了。"],
    expired: ["This voice talk is over. Press the voice button to begin again.", "这次语音已经结束，请再按一次语音按钮。"],
    deaf: ["I can’t hear you any more. Please go on in writing.", "现在听不到你说话了，请改用打字继续。"],
    lost: ["The connection is gone. Press the voice button to begin again.", "连接断开了，请再按一次语音按钮。"],
    ok: ["OK", "知道了"],
  };
  const pair = table[kind];
  if (!pair) return String(kind);
  return pair[isZh ? 1 : 0];
}

const nowMs = () => globalThis.performance?.now?.() ?? Date.now();
const isVisible = () => (globalThis.document?.visibilityState ?? "visible") === "visible";

const INVALID_PROTOCOLS_MESSAGE = "WebSocket protocols must be a non-empty string or a non-empty array of non-empty strings";

function normalizeProtocols(value) {
  if (typeof value === "string") {
    if (value.trim().length === 0) {
      throw new TypeError(INVALID_PROTOCOLS_MESSAGE);
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      throw new TypeError(INVALID_PROTOCOLS_MESSAGE);
    }
    const copy = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      const item = value[i];
      if (typeof item !== "string" || item.trim().length === 0) {
        throw new TypeError(INVALID_PROTOCOLS_MESSAGE);
      }
      copy[i] = item;
    }
    return copy;
  }
  throw new TypeError(INVALID_PROTOCOLS_MESSAGE);
}

/** Tracks open warnings. Uses `onWarning` callback when supplied, or a minimal DOM banner otherwise. */
function createAlerts({ getZh, getAppName, onWarning }) {
  const open = new Map(); // kind -> { kind, number, since, done, row, timer }
  const byNumber = new Map(); // number -> kind
  let box = null;

  const canUseDom = () => !onWarning && Boolean(globalThis.document?.body);

  const style = (el, x) => Object.assign(el.style, x);

  function remove(kind) {
    const one = open.get(kind);
    if (!one) return;
    open.delete(kind);
    if (one.number !== null && one.number !== undefined) byNumber.delete(one.number);
    clearTimeout(one.timer);
    if (one.row) {
      one.row.remove();
      if (!open.size && box) {
        box.remove();
        box = null;
      }
    }
    one.done();
  }

  function renderDom(kind, one) {
    const doc = globalThis.document;
    const isZh = getZh();
    const quiet = QUIET[kind];
    if (!box) {
      box = doc.createElement("div");
      box.className = "presence-notes";
      style(box, {
        position: "fixed",
        left: "50%",
        top: "max(16px, env(safe-area-inset-top))",
        transform: "translateX(-50%)",
        zIndex: "2147483000",
        display: "grid",
        justifyItems: "center",
        gap: "8px",
        width: "min(440px, calc(100vw - 32px))",
      });
      doc.body.append(box);
    }
    const row = doc.createElement("div");
    const text = doc.createElement("p");
    const button = doc.createElement("button");
    row.dataset.kind = kind;
    row.setAttribute("role", quiet ? "status" : "alert");
    style(
      row,
      quiet
        ? {
            padding: "6px 14px",
            borderRadius: "999px",
            background: "rgb(28 20 14 / .68)",
            color: "rgb(255 246 236 / .92)",
            font: "13px/1.4 -apple-system, 'PingFang SC', 'Segoe UI', sans-serif",
            backdropFilter: "blur(8px)",
            cursor: "pointer",
          }
        : {
            width: "100%",
            boxSizing: "border-box",
            display: "flex",
            alignItems: "center",
            gap: "12px",
            padding: "10px 10px 10px 18px",
            borderRadius: "18px",
            background: "#fff8ee",
            color: "#3a2a1c",
            boxShadow: "0 10px 34px rgb(20 12 4 / .28), 0 0 0 1px rgb(120 80 40 / .16)",
            font: "15px/1.45 -apple-system, 'PingFang SC', 'Segoe UI', sans-serif",
          },
    );
    style(text, { margin: "0", flex: "1", textWrap: "balance" });
    style(button, {
      flex: "none",
      minWidth: "64px",
      minHeight: "44px",
      border: "0",
      borderRadius: "13px",
      background: "#f1dfc8",
      color: "inherit",
      font: "inherit",
      fontWeight: "600",
      cursor: "pointer",
    });
    text.textContent = warningText(kind, isZh, getAppName());
    text.lang = isZh ? "zh-CN" : "en";
    button.type = "button";
    button.textContent = warningText("ok", isZh, getAppName());
    (quiet ? row : button).onclick = () => remove(kind);
    row.append(text, ...(quiet ? [] : [button]));
    box.append(row);
    one.row = row;
    if (!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
      row.animate?.(
        [
          { opacity: 0, transform: "translateY(-10px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 260, easing: "cubic-bezier(.2,.7,.2,1)" },
      );
    }
  }

  return {
    get waiting() {
      return open.size;
    },
    say(kind, { number = null, done = () => {} } = {}) {
      if (open.has(kind)) {
        const existing = open.get(kind);
        if (number !== null && number !== undefined) {
          if (existing.number !== null && existing.number !== undefined) byNumber.delete(existing.number);
          existing.number = number;
          byNumber.set(number, kind);
        }
        const prev = existing.done;
        existing.done = () => {
          prev();
          done();
        };
        return;
      }
      const one = { kind, number, since: nowMs(), done, row: null, timer: 0 };
      const quiet = QUIET[kind];
      if (quiet) one.timer = setTimeout(() => remove(kind), quiet);
      open.set(kind, one);
      if (number !== null && number !== undefined) byNumber.set(number, kind);
      if (onWarning) {
        onWarning({
          kind,
          number,
          message: warningText(kind, getZh(), getAppName()),
          quiet: Boolean(quiet),
          dismiss: () => remove(kind),
        });
      } else if (canUseDom()) {
        renderDom(kind, one);
      }
    },
    gone(kind) {
      remove(kind);
    },
    ack(number) {
      const kind = byNumber.get(number);
      if (kind !== undefined) {
        remove(kind);
        return true;
      }
      return false;
    },
    readFor(kind, ms) {
      const one = open.get(kind);
      if (one && isVisible() && nowMs() - one.since > ms) remove(kind);
    },
    clearTimers() {
      for (const one of open.values()) clearTimeout(one.timer);
    },
  };
}

/**
 * Create a lightweight Presence voice client bound to a host-owned WebSocket URL.
 *
 * @param {object} options
 * @param {string} options.wsUrl - Same-origin WebSocket URL owned by the host application.
 * @param {string|readonly string[]|(() => string|readonly string[]|Promise<string|readonly string[]>)} [options.protocols] - Optional WebSocket subprotocol(s) or sync/async factory invoked on each connect/reconnect.
 * @param {string|URL} [options.workletUrl] - URL for `presence-sound.worklet.js`.
 * @param {string} [options.appName] - Host application display name used in user-facing warnings.
 * @param {"zh"|"en"} [options.language] - Initial UI language hint.
 * @param {(state: string) => void} [options.onState]
 * @param {(side: "mine"|"theirs", text: string, final: boolean) => void} [options.onCaption]
 * @param {(speech: {number: number, language: string|null, shapes: any[], at: number}|null) => void} [options.onSpeechLips]
 * @param {(micLevel: number, speakerLevel: number) => void} [options.onLevel]
 * @param {(kind: string|null) => void} [options.onNotice]
 * @param {(warning: {kind: string, number: number|null, message: string, quiet: boolean, dismiss: () => void}) => void} [options.onWarning]
 * @param {(on: boolean) => void} [options.onPaused]
 * @param {(why: string) => void} [options.onEnded]
 */
export function createPresenceClient({
  wsUrl,
  protocols,
  workletUrl = new URL("./presence-sound.worklet.js", import.meta.url),
  appName = "",
  language,
  onState,
  onCaption,
  onSpeechLips,
  onLevel,
  onNotice,
  onWarning,
  onPaused,
  onEnded,
} = {}) {
  if (!wsUrl) {
    throw new TypeError("createPresenceClient requires a wsUrl");
  }

  let staticProtocols;
  let protocolFactory = null;
  if (protocols !== undefined) {
    if (typeof protocols === "function") {
      protocolFactory = protocols;
    } else {
      staticProtocols = normalizeProtocols(protocols);
    }
  }

  let ws = null;
  let connectSeq = 0;
  let ctx = null;
  let stream = null;
  let ear = null;
  let mouth = null;
  let hears = null;
  let speaks = null;
  let ticket = null;
  let audio = true;
  let tryFor = DEFAULT_TRY_FOR;
  let greeted = false; // true once server sent `hello`
  let muted = false;
  let holding = false;
  let over = false; // talk ended locally
  let ended = false; // talk ended on server
  let done = false; // everything torn down
  let asked = null; // mic permission promise, requested once
  let begun = false; // `begin` has been sent
  let joined = false; // server recognizes us on this socket
  let answers = false; // server should be responding
  let paced = "";
  let zh = language
    ? language === "zh"
    : /^zh/i.test(globalThis.document?.documentElement?.lang || globalThis.navigator?.language || "");
  let heardFrom = 0;
  let brokenAt = null;
  let tries = 0;
  let reconnectTimer = 0;
  let graceTimer = 0;
  let stopDeadline = null; // Immutable monotonic deadline (ms) for offline stop() closeout.
  let stopDeadlineTimer = 0;
  let givingUp = false;
  let raf = 0;
  let pulseTimer = 0;
  let lastTimer = 0;
  let reportTimer = 0;
  let readTimer = 0;
  let unheardTimer = 0;
  let closeCtxTimer = 0;
  let owed = false; // user spoke, waiting for reply
  let row = []; // unconfirmed { n, sound } or { n, type, ... }
  let sent = 0; // how many entries of `row` have been transmitted on the current socket
  let numbers = 0;
  let sounds = 0; // how many entries of `row` carry mic PCM
  let newest = -1; // latest frame or silent-sentence number received
  let from = 0; // frames below this number are ignored
  let reached = 0; // loudspeaker progress when connection broke
  let reading = null; // { number, text, left, said, since }
  let passed = 0; // first number not yet played or read
  const lips = new Map(); // line -> { line, frame, skip, language, shapes, at }
  const turnedTimers = new Set();

  const alerts = createAlerts({
    getZh: () => zh,
    getAppName: () => appName,
    onWarning,
  });

  const send = (x) => {
    if (done || stopExpired()) return;
    if (joined && ws?.readyState === 1) ws.send(JSON.stringify(x));
  };

  // ---------- unified sequence row (mic PCM + control actions) ----------
  function put(x) {
    if (done) return;
    row.push({ n: numbers++, ...x });
    if (x.sound && ++sounds > KEEP) {
      const at = row.findIndex((one) => one.sound);
      row[at] = { n: row[at].n, type: "gap" };
      sounds--;
    }
    pump();
  }

  function pump() {
    if (done || stopExpired()) return;
    while (joined && ws?.readyState === 1 && sent < row.length && (ws.bufferedAmount ?? 0) < FULL) {
      const { sound, ...rest } = row[sent++];
      if (!sound) {
        ws.send(JSON.stringify(rest));
        continue;
      }
      const piece = new Uint8Array(4 + sound.byteLength);
      new DataView(piece.buffer).setUint32(0, rest.n, true);
      piece.set(new Uint8Array(sound), 4);
      ws.send(piece.buffer);
    }
  }

  function got(next) {
    const here = row.findIndex((one) => one.n >= next);
    const gone = row.splice(0, here < 0 ? row.length : here);
    sounds -= gone.filter((one) => one.sound).length;
    sent = Math.max(0, sent - gone.length);
    pump();
  }

  const unsaid = () =>
    row.some((one) => one.type === "gap" || (one.sound && new Int16Array(one.sound).some((v) => Math.abs(v) > VOICE)));
  const late = () => ctx?.outputLatency || ctx?.baseLatency || 0;
  const inTheAir = (at) => nowMs() + (at - (ctx?.currentTime ?? 0) + late()) * 1000;

  // ---------- audio out & receipts ----------
  const reports = [];
  function report() {
    reportTimer = 0;
    const now = nowMs();
    let latest = null;
    while (reports.length && reports[0].when <= now + 4) latest = reports.shift();
    if (latest) {
      passed = Math.max(passed, latest.number);
      send({ type: "played", number: latest.number });
    }
    if (reports.length && !done) {
      reportTimer = setTimeout(report, Math.max(5, reports[0].when - nowMs()));
    }
  }

  function fromMouth({ data }) {
    if (data.type === "played") {
      reports.push({ number: data.number, when: inTheAir(data.at) });
      if (reports.length === 1 && !reportTimer) {
        reportTimer = setTimeout(report, Math.max(0, reports[0].when - nowMs()));
      }
      for (const one of lips.values()) {
        if (one.at === undefined || data.number <= one.frame) continue;
        const should = one.at + (data.number - one.frame) * 20 + one.skip * 1000;
        const slip = inTheAir(data.at) - should;
        if (slip > 40 && slip < 3000) {
          one.at += slip;
          form(one);
        }
      }
    } else if (data.type === "stopped") {
      reports.length = 0;
      clearTimeout(reportTimer);
      reportTimer = 0;
      reached = data.number;
      passed = Math.max(passed, data.before);
      send({ type: "stopped", before: data.before, number: data.number });
    } else if (data.type === "turned") {
      const delay = Math.max(0, inTheAir(data.at) - nowMs());
      const t = setTimeout(() => {
        turnedTimers.delete(t);
        send({ type: "turned", part: data.part });
      }, delay);
      turnedTimers.add(t);
    } else if (data.type === "placed") {
      for (const one of lips.values()) {
        if (one.frame === data.number && one.at === undefined) {
          one.at = inTheAir(data.at) - one.skip * 1000;
          form(one);
        }
      }
    }
  }

  const form = ({ line: number, language: lang, shapes, at }) =>
    onSpeechLips?.({ number, language: lang, shapes, at });

  function speech(d) {
    const had = lips.get(d.line);
    const one = { ...d, at: had?.frame === d.frame ? had.at : undefined };
    lips.set(d.line, one);
    for (const old of lips.keys()) if (old < d.line - 4) lips.delete(old);
    if (one.at === undefined) mouth?.port.postMessage({ watch: d.frame });
    else form(one);
  }

  function read() {
    readTimer = 0;
    if (!reading || done) return;
    const now = nowMs();
    const seen = isVisible();
    if (passed >= reading.number) {
      if (!reading.said) {
        reading.said = true;
        onCaption?.("theirs", reading.text, true);
        alerts.say("silent");
      }
      if (seen && reading.since) reading.left -= Math.min(now - reading.since, 200);
      reading.since = seen ? now : 0;
    }
    if (reading.left > 0) {
      readTimer = setTimeout(read, 50);
      return;
    }
    passed = reading.number + 1;
    mouth?.port.postMessage({ skip: passed });
    unread();
    send({ type: "played", number: passed });
  }

  function unread() {
    clearTimeout(readTimer);
    readTimer = 0;
    reading = null;
    alerts.gone("silent");
  }

  function hush(before) {
    from = Math.max(from, before);
    unread();
    mouth?.port.postMessage({ stop: before });
    onSpeechLips?.(null);
  }

  // ---------- audio in ----------
  function fromEar({ data }) {
    if (!over && ticket) put({ sound: data });
  }

  const gate = () => ear?.port.postMessage({ shut: muted && !holding });

  async function listen() {
    let given;
    try {
      given = await globalThis.navigator.mediaDevices.getUserMedia({ audio, video: false });
    } catch {
      if (!over) onNotice?.("blocked");
      return false;
    }
    if (over) {
      given.getTracks().forEach((x) => x.stop());
      return false;
    }
    stream = given;
    const source = ctx.createMediaStreamSource(stream);
    ear = new AudioWorkletNode(ctx, "presence-ear", { numberOfOutputs: 0 });
    ear.port.onmessage = fromEar;
    gate();
    hears = new AnalyserNode(ctx, { fftSize: 512 });
    source.connect(ear);
    source.connect(hears);
    ctx.resume?.().catch(() => {});
    return true;
  }

  // ---------- loudness meters ----------
  const room = new Float32Array(512);
  function loud(node) {
    if (!node) return 0;
    node.getFloatTimeDomainData(room);
    let sum = 0;
    for (const x of room) sum += x * x;
    const db = 10 * Math.log10(sum / room.length + 1e-9);
    return Math.max(0, Math.min(1, (db + 52) / 34));
  }

  function levels() {
    if (done || over || typeof globalThis.requestAnimationFrame !== "function") return;
    raf = globalThis.requestAnimationFrame(levels);
    onLevel?.(muted && !holding ? 0 : loud(hears), loud(speaks));
  }

  // ---------- WebSocket transport & reconnect ----------
  const graceMs = () => (greeted ? tryFor : FIRST);
  const stopExpired = () => stopDeadline !== null && nowMs() >= stopDeadline;
  const graceExceeded = () => stopExpired() || (brokenAt !== null && nowMs() - brokenAt >= graceMs());
  const graceRemaining = () => {
    const byGrace = brokenAt === null ? graceMs() : Math.max(0, graceMs() - (nowMs() - brokenAt));
    if (stopDeadline === null) return byGrace;
    return Math.max(0, Math.min(byGrace, stopDeadline - nowMs()));
  };

  function armStopDeadlineTimer() {
    clearTimeout(stopDeadlineTimer);
    stopDeadlineTimer = 0;
    if (done || stopDeadline === null) return;
    const remaining = stopDeadline - nowMs();
    if (remaining <= 0) {
      giveUp();
      return;
    }
    stopDeadlineTimer = setTimeout(() => {
      stopDeadlineTimer = 0;
      if (done || stopDeadline === null) return;
      if (stopExpired()) giveUp();
      else armStopDeadlineTimer();
    }, Math.max(1, Math.ceil(remaining) + 1));
  }

  function armGraceTimer() {
    clearTimeout(graceTimer);
    graceTimer = 0;
    if (done || ws || brokenAt === null || (over && !leaving())) return;
    const remaining = graceRemaining();
    if (remaining <= 0) {
      giveUp();
      return;
    }
    graceTimer = setTimeout(() => {
      graceTimer = 0;
      if (done || ws || brokenAt === null || (over && !leaving())) return;
      if (graceExceeded()) giveUp();
      else armGraceTimer();
    }, Math.max(1, Math.ceil(remaining) + 1));
  }

  function openSocket(resolvedProtocols, seq) {
    if (done || ws || seq !== connectSeq || (over && !leaving())) return;
    if (graceExceeded()) {
      giveUp();
      return;
    }
    clearTimeout(graceTimer);
    graceTimer = 0;
    let mine;
    try {
      mine = resolvedProtocols === undefined ? new WebSocket(wsUrl) : new WebSocket(wsUrl, resolvedProtocols);
    } catch {
      broken();
      return;
    }
    ws = mine;
    sent = 0;
    heardFrom = nowMs();
    answers = true;
    mine.binaryType = "arraybuffer";
    mine.onmessage = (e) => {
      if (ws !== mine || done) return;
      if (stopExpired()) {
        giveUp();
        return;
      }
      heardFrom = nowMs();
      if (typeof e.data === "string") told(JSON.parse(e.data));
      else play(e.data);
    };
    mine.onclose = () => {
      if (ws !== mine || done) return;
      if (stopExpired()) {
        giveUp();
        return;
      }
      broken();
    };
  }

  function connect() {
    if (done || ws || (over && !leaving())) return;
    if (graceExceeded()) {
      giveUp();
      return;
    }
    clearTimeout(reconnectTimer);
    reconnectTimer = 0;
    // Generation token prevents late async protocol resolutions from opening orphan sockets.
    const seq = ++connectSeq;

    if (!protocolFactory) {
      const resolved = Array.isArray(staticProtocols) ? staticProtocols.slice() : staticProtocols;
      openSocket(resolved, seq);
      return;
    }

    let raw;
    let thenable = false;
    try {
      raw = protocolFactory();
      thenable = raw !== null && (typeof raw === "object" || typeof raw === "function") && typeof raw.then === "function";
    } catch {
      if (done || seq !== connectSeq || (over && !leaving())) return;
      if (graceExceeded()) giveUp();
      else broken();
      return;
    }

    if (thenable) {
      if (!done && seq === connectSeq && (!over || leaving())) {
        if (brokenAt === null) brokenAt = nowMs();
        if (graceExceeded()) {
          Promise.resolve(raw).then(
            () => {},
            () => {},
          );
          giveUp();
          return;
        }
        armGraceTimer();
      }
      Promise.resolve(raw).then(
        (resolvedRaw) => {
          if (done || seq !== connectSeq || (over && !leaving())) return;
          if (graceExceeded()) {
            giveUp();
            return;
          }
          let resolved;
          try {
            resolved = normalizeProtocols(resolvedRaw);
          } catch {
            broken();
            return;
          }
          openSocket(resolved, seq);
        },
        () => {
          if (done || seq !== connectSeq || (over && !leaving())) return;
          if (graceExceeded()) {
            giveUp();
            return;
          }
          broken();
        },
      );
      return;
    }

    if (done || seq !== connectSeq || (over && !leaving())) return;
    if (graceExceeded()) {
      giveUp();
      return;
    }
    let resolved;
    try {
      resolved = normalizeProtocols(raw);
    } catch {
      broken();
      return;
    }
    openSocket(resolved, seq);
  }

  function watch() {
    if (done) return;
    pulseTimer = setTimeout(watch, 200);
    if (stopExpired()) {
      giveUp();
      return;
    }
    pump();
    if (!ws && (!over || leaving()) && graceExceeded()) {
      giveUp();
      return;
    }
    if (!ws || !answers || nowMs() - heardFrom <= DEAD) return;
    // Clear active reference before close() so a synchronous onclose cannot re-enter broken().
    const stale = ws;
    ws = null;
    stale.close();
    broken();
  }

  function play(data) {
    const buf = ArrayBuffer.isView(data) ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data;
    const head = new DataView(buf);
    const pcm = buf.slice(8);
    newest = head.getUint32(0, true);
    mouth?.port.postMessage({ number: newest, gain: head.getFloat32(4, true), pcm }, [pcm]);
  }

  function broken() {
    ws = null;
    joined = answers = false;
    clearTimeout(graceTimer);
    graceTimer = 0;
    if (done) return;
    if (over && !leaving()) return finish();
    const seqBefore = connectSeq;
    if (brokenAt === null) {
      brokenAt = nowMs();
      tries = 0;
      if (!over) {
        hush(newest + 1);
        if (done || ws || connectSeq !== seqBefore || over) return;
        if (ticket) onNotice?.("lost");
        if (done || ws || connectSeq !== seqBefore || over) return;
      }
    }
    if (done || ws || connectSeq !== seqBefore) return;
    if (over && !leaving()) return finish();
    if (begun && !ticket) return over ? finish() : giveUp();
    if (graceExceeded()) return giveUp();
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, Math.min(1000, 80 * 2 ** tries++));
    armGraceTimer();
  }

  function giveUp() {
    if (done || givingUp) return;
    givingUp = true;
    connectSeq++;
    clearTimeout(reconnectTimer);
    clearTimeout(graceTimer);
    clearTimeout(stopDeadlineTimer);
    reconnectTimer = graceTimer = stopDeadlineTimer = 0;
    if (owed || unsaid() || leaving()) alerts.say("last_words");
    if (!over) alerts.say("lost");
    finish();
  }

  async function told(d) {
    if (d.type === "hello") {
      greeted = true;
      audio = d.audio ?? true;
      if (Number.isFinite(d.reconnect_grace_ms) && d.reconnect_grace_ms > 0) {
        tryFor = d.reconnect_grace_ms;
      }
      if (ticket) {
        ws.send(JSON.stringify({ type: "again", ticket, reached }));
        return;
      }
      brokenAt = null;
      answers = false;
      const mine = ws;
      if (!(await (asked ??= listen())) || over || begun || ws !== mine || mine.readyState !== 1) return;
      begun = joined = answers = true;
      heardFrom = nowMs();
      mine.send(JSON.stringify({ type: "begin" }));
    } else if (d.type === "welcome") {
      ticket = d.ticket;
      if (over) return pump();
      if (d.language === "zh" || d.language === "en") zh = d.language === "zh";
      if (muted) put({ type: "mute", on: true });
      if (holding) put({ type: "press", on: true });
      if (paced) put({ type: "pace", name: paced });
    } else if (d.type === "got") {
      got(d.next);
    } else if (d.type === "again") {
      brokenAt = null;
      joined = true;
      sent = 0;
      got(d.next);
      if (!over) onNotice?.("back");
    } else if (d.type === "over") {
      end(d.why);
    } else if (d.type === "warn") {
      alerts.say(d.kind, {
        number: d.number,
        done: () => put({ type: "seen", number: d.number }),
      });
    } else if (over) {
      return;
    } else if (d.type === "state") {
      if (d.name === "thinking") owed = true;
      if (d.name === "speaking") {
        owed = false;
        alerts.gone("no_answer");
      }
      if (d.name === "hearing") {
        for (const kind of ["no_answer", "unheard", "gap"]) alerts.readFor(kind, 1500);
      }
      if (d.name !== "ended") onState?.(d.name);
    } else if (d.type === "caption") {
      const detected = /[\u3400-\u9fff]/.test(d.text) ? "zh" : /[A-Za-z]{2}/.test(d.text) ? "en" : null;
      if (detected) zh = detected === "zh";
      if (!reading?.said || d.side === "mine") onCaption?.(d.side, d.text, d.final);
    } else if (d.type === "speech") {
      speech(d);
    } else if (d.type === "cut") {
      hush(d.before);
    } else if (d.type === "read") {
      newest = Math.max(newest, d.number);
      if (d.number < from) return;
      if (!readTimer) readTimer = setTimeout(read, 50);
      reading = { number: d.number, text: d.text, left: d.ms, said: false, since: 0 };
    } else if (d.type === "volume") {
      mouth?.port.postMessage({ volume: d.part });
    } else if (d.type === "notice") {
      onNotice?.(d.kind);
    } else if (d.type === "paused") {
      if (d.on) alerts.say("paused");
      else alerts.gone("paused");
      onPaused?.(Boolean(d.on));
    }
  }

  // ---------- shutdown ----------
  function end(why) {
    connectSeq++;
    clearTimeout(reconnectTimer);
    reconnectTimer = 0;
    clearTimeout(graceTimer);
    graceTimer = 0;
    clearTimeout(stopDeadlineTimer);
    stopDeadlineTimer = 0;
    if (why === "gone" && (owed || unsaid() || leaving())) alerts.say("last_words");
    ended = true;
    send({ type: "known" });
    if (over) {
      clearTimeout(lastTimer);
      alerts.gone("sending");
      return alerts.waiting && why !== "gone" ? undefined : finish();
    }
    over = true;
    if (!SILENT.has(why)) alerts.say(REASON[why] ?? "lost");
    quiet();
    onState?.("ended");
    onEnded?.(why);
  }

  const leaving = () => over && !ended && begun;

  const WAKE = [
    [globalThis, "pointerdown"],
    [globalThis, "keydown"],
    ...(globalThis.document ? [[globalThis.document, "visibilitychange"]] : []),
  ];
  const wake = () => {
    if (!over && ctx && ctx.state !== "running") ctx.resume?.().catch(() => {});
  };

  function quiet() {
    if (typeof globalThis.cancelAnimationFrame === "function") globalThis.cancelAnimationFrame(raf);
    if (ctx) hush(2 ** 32 - 1);
    stream?.getTracks().forEach((x) => x.stop());
    for (const [where, kind] of WAKE) where?.removeEventListener?.(kind, wake);
    clearTimeout(closeCtxTimer);
    closeCtxTimer = setTimeout(() => {
      closeCtxTimer = 0;
      ctx?.close?.().catch(() => {});
    }, 200);
  }

  function finish() {
    if (done) return;
    done = true;
    connectSeq++;
    for (const id of [reconnectTimer, graceTimer, stopDeadlineTimer, pulseTimer, lastTimer, reportTimer, readTimer, unheardTimer]) {
      clearTimeout(id);
    }
    reconnectTimer = graceTimer = stopDeadlineTimer = 0;
    for (const id of turnedTimers) clearTimeout(id);
    turnedTimers.clear();
    alerts.clearTimers();
    if (!over) {
      over = true;
      quiet();
      onState?.("ended");
      onEnded?.("lost");
    }
    row = [];
    sounds = 0;
    alerts.gone("sending");
    const sock = ws;
    ws = null;
    sock?.close();
  }

  return {
    get busy() {
      return !done;
    },
    async start() {
      if (ctx || done) return;
      onState?.("connecting");
      ctx = new AudioContext({ latencyHint: "interactive" });
      await ctx.audioWorklet.addModule(workletUrl);
      if (over || done) return;
      mouth = new AudioWorkletNode(ctx, "presence-mouth", { numberOfInputs: 0, outputChannelCount: [1] });
      mouth.port.onmessage = fromMouth;
      speaks = new AnalyserNode(ctx, { fftSize: 512 });
      mouth.connect(speaks).connect(ctx.destination);
      ctx.resume?.().catch(() => {});
      for (const [where, kind] of WAKE) where?.addEventListener?.(kind, wake, { passive: true });
      connect();
      watch();
      levels();
    },
    stop() {
      if (over || done || givingUp) return;
      over = true;
      // Option A: invalidate any in-flight protocol fetch started before stop().
      connectSeq++;
      clearTimeout(reconnectTimer);
      reconnectTimer = 0;
      clearTimeout(graceTimer);
      graceTimer = 0;
      unheardTimer = setTimeout(() => alerts.gone("unheard"), 4000);
      quiet();
      if (!begun) return finish();
      put({ type: "stop" });
      if (!ws && !ticket) return finish();
      if (!ws) {
        if (graceExceeded()) return giveUp();
        stopDeadline = brokenAt !== null ? brokenAt + graceMs() : nowMs() + graceMs();
        armStopDeadlineTimer();
        if (stopDeadline - nowMs() > 1500) {
          lastTimer = setTimeout(() => {
            if (done) return;
            if (stopExpired()) return giveUp();
            alerts.say("sending");
          }, 1500);
        }
        connect();
        return;
      }
      lastTimer = setTimeout(() => {
        if (done) return;
        alerts.say("sending");
        lastTimer = setTimeout(giveUp, tryFor);
      }, 1500);
    },
    mute(on) {
      muted = Boolean(on);
      gate();
      if (ticket) put({ type: "mute", on: muted });
    },
    hold(on) {
      holding = Boolean(on);
      gate();
      if (ticket) put({ type: "press", on: holding });
    },
    pace(name) {
      paced = String(name);
      if (ticket) put({ type: "pace", name: paced });
    },
    ackWarning(number) {
      const acked = alerts.ack(number);
      if (!acked) put({ type: "seen", number });
      if (over && ended && !alerts.waiting) finish();
    },
  };
}
