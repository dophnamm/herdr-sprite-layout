import { View, div, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { spaces, panes, terminals, exec, appHome, readTextFile, theme, layout, run, checking, props, shared, setShared, window } from "herdr";
import { build, pullState } from "./model.js";

const SCRIPT = () => `${appHome()}/mods/run-graph/run.py`;
const SHARED = "run-graph.states"; // {space id: "working" | "blocked" | "done"}, read by the tab bar's Run button
const LANE = 20, FIRST = 22, MARK = 17, ROW = 48, PULL = 54;
const POLL = 10000, HIDDEN_EVERY = 6, PULLS_EVERY = 60000;

function findNode(node, id) {
  if (!node || node.id === id) return node ?? null;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

async function helper(machine, command, args) {
  let start = [SCRIPT()];
  if (machine) {
    const source = await readTextFile(SCRIPT());
    if (!source) throw new Error("run.py is missing");
    start = ["-c", source];
  }
  const r = await exec("python3", [...start, command, JSON.stringify(args)], { on: machine, timeout: 30000 });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").at(-1) || `exit ${r.code}`);
  return JSON.parse(r.stdout);
}

// Tickets or Pull Requests may cover the terminals.
const goTo = (terminal) => {
  if ((findNode(layout(), "sheet-body")?.active ?? "main") !== "main") run("layout.select", { stack: "sheet-body", child: "main" });
  run("agent.focus", { terminal });
};

const unique = (list) => [...new Set(list.filter(Boolean))].sort();
const isLive = (t) => t.state === "live";
// Labels leave the machine out; ids and addresses of another machine start with it.
const inSpace = (t, space) => {
  const prefix = space.machine ? `${space.machine}/` : "";
  return (prefix ? t.address.startsWith(prefix) : !t.address.includes("/")) && prefix + t.labels["herdr.space"] === space.id;
};
const statusOf = (t) => typeof t?.status === "string" ? t.status : t?.status?.state ?? "idle";

export default class Run extends View {
  init(_props, cx) {
    this.opened = {}; this.pulls = {}; this.ticks = 0;
    if (checking()) return;
    this.sync(cx);
    cx.timer.every(POLL, (cx) => {
      if (window()?.visible === false) return;
      if (!this.shown() && ++this.ticks % HIDDEN_EVERY) return;
      if (!this.sync(cx)) this.refresh(cx);
    });
  }

  shown() {
    const root = layout(), panel = findNode(root, "panel"), body = findNode(root, "panel-body");
    return !panel || (!panel.hidden && (!body || body.active === "run"));
  }

  // What the space can say about its run. The factory folder comes from the layout's props, else from an agent's own command line.
  context() {
    const space = spaces().find((s) => s.active);
    if (!space) return null;
    const tabs = new Set(space.tabs.map((t) => t.id)), mine = panes().filter((p) => tabs.has(p.tab));
    const shownHere = new Set(mine.map((p) => p.terminal).filter(Boolean));
    const all = terminals().filter(isLive), here = all.filter((t) => shownHere.has(t.address));
    const agents = all.filter((t) => t.labels?.["sf.task"]);
    const ours = agents.filter((t) => shownHere.has(t.address) || shownHere.has(t.parent) || inSpace(t, space));
    const argv = ours[0]?.argv ?? [], dir = argv.indexOf("--add-dir");
    const pane = mine.find((p) => p.terminal && p.name === "coordinator") ?? mine.find((p) => p.terminal && p.title === "coordinator");
    const lead = pane && here.find((t) => t.address === pane.terminal);
    return {
      space, agents, coordinator: lead ? { address: lead.address, status: statusOf(lead) } : null,
      want: {
        root: props()?.root ?? (dir >= 0 ? argv[dir + 1] : null), space: space.name,
        branches: unique([space.branch, ...mine.map((p) => p.branch)]), cwds: unique(mine.map((p) => p.cwd)),
        tasks: unique(ours.map((t) => t.labels["sf.task"])),
      },
    };
  }

  // Reads again when the space, its places or its agents change. True when it did.
  sync(cx) {
    const now = this.now = this.context();
    const key = now && JSON.stringify([now.space.id, now.want, now.agents.map((t) => [t.address, statusOf(t)])]);
    if (key === this.key) return false;
    if (now?.space.id !== this.space) { this.space = now?.space.id; this.data = null; this.error = null; this.report = null; }
    this.key = key;
    if (now) this.refresh(cx, true);
    return true;
  }

  refresh(cx, force = false) {
    const now = this.now;
    if (checking() || !now || (this.loading && !force)) return;
    const token = this.loading = {}, machine = now.space.machine, id = now.space.id;
    cx.spawn(async (cx) => {
      try {
        const data = await helper(machine, "show", now.want);
        if (this.loading !== token) return;
        this.data = data; this.error = null;
        this.readPulls(machine, cx);
      } catch (e) {
        if (this.loading === token) this.error = String(e.message ?? e);
      }
      if (this.loading !== token) return;
      this.loading = null;
      this.publish(id);
      cx.notify();
    });
  }

  readPulls(machine, cx) {
    const { run: id, task } = this.data;
    if (!id || !task?.repo || !task.branch) return;
    const slot = this.pulls[id] ??= { prs: [], at: 0 };
    if (slot.busy || Date.now() - slot.at < PULLS_EVERY) return;
    slot.busy = true;
    cx.spawn(async (cx) => {
      try { Object.assign(slot, { error: null }, await helper(machine, "prs", { repo: task.repo, branch: task.branch })); }
      catch (e) { slot.error = String(e.message ?? e); }
      slot.busy = false; slot.at = Date.now();
      if (this.data?.run === id) { this.publish(this.space); cx.notify(); }
    });
  }

  model() {
    const { data, now } = this;
    if (!data?.run || !now) return null;
    const live = {}, addresses = {};
    for (const a of data.agents) {
      const address = now.space.machine ? `${now.space.machine}/${a.address}` : a.address;
      const t = now.agents.find((x) => x.address === address && x.labels["sf.task"] === data.run);
      if (t) { live[a.id] = statusOf(t); addresses[a.address] = address; }
    }
    const model = build(data, live, this.pulls[data.run], now.coordinator);
    for (const n of model.nodes) n.terminal = addresses[n.terminal] ?? n.terminal;
    model.go = addresses[model.go] ?? model.go;
    return model;
  }

  publish(id) {
    const states = shared(SHARED) ?? {}, status = this.model()?.status ?? undefined;
    if (states[id] === status) return;
    const known = new Set(spaces().map((s) => s.id));
    const next = Object.fromEntries(Object.entries({ ...states, [id]: status }).filter(([k, v]) => v && known.has(k)));
    setShared(SHARED, next);
  }

  openReport(node, cx) {
    const report = this.report = { name: node.name, text: null, error: null }, machine = this.now?.space.machine ?? null;
    cx.notify();
    cx.spawn(async (cx) => {
      try { report.text = await readTextFile(node.report, { on: machine }) ?? ""; }
      catch (e) { report.error = String(e.message ?? e); }
      if (this.report === report) cx.notify();
    });
  }

  tones(t) {
    return { done: t.ansi2, fail: t.ansi9, blocked: t.ansi9, working: t.ansi12, unclear: t.muted, todo: t.dim };
  }

  mark(state, t, size = 14) {
    const icon = { done: "done", fail: "fail", blocked: "fail", working: "working" }[state] ?? "todo";
    return svg(`mods/run-graph/${icon}.svg`).size(size).flex_none().text_color(this.tones(t)[state] ?? t.dim)
      .when(state === "working", (el) => el.spin(1100));
  }

  button(id, label, main, t, action) {
    return h_flex().id(id).h(26).px(10).flex_none().items_center().rounded(6).cursor_pointer().text_size(11.5)
      .bg(main ? t.solid : t.selected).text_color(main ? t.solid_foreground : t.foreground)
      .hover((s) => main ? s.opacity(0.88) : s.bg(t.hover)).on_click(action).child(label);
  }

  header(t, children) {
    return h_flex().h(props()?.bare === true ? 32 : 42).flex_none().px(14).gap(8).items_center().text_size(12.5).children(children);
  }

  rail(r, t) {
    const x = (lane) => FIRST + lane * LANE, tones = this.tones(t);
    const color = r.tone === "done" ? `${t.ansi2}80` : tones[r.tone];
    const pen = () => r.tone === "todo" ? PathBuilder.stroke(2).dash_array([3, 4]) : PathBuilder.stroke(2);
    const paint = (path) => globalThis.window.paint_path(path.build(), color).absolute();
    if (r.kind === "line") {
      const el = paint(pen().move_to(1, 0).line_to(1, "100%")).left(x(r.lane) - 1).w(2).top(r.start === "mark" ? MARK : 0);
      return r.end === "mark" ? el.h(MARK) : el.bottom(0);
    }
    const left = Math.min(r.lane, r.to), wide = Math.abs(r.to - r.lane) * LANE;
    const [a, b] = r.to > r.lane ? [1, wide + 1] : [wide + 1, 1];
    return paint(pen().move_to(a, 0).cubic_bezier_to(b, MARK, a, MARK * 0.75, b, MARK * 0.25)).left(x(left) - 1).top(0).w(wide + 2).h(MARK);
  }

  node(n, width, t) {
    const key = `${this.data.run}/${n.id}`, can = n.list.length > 0 || n.terminal || n.report, open = can && this.opened[key];
    const left = FIRST + width * LANE - 2;
    const quiet = n.state === "todo";
    return v_flex().id(`run-node-${n.id}`).relative().w_full().flex_none().rounded(8).when(open, (el) => el.bg(t.raised))
      .children(n.rails.map((r) => this.rail(r, t)))
      .child(div().absolute().left(FIRST + n.lane * LANE - 7).top(MARK - 7).size(14).rounded(7).bg(open ? t.raised : t.background).child(this.mark(n.state, t)))
      .child(v_flex().id(`run-row-${n.id}`).w_full().h(ROW).pl(left).pr(10).pt(7).gap(1).rounded(8)
        .when(can, (el) => el.cursor_pointer().hover((s) => s.bg(`${t.foreground}0d`))
          .on_click((_e, cx) => { this.opened[key] = !open; cx.notify(); }))
        .child(h_flex().gap(10).items_center()
          .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(quiet ? t.dim : t.foreground).child(n.name))
          .child(div().flex_none().text_size(11.5).text_color(t.muted).child(n.time)))
        .child(div().w_full().truncate().text_size(11.5).text_color(["fail", "blocked"].includes(n.state) ? t.ansi9 : quiet ? t.dim : t.muted).child(n.sub)))
      .when(open, (el) => el.child(v_flex().w_full().pl(left).pr(10).pb(11).pt(2).gap(6).text_size(11.5).text_color(t.muted)
        .children(n.list.map((c) => h_flex().gap(8).items_start()
          .when(Boolean(c.state), (row) => row.child(div().pt(2).flex_none().child(this.mark(c.state, t, 12))))
          .child(div().flex_1().min_w(0).child(c.text))))
        .when(Boolean(n.terminal || n.report), (box) => box.child(h_flex().flex_wrap().gap(6).pt(3)
          .when(Boolean(n.terminal), (row) => row.child(this.button(`run-go-${n.id}`, "Go to terminal", false, t, () => goTo(n.terminal))))
          .when(Boolean(n.report), (row) => row.child(this.button(`run-report-${n.id}`, "Open report", false, t, (_e, cx) => this.openReport(n, cx))))))));
  }

  pull(p, main, t) {
    return h_flex().h(PULL).flex_none().px(14).gap(10).items_center()
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(12.5).child(`#${p.number} ${p.title}`))
        .child(div().truncate().text_size(11.5).text_color(p.ci?.failed && p.state === "OPEN" ? t.ansi9 : t.muted).child(pullState(p))))
      .child(this.button(`run-pr-${p.number}`, "Open", main, t, (_e, cx) => cx.open_url(p.url)));
  }

  message(t, title, text) {
    return v_flex().size_full().child(this.header(t, [div().font_medium().child("Run")]))
      .child(v_flex().px(14).py(12).gap(6).child(div().text_size(14).child(title)).child(div().text_size(12).text_color(t.muted).child(text)));
  }

  renderReport(t) {
    const r = this.report;
    return v_flex().size_full().min_h(0)
      .child(this.header(t, [
        div().id("run-back").size(24).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer().text_size(16).text_color(t.muted)
          .accessibility_label("Back to the run").hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.report = null; cx.notify(); }).child("‹"),
        div().flex_1().min_w(0).truncate().child(`${r.name} report`),
      ]))
      .child(v_flex().id("run-report").flex_1().min_h(0).overflow_y_scrollbar().px(14).py(10).text_size(12.5)
        .child(r.error || r.text === null || !r.text
          ? div().text_color(r.error ? t.ansi9 : t.dim).child(r.error ? `Cannot read the report: ${r.error}` : r.text === null ? "Loading…" : "The report is empty.")
          : TextView.markdown("run-report-text", r.text).selectable()));
  }

  render(cx) {
    this.sync(cx);
    const t = theme();
    if (this.report) return this.renderReport(t).bg(t.background).text_color(t.foreground);
    const place = this.now?.space.machine ?? "this computer";
    const m = this.model();
    const page = m ? this.renderRun(m, t)
      : this.error ? this.message(t, "Cannot read the run", `${place}: ${this.error}`)
      : !this.data && !checking() ? this.message(t, "Looking for a run…", "")
      : this.data && !this.data.root ? this.message(t, "No Software Factory here", `Its folder was not found on ${place}. Set "root" in this block's props if it is somewhere else.`)
      : this.message(t, "No run in this space", "Start one with /sf:run and a ticket or a request. Its steps show up here.");
    return page.bg(t.background).text_color(t.foreground);
  }

  renderRun(m, t) {
    const pulls = this.pulls[this.data.run] ?? { prs: [] };
    return v_flex().size_full().min_h(0)
      .child(this.header(t, [
        div().font_medium().child("Run"),
        div().min_w(0).truncate().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10.5).text_color(t.muted).child(this.data.ticket),
        div().flex_1(),
        div().flex_none().text_size(11.5).text_color(this.error ? t.ansi9 : t.dim).child(this.error ? "Not updating" : m.total),
      ]))
      .child(v_flex().flex_none().px(14).pt(8).pb(13).gap(4).border_b(1).border_color(t.border).when(m.status === "blocked", (el) => el.bg(`${t.ansi9}1c`))
        .child(div().text_size(15.5).child(m.title))
        .when(Boolean(m.text), (el) => el.child(div().text_size(12).text_color(t.muted).child(m.text)))
        .when(Boolean(m.go), (el) => el.child(h_flex().pt(6).child(this.button("run-go", m.goLabel, m.status === "blocked", t, () => goTo(m.go))))))
      .child(v_flex().id("run-graph").flex_1().min_h(0).overflow_y_scrollbar().px(6).pt(6).pb(12)
        .children(m.nodes.map((n) => this.node(n, m.lanes, t))))
      .when(Boolean(pulls.prs.length || pulls.error), (el) => el.child(v_flex().flex_none().border_t(1).border_color(t.border)
        .when(pulls.prs.length > 0, (box) => box.child(v_flex().id("run-pulls").h(Math.min(pulls.prs.length, 3.5) * PULL).overflow_y_scrollbar()
          .children(pulls.prs.map((p) => this.pull(p, m.status === "done" && p.state === "OPEN", t)))))
        .when(Boolean(pulls.error), (box) => box.child(div().px(14).py(9).text_size(11.5).text_color(t.muted).child(`Pull requests not read: ${pulls.error}`)))));
  }
}
