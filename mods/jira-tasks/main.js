import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, InputState, Input, TextView } from "gpui-base";
import { focused, spaces, panes, terminals, exec, appHome, theme, layout, run, checking, props, shared, setShared, settings, window, nextCommand } from "herdr";

// Two copies: the sidebar row ({part: "item"}) reads Jira and shares the list, the view draws it.
const SCRIPT = () => `${appHome()}/mods/jira-tasks/jira.py`;
const DATA = "jira-tasks.data"; // {at, site, tasks, error, text}
const ASK = "jira-tasks.ask"; // when someone last asked for a fresh list
const REFRESH_WAIT = 10000;
const PANEL = "jira-tasks.panel"; // width of the open ticket
const PANEL_WIDTH = 440, PANEL_MIN = 320, LIST_MIN = 320;
const EVERY = 5 * 60000, UNSET_EVERY = 15000, STALE = 60000;
const ICON = "mods/jira-tasks/tasks.svg";

function findNode(node, id) {
  if (!node || node.id === id) return node ?? null;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

const showing = () => findNode(layout(), "sheet-body")?.active === "tasks";
const show = (child) => run("layout.select", { stack: "sheet-body", child });
const leave = () => {
  show("main");
  const pane = focused()?.pane;
  if (pane) run("pane.focus", { pane });
};

async function jira(...args) {
  const r = await exec("python3", [SCRIPT(), ...args], { timeout: 120000 });
  if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").at(-1) || `exit ${r.code}`);
  return JSON.parse(r.stdout);
}

function ago(ms) {
  if (!ms) return "";
  const m = Math.floor(Math.max(0, Date.now() - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : m <= 43200 ? `${Math.floor(m / 1440)}d ago` : `${Math.floor(m / 43200)}mo ago`;
}

function day(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// The space named after a ticket, and what its run is doing: live agents first, then the Run panel's last word.
function links() {
  const all = panes(), live = terminals().filter((x) => x.state === "live" && x.labels?.["sf.task"]);
  return spaces().map((s) => {
    const tabs = new Set(s.tabs.map((x) => x.id)), prefix = s.machine ? `${s.machine}/` : "";
    const mine = new Map(all.filter((p) => tabs.has(p.tab) && p.terminal).map((p) => [p.terminal, p]));
    const agents = live.filter((x) => mine.has(x.address) || (x.address.startsWith(prefix) && prefix + x.labels["herdr.space"] === s.id));
    const label = (x) => mine.get(x.address)?.name || x.name || x.labels["sf.role"] || "An agent";
    const asks = agents.filter((x) => x.status === "blocked"), busy = agents.filter((x) => x.status === "working");
    const last = shared("run-graph.states")?.[s.id];
    const [state, text] = asks.length ? ["blocked", asks.length > 1 ? `${asks.length} agents need you` : `${label(asks[0])} needs you`]
      : busy.length ? ["working", busy.length > 1 ? `${busy.length} agents running` : `${label(busy[0])} running`]
      : last === "blocked" ? ["blocked", "Needs you"] : last === "done" ? ["done", "Finished"] : last === "working" ? ["working", "In progress"] : [null, "No run"];
    return { id: s.id, name: s.name.toUpperCase(), state, text };
  });
}

const linkOf = (key, list) => list.find((s) => new RegExp(`(^|[^A-Z0-9])${key}(?![0-9])`).test(s.name));
const tone = (t, state) => ({ blocked: t.ansi9, working: t.ansi12, done: t.ansi2 })[state] ?? t.dim;
const PRIORITY = { blocker: "ansi9", highest: "ansi9", critical: "ansi9", major: "ansi3", high: "ansi3", medium: "ansi14", normal: "ansi14", minor: "ansi12", low: "ansi12", trivial: "dim", lowest: "dim" };
const priorityTone = (t, name) => t[PRIORITY[String(name ?? "").trim().toLowerCase()]] ?? t.muted;
const STATUS = [[/block|hold|reject/i, "ansi9"], [/progress/i, "ansi12"], [/review/i, "ansi13"], [/test|\bqa\b/i, "ansi14"], [/approved|ready/i, "ansi10"]];
const statusTone = (t, name, category) => t[STATUS.find(([re]) => re.test(name))?.[1]] ?? (category === "indeterminate" ? t.ansi12 : t.muted);
// Types keep their Jira names. The level (1 epic, -1 sub-task) tells the kind when a site renamed them.
const KINDS = { epic: "ansi13", story: "ansi10", bug: "ansi9", subtask: "ansi14", task: "ansi12" };
const kindOf = (x) => x.level > 0 || /epic/i.test(x.type) ? "epic" : x.level < 0 ? "subtask" : /story/i.test(x.type) ? "story" : /bug|defect/i.test(x.type) ? "bug" : "task";
const typeTone = (t, x) => t[KINDS[kindOf(x)]] ?? t.muted;
const typeIcon = (t, x) => svg(`mods/jira-tasks/type-${kindOf(x)}.svg`).size(14).flex_none().text_color(typeTone(t, x));
const pip = (t, state) => div().size(6).flex_none().rounded(3).bg(tone(t, state));

// Statuses keep their Jira names. Work under way comes first, then what has not started.
function groups(tasks) {
  const by = new Map();
  for (const x of tasks) by.set(x.status, [...(by.get(x.status) ?? []), x]);
  const rank = ([name, list]) => (list[0].category === "indeterminate" ? 0 : 2) + (/progress/i.test(name) ? 0 : 1);
  return [...by].sort((a, b) => rank(a) - rank(b) || a[0].localeCompare(b[0]));
}

export default class Tickets extends View {
  init(_props, cx) {
    this.part = props()?.part === "item" ? "item" : "view";
    if (this.part === "item") {
      if (checking()) return;
      this.read(cx);
      cx.timer.every(UNSET_EVERY, (cx) => {
        const data = shared(DATA);
        if (window()?.visible === false) return;
        if (data?.error === "setup" || (shared(ASK) ?? 0) > (this.tried ?? 0) || Date.now() - (this.tried ?? 0) >= EVERY) this.read(cx);
      });
      return;
    }
    this.open = null; this.details = {}; this.query = ""; this.typing = false;
    this.handle = cx.focus_handle(); this.scroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "Search tickets" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); cx.notify(); });
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    if (checking()) return;
    cx.timer.every(60000, (cx) => { if (showing() && window()?.visible !== false) cx.notify(); });
    cx.spawn(async () => { for (;;) if (await nextCommand() === "focus") this.handle.focus(); });
  }

  read(cx) {
    if (this.reading) return;
    this.reading = true; this.tried = Date.now();
    cx.spawn(async (cx) => {
      let next;
      try { next = await jira("list"); }
      catch (e) { next = { error: "other", text: String(e.message ?? e) }; }
      const old = shared(DATA) ?? {};
      // A failed read keeps the last list and its time.
      const data = next.error ? { ...old, error: next.error, text: next.text } : { ...next, at: Date.now() };
      if (next.error === "setup") Object.assign(data, { tasks: null, at: null });
      if (JSON.stringify(data) !== JSON.stringify(old)) setShared(DATA, data);
      this.reading = false;
      cx.notify();
    });
  }

  renderItem(t, cx) {
    if (!checking() && (shared(ASK) ?? 0) > (this.tried ?? 0)) this.read(cx);
    const on = showing(), data = shared(DATA), tasks = data?.tasks, list = links();
    const width = findNode(layout(), "sidebar")?.size?.px ?? 268, narrow = width < 160;
    const states = (tasks ?? []).map((x) => linkOf(x.key, list)?.state), state = states.includes("blocked") ? "blocked" : null;
    return h_flex().size_full().px(narrow ? 0 : 8).items_center().when(narrow, (el) => el.justify_center())
      .child(h_flex().id("tasks-item").h(30).px(8).gap(9).items_center().rounded(7).cursor_pointer().text_size(13).when(!narrow, (el) => el.w_full())
        .accessibility_label("Tickets").when(narrow, (el) => el.tooltip("Tickets"))
        .text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click(() => { show("tasks"); if (Date.now() - (this.tried ?? 0) > STALE) setShared(ASK, Date.now()); })
        .child(svg(ICON).size(16).flex_none())
        .when(!narrow, (el) => el.child(div().flex_1().min_w(0).truncate().child("Tickets")))
        .when(Boolean(state), (el) => el.child(pip(t, state)))
        .when(!narrow && Boolean(tasks), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(`${tasks.length}`))));
  }

  found() {
    const q = this.query.trim().toLowerCase();
    return groups((shared(DATA)?.tasks ?? []).filter((x) => `${x.key} ${x.title} ${x.type ?? ""}`.toLowerCase().includes(q)));
  }

  toggle(task, cx) {
    this.open = this.open === task.key ? null : task.key;
    this.at = task.key;
    if (this.open) this.load(task, cx);
    cx.notify();
  }

  load(task, cx) {
    const old = this.details[task.key];
    if (checking() || (old && !old.error && old.updated === task.updated)) return;
    const slot = this.details[task.key] = { updated: task.updated };
    cx.spawn(async (cx) => {
      try {
        const r = await jira("issue", task.key);
        Object.assign(slot, r.error ? { error: r.text } : { data: r });
      } catch (e) { slot.error = String(e.message ?? e); }
      cx.notify();
    });
  }

  key(e, cx) {
    const flat = this.found().flatMap(([, list]) => list), i = flat.findIndex((x) => x.key === this.at);
    if (e.key === "escape") {
      if (this.typing) this.handle.focus();
      else if (this.open) this.open = null;
      else leave();
    } else if (this.typing) return;
    else if (e.key === "down") this.at = flat[Math.min(flat.length - 1, i + 1)]?.key;
    else if (e.key === "up") this.at = flat[Math.max(0, i - 1)]?.key;
    else if (e.key === "enter" && flat[i]) this.toggle(flat[i], cx);
    else return;
    this.reveal();
    cx.stop_propagation();
    cx.notify();
  }

  // The list's children: the column titles, then each status and its tickets.
  reveal() {
    let i = 0;
    for (const [, items] of this.found()) {
      i++;
      for (const x of items) if (++i && x.key === this.at) return this.scroll.scroll_to_item(i);
    }
  }

  button(id, label, main, t, action) {
    return h_flex().id(id).h(28).px(12).flex_none().items_center().rounded(6).cursor_pointer().text_size(11.5)
      .bg(main ? t.solid : t.selected).text_color(main ? t.solid_foreground : t.foreground)
      .hover((s) => main ? s.opacity(0.88) : s.bg(t.hover)).on_click(action).child(label);
  }

  badge(label, color, icon) {
    return h_flex().h(20).px(8).gap(6).flex_none().items_center().rounded(5).bg(`${color}22`).text_color(color)
      .child(icon ?? div().size(6).flex_none().rounded(3).bg(color)).child(label);
  }

  goTo(space) { leave(); run("space.select", { id: space.id }); }

  note(t, title, text, button) {
    return v_flex().px(18).py(14).gap(6).max_w(460).child(div().text_size(15).child(title))
      .child(div().text_size(12.5).text_color(t.muted).child(text)).when(Boolean(button), (el) => el.child(h_flex().pt(8).child(button)));
  }

  refresh(cx) {
    this.asked = Date.now();
    setShared(ASK, this.asked);
    cx.timer.after(REFRESH_WAIT, (cx) => cx.notify());
    cx.notify();
  }

  refreshButton(t, at) {
    const busy = (this.asked ?? 0) > (at ?? 0) && Date.now() - this.asked < REFRESH_WAIT;
    return div().id("tasks-refresh").size(28).flex_none().flex().items_center().justify_center().rounded(7).border_1().border_color(t.border)
      .cursor_pointer().accessibility_label("Refresh tickets").tooltip(busy ? "Refreshing…" : "Refresh tickets").text_color(busy ? t.accent : t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { if (!busy) this.refresh(cx); })
      .child(svg("mods/jira-tasks/refresh.svg").size(14));
  }

  setup() {
    leave();
    run("tab.new", { name: "Jira setup", argv: ["python3", SCRIPT(), "setup"] });
  }

  // Column widths shared by the titles and the rows; a narrow list keeps the type icon, key, title and dot.
  // The type's name (cells[5]) needs more room than the other columns, so it is null until there is some.
  row(t, wide, cells, el) {
    return el.px(8).gap(14).items_center()
      .child(h_flex().w(114).flex_none().gap(8).items_center().child(div().w(14).flex_none().children(cells[6] ? [cells[6]] : [])).child(div().flex_1().min_w(0).truncate().child(cells[0])))
      .when(cells[5] != null, (r) => r.child(div().w(66).flex_none().truncate().child(cells[5]))).child(div().flex_1().min_w(0).truncate().child(cells[1]))
      .child(h_flex().w(wide ? 170 : 8).flex_none().gap(7).items_center().children(wide ? cells[2] : cells[2].slice(0, 1)))
      .when(wide, (r) => r.child(div().w(66).flex_none().truncate().child(cells[3])).child(div().w(62).flex_none().text_right().child(cells[4])));
  }

  task(x, wide, typed, list, t) {
    const link = linkOf(x.key, list), on = this.open === x.key;
    const run = link?.state ? [pip(t, link.state), div().min_w(0).truncate().text_color(tone(t, link.state)).child(link.text)] : [];
    return this.row(t, wide, [
      div().text_color(t.muted).child(x.key), div().text_size(12.5).truncate().text_color(t.foreground).child(x.title), run,
      div().text_color(priorityTone(t, x.priority)).child(x.priority), ago(x.updated),
      typed ? div().text_color(typeTone(t, x)).child(x.type ?? "") : null,
      x.type ? div().id(`task-type-${x.key}`).tooltip(x.type).child(typeIcon(t, x)) : null,
    ], h_flex().id(`task-${x.key}`).h(32).flex_none().rounded(7).cursor_pointer().text_size(11.5).text_color(t.muted)
      .border_1().border_color(this.at === x.key && !on ? t.border : on ? t.selected : t.background)
      .when(on, (el) => el.bg(t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { this.handle.focus(); this.toggle(x, cx); }));
  }

  detail(x, list, t) {
    const link = linkOf(x.key, list), slot = this.details[x.key] ?? {}, d = slot.data;
    const quiet = (text, color = t.muted) => div().text_size(12).text_color(color).child(text);
    const fact = (label, value) => h_flex().gap(6).child(quiet(label, t.dim)).child(quiet(value, t.foreground));
    const heading = (label, count) => h_flex().pt(10).pb(4).gap(8).items_center().border_b(1).border_color(t.border)
      .child(div().text_size(13).text_color(t.accent).child(label)).when(Boolean(count), (el) => el.child(quiet(count, t.dim)));
    const text = (id, md) => div().text_size(12.5).child(TextView.markdown(id, md).selectable());
    return v_flex().size_full().min_h(0)
      .child(h_flex().h(44).flex_none().pl(18).pr(10).items_center().justify_between().text_size(11.5).text_color(t.muted).child(x.key)
        .child(div().id("task-close").size(26).flex().items_center().justify_center().rounded(6).cursor_pointer().accessibility_label("Close ticket")
          .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.open = null; cx.notify(); }).child(svg("mods/pane/close.svg").size(13))))
      .child(v_flex().id(`task-body-${x.key}`).flex_1().min_h(0).overflow_y_scrollbar().px(18).pb(18).gap(8)
        .child(div().text_size(16).child(x.title))
        .child(h_flex().flex_wrap().gap(8).items_center().text_size(11.5)
          .when(Boolean(x.type), (el) => el.child(this.badge(x.type, typeTone(t, x), typeIcon(t, x))))
          .child(this.badge(x.status, statusTone(t, x.status, x.category)))
          .when(Boolean(x.priority), (el) => el.child(this.badge(x.priority, priorityTone(t, x.priority)))))
        .child(h_flex().flex_wrap().gap(16).child(fact("Updated", ago(x.updated))).child(fact("Created", day(x.created)))
          .when(Boolean(d?.reporter), (el) => el.child(fact("Reporter", d.reporter))))
        .child(h_flex().my(6).p(11).gap(12).items_center().rounded(8).bg(link?.state ? `${tone(t, link.state)}22` : t.raised)
          .child(v_flex().flex_1().min_w(0).child(div().text_size(12.5).child(link ? link.text : "No space for this ticket"))
            .child(quiet(link ? `Space ${link.name}` : `Name a space ${x.key} to link it here.`)))
          .when(Boolean(link), (el) => el.child(this.button("task-go", "Go to space", true, t, () => this.goTo(link)))))
        .children(slot.error ? [quiet(`Cannot read the ticket: ${slot.error}`, t.ansi9)] : !d ? [quiet("Loading…", t.dim)] : [
          heading("Description"), d.description ? text(`task-text-${x.key}`, d.description) : quiet("No description.", t.dim),
          heading("Comments", d.total > d.comments.length ? `last ${d.comments.length} of ${d.total}` : d.total ? `${d.total}` : ""),
          ...(d.comments.length ? d.comments.map((c, i) => v_flex().pt(4).gap(1).child(h_flex().gap(8).child(quiet(c.by || "Someone", t.ansi12)).child(quiet(ago(c.at), t.dim))).child(text(`task-comment-${x.key}-${i}`, c.text)))
            : [quiet("No comments.", t.dim)]),
        ]))
      .child(h_flex().flex_none().px(18).py(11).gap(8).border_t(1).border_color(t.border)
        .child(this.button("task-jira", "Open in Jira", false, t, (_e, cx) => cx.open_url(`https://${shared(DATA).site}/browse/${x.key}`)))
        .child(this.button("task-copy", this.copied === x.key ? "Copied" : "Copy key", false, t, (_e, cx) => { cx.write_to_clipboard(x.key); this.copied = x.key; cx.notify(); })));
  }

  panelWidth(width) {
    const saved = this.drag?.width ?? shared(PANEL) ?? PANEL_WIDTH;
    return Math.round(Math.max(PANEL_MIN, Math.min(width - LIST_MIN, saved)));
  }

  endDrag(cx) {
    if (!this.drag) return;
    const { width, moved } = this.drag;
    if (moved) setShared(PANEL, width);
    this.drag = null;
    cx.notify();
  }

  handleBar(t, width, panel) {
    return h_flex().id("task-resize").w(7).h_full().flex_none().cursor_col_resize().border_l(1).border_color(this.drag ? t.accent : t.border)
      .hover((s) => s.border_color(t.accent))
      .on_mouse_down("left", (e, cx) => {
        cx.stop_propagation();
        if (e.click_count === 2) { this.drag = null; setShared(PANEL, PANEL_WIDTH); }
        else this.drag = { x: e.position.x, from: panel, width: panel, moved: false };
        cx.notify();
      })
      .on_window_mouse_move((e, cx) => {
        if (!this.drag) return;
        if (e.pressed_button !== "left") return this.endDrag(cx);
        const next = this.drag.from + (this.drag.x - e.position.x) / settings().zoom;
        this.drag.width = Math.round(Math.max(PANEL_MIN, Math.min(width - LIST_MIN, next)));
        this.drag.moved = true;
        cx.notify();
      })
      .on_window_mouse_up("left", (_e, cx) => this.endDrag(cx));
  }

  renderView(t) {
    const data = shared(DATA) ?? {}, tasks = data.tasks, list = links();
    const width = (this.width ?? 1100) / settings().zoom, shown = tasks?.find((x) => x.key === this.open);
    const cover = shown && width < 760, side = shown && !cover, panel = this.panelWidth(width), room = width - (side ? panel : 0), wide = room >= 720, typed = room >= 840;
    if (!side) this.drag = null;
    const trouble = data.error && { offline: "Jira unreachable", auth: "Jira refused the token" }[data.error] || data.text;
    const fresh = trouble && data.error ? `${trouble}${data.at ? `, list from ${ago(data.at)}` : ""}` : data.at ? `Updated ${ago(data.at)}` : "";
    const found = this.found();
    const setup = this.button("tasks-setup", "Set up Jira", true, t, () => this.setup());
    const content = data.error === "setup" ? this.note(t, "Connect to Jira", "It asks for your Jira address, email and an API token (the plain kind, without scopes) in a new tab. They stay in a file on this computer that only you can read, and Herdr only reads from Jira.", setup)
      : data.error === "auth" && !tasks ? this.note(t, "Jira refused the token", "It may have expired. Set it up again with a new one.", setup)
      : !tasks ? this.note(t, data.error ? "Cannot read Jira" : "Loading tickets…", data.text ?? "")
      : !tasks.length ? this.note(t, "No open tickets", "Tickets assigned to you in Jira show up here.")
      : !found.length ? this.note(t, `Nothing matches "${this.query.trim()}"`, "Search looks at ticket keys, titles and types.")
      : v_flex().id("tasks-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).px(10).pb(16)
        .child(this.row(t, wide, ["Ticket", "Title", wide ? ["Run"] : [], "Priority", "Updated", typed ? "Type" : null], h_flex().h(24).flex_none().text_size(11.5).text_color(t.dim)))
        .children(found.flatMap(([status, items]) => [
          h_flex().px(8).pt(14).pb(5).gap(8).flex_none().text_size(11.5).items_center().child(this.badge(status, statusTone(t, status, items[0].category))).child(div().text_color(t.dim).child(`${items.length}`)),
          ...items.map((x) => this.task(x, wide, typed, list, t)),
        ]));
    return h_flex().id("tasks-view").size_full().min_h(0).items_start().bg(t.background).text_color(t.foreground).track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx)).on_size_change(({ width }, cx) => { if (width !== this.width) { this.width = width; cx.notify(); } })
      .when(!cover, (el) => el.child(v_flex().flex_1().min_w(0).h_full().min_h(0)
        .child(h_flex().flex_none().px(18).pt(13).pb(10).gap(12).items_center()
          .child(div().text_size(16).child("Tickets"))
          .child(div().id("tasks-fresh").min_w(0).truncate().text_size(11.5).text_color(trouble && data.error !== "setup" ? t.ansi9 : t.dim).cursor_pointer().tooltip("Refresh")
            .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => this.refresh(cx)).child(data.error === "setup" ? "" : fresh))
          .child(div().flex_1())
          .when(data.error === "auth" && Boolean(tasks), (row) => row.child(setup))
          .when(Boolean(tasks?.length), (row) => row.child(div().id("tasks-search").w(wide ? 220 : 150).h(28).px(10).flex_none().flex().items_center().rounded(7).border_1()
            .border_color(this.typing ? t.accent : t.border).cursor_text().child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground))))
          .when(data.error !== "setup", (row) => row.child(this.refreshButton(t, data.at))))
        .child(content)))
      .when(Boolean(side), (el) => el.child(this.handleBar(t, width, panel)))
      .when(Boolean(shown), (el) => el.child(div().h_full().when(cover, (d) => d.w_full()).when(!cover, (d) => d.w(panel - 7).flex_none())
        .child(this.detail(shown, list, t))));
  }

  render(cx) {
    const t = theme();
    if (this.part === "item") return this.renderItem(t, cx);
    // The view is not drawn while covered, so the tab bar says when it was opened.
    const opened = shared("jira-tasks.shown");
    if (showing() && opened !== this.opened && !checking()) { this.opened = opened; cx.timer.after(0, () => this.handle.focus()); }
    return this.renderView(t);
  }
}
