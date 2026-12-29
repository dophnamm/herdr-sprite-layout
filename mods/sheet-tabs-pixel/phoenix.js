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

const failure = (r, action) => new Error(r.stderr.trim().split("\n").at(-1) || `sf-phoenix ${action}: exit ${r.code}`);
const address = (r) => r.stdout.match(/ at (http:\/\/127\.0\.0\.1:\d+) \(pid /)?.[1];

async function must(action) {
  const r = await script(action);
  if (r.code !== 0 && r.code !== ABSENT) throw failure(r, action);
  return r;
}

async function answers(url) {
  const r = await exec("curl", ["-s", "--noproxy", "*", "--max-time", "5", "-o", "/dev/null", "-w", "%{http_code}", url]);
  return r.stdout.startsWith("2");
}

async function read(r) {
  if (r.code === ABSENT) return null;
  if (r.code !== 0 && r.stdout.trim() !== "not running") throw failure(r, "status");
  const url = address(r);
  return { runs: r.code === 0, url, up: Boolean(url) && await answers(url) };
}

const look = async () => read(await script("status"));

const pause = (cx, ms) => new Promise((done) => cx.timer.after(ms, done));

export class Phoenix {
  constructor() {
    Object.assign(this, { state: null, runs: false, url: undefined, reason: "", turn: 0, busy: false, looking: false });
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

  async probe(cx, installed = false) {
    const { turn, runs, url } = this;
    const up = Boolean(runs && url) && await answers(url).catch(() => false);
    if (turn !== this.turn || runs !== this.runs || url !== this.url) return;
    if (up) this.show(cx, "up", true);
    else if (this.state === "up" || (installed && !this.state)) this.show(cx, "silent", runs);
  }

  check(cx) {
    if (checking() || this.busy) return;
    if (this.looking) return void cx.spawn((cx) => this.probe(cx));
    this.looking = true;
    const turn = this.turn;
    cx.spawn(async (cx) => {
      const status = await script("status").catch(() => undefined);
      const found = status && await read(status).catch(() => undefined);
      this.looking = false;
      if (turn !== this.turn) return;
      if (found === undefined) return this.probe(cx, Boolean(status));
      this.url = found?.url;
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
    const runs = this.runs;
    cx.spawn(async (cx) => {
      try {
        await work(cx);
      } catch (e) {
        this.show(cx, "failed", runs, String(e.message ?? e));
      }
      this.busy = false;
    });
  }

  open(cx) {
    this.act(cx, async (cx) => {
      if (this.state === "up" && await answers(this.url)) return cx.open_url(this.url);
      this.show(cx, "starting");
      this.url = address(await must("start"));
      const end = Date.now() + UI_WAIT;
      for (;;) {
        const found = this.url ? { runs: true, url: this.url, up: await answers(this.url) } : await look();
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
