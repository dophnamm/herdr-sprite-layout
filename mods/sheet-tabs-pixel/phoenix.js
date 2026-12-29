import { exec, appHome, layout, checking } from "herdr";
import { findNode } from "./sidebar.js";

const SCRIPT = () => `${appHome()}/mods/sheet-tabs-pixel/phoenix.sh`;
const ABSENT = 3;
const UI_WAIT = 30000;
const TEXT = {
  stopped: "Phoenix is stopped, click to start it",
  starting: "Phoenix is starting…",
  up: "Open Phoenix",
  silent: "Phoenix does not answer",
  stopping: "Phoenix is stopping…",
};

const script = (action) => exec("sh", [SCRIPT(), action, findNode(layout(), "run")?.content?.props?.root ?? ""],
  { timeout: action === "start" ? 600000 : 60000 });

async function must(action) {
  const r = await script(action);
  if (r.code !== 0 && r.code !== ABSENT) throw new Error(r.stderr.trim().split("\n").at(-1) || `sf-phoenix ${action}: exit ${r.code}`);
}

async function answers(url) {
  const r = await exec("curl", ["-s", "--noproxy", "*", "--max-time", "5", "-o", "/dev/null", "-w", "%{http_code}", url]);
  return r.stdout.startsWith("2");
}

async function look() {
  const r = await script("status");
  if (r.code === ABSENT) return null;
  const url = r.code === 0 ? r.stdout.match(/^running at (http:\/\/127\.0\.0\.1:\d+) /m)?.[1] : undefined;
  return { runs: r.code === 0, url, up: Boolean(url) && await answers(url) };
}

const pause = (cx, ms) => new Promise((done) => cx.timer.after(ms, done));

export class Phoenix {
  constructor() {
    Object.assign(this, { state: null, runs: false, reason: "", turn: 0, busy: false, looking: false });
  }

  get text() {
    return this.state === "failed" ? this.reason : TEXT[this.state];
  }

  dot(t) {
    return { starting: t.ansi12, up: t.ansi2, failed: t.ansi9 }[this.state];
  }

  show(cx, state, runs = false, reason = "") {
    if (state === this.state && runs === this.runs && reason === this.reason) return;
    Object.assign(this, { state, runs, reason });
    cx.notify();
  }

  check(cx) {
    if (checking() || this.busy || this.looking) return;
    this.looking = true;
    const turn = this.turn;
    cx.spawn(async (cx) => {
      const found = await look().catch(() => undefined);
      this.looking = false;
      if (turn !== this.turn || found === undefined) return;
      if (!found) this.show(cx, null);
      else if (found.up) this.show(cx, "up", true);
      else if (this.state === "failed") this.show(cx, "failed", found.runs, this.reason);
      else this.show(cx, found.runs ? "silent" : "stopped", found.runs);
    });
  }

  act(cx, work) {
    if (this.busy) return;
    this.busy = true;
    this.turn++;
    cx.spawn(async (cx) => {
      try {
        await work(cx);
      } catch (e) {
        const found = await look().catch(() => null);
        this.show(cx, "failed", Boolean(found?.runs), String(e.message ?? e));
      }
      this.busy = false;
    });
  }

  open(cx) {
    this.act(cx, async (cx) => {
      if (this.state === "up") {
        const found = await look();
        if (found?.up) return cx.open_url(found.url);
      }
      this.show(cx, "starting");
      await must("start");
      const end = Date.now() + UI_WAIT;
      for (;;) {
        const found = await look();
        if (!found) return this.show(cx, null);
        if (found.up) {
          this.show(cx, "up", true);
          return cx.open_url(found.url);
        }
        if (found.runs && !found.url) throw new Error("sf-phoenix gave no address on 127.0.0.1");
        if (Date.now() >= end) throw new Error("Phoenix does not answer");
        await pause(cx, 500);
      }
    });
  }

  stop(cx) {
    this.act(cx, async (cx) => {
      this.show(cx, "stopping");
      await must("stop");
      this.show(cx, "stopped");
    });
  }
}
