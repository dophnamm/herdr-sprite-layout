import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, InputState, Input } from "gpui-base";
import { focused, exec, theme, layout, run, checking, props, shared, setShared, settings, window, nextCommand } from "herdr";
import { finder, read, groups, reviewOf, ciOf, keyOf } from "./github.js";

const DATA = "pull-requests.data";
const ASK = "pull-requests.ask";
const EVERY = 5 * 60000, LOOK_EVERY = 15000, STALE = 60000, REFRESH_WAIT = 10000;
const ICON = "mods/pull-requests/pull-requests.svg";

function findNode(node, id) {
  if (!node || node.id === id) return node ?? null;
  for (const child of node.children ?? []) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

const showing = () => findNode(layout(), "sheet-body")?.active === "pull-requests";
const show = (child) => run("layout.select", { stack: "sheet-body", child });
const leave = () => {
  show("main");
  const pane = focused()?.pane;
  if (pane) run("pane.focus", { pane });
};

function ago(ms) {
  if (!ms) return "";
  const m = Math.floor(Math.max(0, Date.now() - ms) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : m <= 43200 ? `${Math.floor(m / 1440)}d ago` : `${Math.floor(m / 43200)}mo ago`;
}

export default class PullRequests extends View {
  init(_props, cx) {
    this.part = props()?.part === "item" ? "item" : "view";
    if (this.part === "item") {
      if (checking()) return;
      this.gh = finder((command, args) => exec(command, args, { timeout: 60000 }));
      this.read(cx);
      cx.timer.every(LOOK_EVERY, (cx) => {
        if (window()?.visible === false) return;
        if ((shared(ASK) ?? 0) > (this.tried ?? 0) || Date.now() - (this.tried ?? 0) >= EVERY) this.read(cx);
      });
      return;
    }
    this.query = ""; this.typing = false;
    this.handle = cx.focus_handle(); this.scroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "Search pull requests" });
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
      const next = await read(this.gh);
      const old = shared(DATA) ?? {};
      const data = next.prs ? { ...next, at: Date.now() } : { ...old, ...next };
      if (JSON.stringify(data) !== JSON.stringify(old)) setShared(DATA, data);
      this.reading = false;
      cx.notify();
    });
  }

  renderItem(t, cx) {
    if (!checking() && (shared(ASK) ?? 0) > (this.tried ?? 0)) this.read(cx);
    const on = showing(), prs = shared(DATA)?.prs;
    const width = findNode(layout(), "sidebar")?.size?.px ?? 268, narrow = width < 160;
    return h_flex().size_full().px(narrow ? 0 : 8).items_center().when(narrow, (el) => el.justify_center())
      .child(h_flex().id("pull-requests-item").h(30).px(8).gap(9).items_center().rounded(7).cursor_pointer().text_size(13).when(!narrow, (el) => el.w_full())
        .accessibility_label("Pull Requests").when(narrow, (el) => el.tooltip("Pull Requests"))
        .text_color(on ? t.foreground : t.muted).when(on, (el) => el.bg(t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click(() => { show("pull-requests"); if (Date.now() - (this.tried ?? 0) > STALE) setShared(ASK, Date.now()); })
        .child(svg(ICON).size(16).flex_none())
        .when(!narrow, (el) => el.child(div().flex_1().min_w(0).truncate().child("Pull Requests")))
        .when(!narrow && Boolean(prs), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(`${prs.length}`))));
  }

  found() {
    return groups(shared(DATA)?.prs ?? [], this.query);
  }

  open(pr, cx) {
    this.at = keyOf(pr);
    if (pr.url?.startsWith("https://")) cx.open_url(pr.url);
    cx.notify();
  }

  key(e, cx) {
    const flat = this.found().flatMap(([, list]) => list), i = flat.findIndex((x) => keyOf(x) === this.at);
    const move = (to) => { this.at = flat[to] && keyOf(flat[to]); };
    if (e.key === "escape") {
      if (this.typing) this.handle.focus();
      else leave();
    } else if (this.typing) return;
    else if (e.key === "down") move(Math.min(flat.length - 1, i + 1));
    else if (e.key === "up") move(Math.max(0, i - 1));
    else if (e.key === "enter" && flat[i]) this.open(flat[i], cx);
    else return;
    this.reveal();
    cx.stop_propagation();
    cx.notify();
  }

  reveal() {
    let i = 0;
    for (const [, items] of this.found()) {
      i++;
      for (const x of items) if (++i && keyOf(x) === this.at) return this.scroll.scroll_to_item(i);
    }
  }

  badge(label, color) {
    return h_flex().h(20).px(8).gap(6).flex_none().items_center().rounded(5).bg(`${color}22`).text_color(color)
      .child(div().size(6).flex_none().rounded(3).bg(color)).child(label);
  }

  note(t, title, text) {
    return v_flex().px(18).py(14).gap(6).max_w(460).child(div().text_size(15).child(title))
      .child(div().text_size(12.5).text_color(t.muted).child(text));
  }

  refresh(cx) {
    this.asked = Date.now();
    setShared(ASK, this.asked);
    cx.timer.after(REFRESH_WAIT, (cx) => cx.notify());
    cx.notify();
  }

  refreshButton(t, at) {
    const busy = (this.asked ?? 0) > (at ?? 0) && Date.now() - this.asked < REFRESH_WAIT;
    return div().id("pull-requests-refresh").size(28).flex_none().flex().items_center().justify_center().rounded(7).border_1().border_color(t.border)
      .cursor_pointer().accessibility_label("Refresh pull requests").tooltip(busy ? "Refreshing…" : "Refresh pull requests").text_color(busy ? t.accent : t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { if (!busy) this.refresh(cx); })
      .child(svg("mods/pull-requests/refresh.svg").size(14));
  }

  row(wide, cells, el) {
    return el.px(8).gap(14).items_center()
      .child(div().w(56).flex_none().truncate().child(cells[0])).child(cells[1])
      .child(div().w(wide ? 120 : 8).flex_none().child(cells[2])).child(div().w(wide ? 70 : 8).flex_none().child(cells[3]))
      .child(div().w(62).flex_none().text_right().child(cells[4]));
  }

  pull(x, wide, t) {
    const key = keyOf(x);
    const state = (id, [text, color]) => wide ? div().truncate().text_color(t[color]).child(text)
      : div().id(`${id}-${key}`).size(8).rounded(4).bg(t[color]).accessibility_label(text).tooltip(text);
    return this.row(wide, [
      `#${x.number}`,
      h_flex().flex_1().min_w(0).gap(7).items_center()
        .when(x.draft, (el) => el.child(this.badge("Draft", t.muted)))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(x.title)),
      state("review", reviewOf(x)), state("ci", ciOf(x)), ago(x.updated),
    ], h_flex().id(`pull-${key}`).h(32).flex_none().rounded(7).cursor_pointer().text_size(11.5).text_color(t.muted)
      .border_1().border_color(this.at === key ? t.border : t.background).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.handle.focus(); this.open(x, cx); }));
  }

  renderView(t) {
    const data = shared(DATA) ?? {}, prs = data.prs, found = this.found();
    const wide = (this.width ?? 1100) / settings().zoom >= 720;
    const fresh = data.error ? `${data.text}${data.at ? `, list from ${ago(data.at)}` : ""}` : data.at ? `Updated ${ago(data.at)}` : "";
    const content = !prs ? this.note(t, data.error ? "Cannot read pull requests" : "Loading pull requests…", data.text ?? "")
      : !prs.length ? this.note(t, "No open pull requests", "Pull requests you opened show up here.")
      : !found.length ? this.note(t, `Nothing matches "${this.query.trim()}"`, "Search looks at repositories, numbers and titles.")
      : v_flex().id("pull-requests-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).px(10).pb(16)
        .child(this.row(wide, ["Number", div().flex_1().min_w(0).child("Title"), wide ? "Review" : "", wide ? "CI" : "", "Updated"], h_flex().h(24).flex_none().text_size(11.5).text_color(t.dim)))
        .children(found.flatMap(([repo, items]) => [
          h_flex().px(8).pt(14).pb(5).gap(8).flex_none().text_size(11.5).items_center().child(this.badge(repo, t.ansi12)).child(div().text_color(t.dim).child(`${items.length}`)),
          ...items.map((x) => this.pull(x, wide, t)),
        ]));
    return v_flex().id("pull-requests-view").size_full().min_h(0).bg(t.background).text_color(t.foreground).track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx)).on_size_change(({ width }, cx) => { if (width !== this.width) { this.width = width; cx.notify(); } })
      .child(h_flex().flex_none().px(18).pt(13).pb(10).gap(12).items_center()
        .child(div().flex_none().text_size(16).child("Pull Requests"))
        .child(div().id("pull-requests-fresh").min_w(0).truncate().text_size(11.5).text_color(data.error ? t.ansi9 : t.dim).cursor_pointer().tooltip(data.error ? fresh : "Refresh")
          .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => this.refresh(cx)).child(fresh))
        .child(div().flex_1())
        .when(Boolean(prs?.length), (row) => row.child(div().id("pull-requests-search").w(wide ? 220 : 170).h(28).px(10).flex_none().flex().items_center().rounded(7).border_1()
          .border_color(this.typing ? t.accent : t.border).cursor_text().child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground))))
        .child(this.refreshButton(t, data.at)))
      .child(content);
  }

  render(cx) {
    const t = theme();
    if (this.part === "item") return this.renderItem(t, cx);
    const opened = shared("pull-requests.shown");
    if (showing() && opened !== this.opened && !checking()) { this.opened = opened; cx.timer.after(0, () => this.handle.focus()); }
    return this.renderView(t);
  }
}
