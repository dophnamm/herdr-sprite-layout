// Turns what run.py read into rows and rails. No host calls, so it runs in plain node too.

const JUDGES = ["verify", "security"];
const WORKERS = ["impl", "fix"];
const MAX_LANE = 5;

export function span(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return "";
  const m = Math.floor(Math.max(0, seconds) / 60);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d`;
}

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const names = (list) => list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;

function agentNode(a, live, now) {
  const status = live[a.id];
  const node = {
    id: a.id, name: a.label, role: a.role, verdict: a.verdict, start: a.started ?? a.ended ?? 0, report: a.report, terminal: status ? a.address : null,
    list: [
      ...(a.criteria ?? []).map((c) => ({ state: c.ok == null ? "unclear" : c.ok ? "done" : "fail", text: `${c.n}. ${c.text || (c.ok ? "Passed" : "Failed")}` })),
      ...(a.blocking ?? []).map((text) => ({ state: "fail", text })),
    ],
  };
  if (a.ended != null) {
    const failed = a.criteria?.filter((c) => c.ok === false) ?? [];
    node.end = a.ended;
    node.time = a.started == null ? "" : span(a.ended - a.started);
    if (a.verdict === "FAIL") {
      node.state = "fail";
      node.sub = failed.length ? `Failed: ${failed[0].text || `criterion ${failed[0].n}`}` : a.blocking?.length ? `Failed: ${a.blocking[0]}` : "Failed";
    } else if (JUDGES.includes(a.role)) {
      node.state = a.verdict === "PASS" ? "done" : "unclear";
      node.sub = a.verdict !== "PASS" ? "Report written, no clear verdict in it"
        : a.criteria.length > 1 && a.criteria.every((c) => c.ok) ? `All ${a.criteria.length} criteria passed` : "Passed";
    } else {
      node.state = "done";
      node.sub = a.summary || (a.verdict === "PASS" ? `${a.criteria.length > 1 ? `All ${a.criteria.length} criteria` : "Criteria"} passed` : "Report written");
    }
    return node;
  }
  node.time = status && a.started != null ? span(now - a.started) : "";
  node.end = status ? Infinity : node.start;
  node.state = status === "working" ? "working" : status === "blocked" ? "blocked" : "unclear";
  node.sub = status === "working" ? "Running" : status === "blocked" ? "Waiting for you"
    : status ? "Idle, no report yet" : "Closed without a report";
  return node;
}

// What a step follows: every step that ended before it began, minus those another such step already follows.
function follows(node, earlier) {
  const before = earlier.filter((e) => e.end <= node.start || node.start === Infinity);
  return before.filter((e) => !before.some((c) => c !== e && e.end <= c.start));
}

function pullState(p) {
  if (p.state === "MERGED") return "Merged";
  if (p.state === "CLOSED") return "Closed";
  const { passed = 0, failed = 0, running = 0 } = p.ci ?? {}, all = passed + failed + running;
  const ci = failed ? `CI failed: ${failed} of ${all}` : running ? `CI running: ${passed} of ${all} passed` : passed ? "CI passed" : "no CI yet";
  return `${p.draft ? "Draft" : "Open"}, ${ci}${p.review === "APPROVED" ? ", approved" : p.review === "CHANGES_REQUESTED" ? ", changes requested" : ""}`;
}

// A pull request is opened before the verifier runs, so an open one proves nothing: its CI has to be green too.
function ciState(prs) {
  const open = prs.filter((p) => p.state === "OPEN"), sum = (k) => open.reduce((n, p) => n + (p.ci?.[k] ?? 0), 0);
  if (!open.length) return null;
  return sum("failed") ? "failed" : sum("running") ? "running" : open.every((p) => p.ci?.passed) ? "passed" : "none";
}

// A verdict that is not a pass stands until the same kind of judge runs again, or a fix is judged after it.
function standing(judges, agents) {
  return judges.filter((j) => {
    if (j.state === "done") return false;
    const later = agents.filter((a) => a.start >= j.end);
    return !later.some((a) => a.role === j.role || (JUDGES.includes(a.role) && later.some((w) => WORKERS.includes(w.role) && w.start < a.start)));
  });
}

function assess(data, agents, pulls) {
  const folder = data.task?.folder, prs = pulls.prs ?? [], judges = agents.filter((a) => JUDGES.includes(a.role));
  const judge = judges.at(-1), worker = agents.findLast((a) => WORKERS.includes(a.role));
  const fast = !judge && !agents.some((a) => a.role === "impl") && worker?.role === "fix";
  const recheck = Boolean(worker && !fast && (!judge || worker.start > judge.start));
  const checked = agents.length > 0 && agents.every((a) => a.end !== Infinity) && !recheck
    && (fast ? worker.verdict === "PASS" && worker === agents.at(-1) : Boolean(judge) && !standing(judges, agents).length);
  const open = prs.filter((p) => p.state === "OPEN"), ci = ciState(prs);
  const merged = !open.length && prs.some((p) => p.state === "MERGED") && (checked || folder === "completed");
  return { folder, prs, open, ci, judge, recheck, checked, merged, error: pulls.error,
    ready: checked && open.length > 0 && open.every((p) => !p.draft) && ci === "passed" };
}

function tail(is) {
  const { folder, prs, open, ci, checked, merged } = is, steps = [], numbers = names(prs.map((p) => `#${p.number}`));
  if (!["completed", "cancelled", "blocked"].includes(folder) && is.recheck)
    steps.push({ id: "next-verify", name: "Verify", state: "todo", sub: is.judge ? "Checks the fix" : "Checks every criterion" });
  if (folder === "cancelled") return steps;
  const closed = folder === "completed" || merged, delivered = closed || is.ready;
  const waits = { failed: "CI failed", running: "CI running", none: "no CI reported", passed: "getting ready" }[ci] ?? "getting ready";
  steps.push({
    id: "deliver", name: "Deliver", state: delivered ? "done" : !checked ? "todo" : ci === "failed" ? "fail" : ci === "none" || is.error ? "unclear" : "working",
    sub: prs.length ? `${numbers} ${delivered ? "ready" : checked ? waits : open.length ? "open, waits for a passing check" : prs.some((p) => p.state === "MERGED") ? "merged, more to come" : "closed"}`
      : delivered ? "Task completed" : checked ? "Preparing the pull request" : folder === "blocked" ? "Waits for a passing check" : "Marks the pull request ready",
  });
  steps.push({
    id: "review", name: "Follow review", state: closed ? "done" : delivered ? "working" : "todo",
    sub: merged ? "Merged" : closed ? "Done" : delivered && open.length === 1 ? pullState(open[0]) : "CI and review comments",
  });
  return steps;
}

function headline(data, nodes, is, coordinator) {
  const { folder, prs, open, ci, judge } = is, agents = nodes.filter((n) => n.role);
  const asking = agents.filter((n) => n.state === "blocked"), busy = agents.filter((n) => n.state === "working");
  const rounds = agents.filter((n) => n.red).length, rows = data.decisions ?? [], last = rows.at(-1);
  const verdict = judge?.state === "done" ? `${judge.name}: ${judge.sub.toLowerCase()}.` : "";
  const pull = is.error ? "Pull requests could not be read, so CI is unknown." : open.length ? `${open.length === 1 ? pullState(open[0]) : `${open.length} pull requests open`}.` : "";
  const text = [verdict, pull].filter(Boolean).join(" ");
  const lead = coordinator ? { go: coordinator.address, goLabel: "Go to coordinator" } : {};
  if (folder === "blocked") {
    const row = rows.findLast((r) => /block|stop/i.test(`${r.phase} ${r.decision} ${r.result}`)) ?? last;
    return { status: "blocked", title: rounds && judge?.state === "fail" ? `Stopped after ${plural(rounds, "fix round")}` : "Blocked",
      text: row ? row.why || row.decision : "The reason is in the task file.", ...lead };
  }
  if (folder === "cancelled") return { status: null, title: "Cancelled", text: last?.why || "This task was cancelled." };
  if (asking.length) return { status: "blocked", title: `${names(asking.map((n) => n.name))} ${asking.length > 1 ? "need" : "needs"} you`,
    text: "The terminal is waiting for an answer.", go: asking[0].terminal, goLabel: "Go to terminal" };
  if (busy.length) {
    const n = busy.at(-1), afterFix = agents.some((a) => a.red);
    const title = n.role === "verify" ? (afterFix ? "Checking the fix" : "Checking the result") : n.role === "security" ? "Checking security"
      : n.role === "select" ? "Picking a candidate" : n.red ? `Fixing what ${n.after} found` : WORKERS.includes(n.role) ? "Implementing" : `Running ${n.name}`;
    return { status: "working", title, text: busy.length > 1 ? `${names(busy.map((b) => b.name))} are running.`
      : `${n.name} has been running for ${n.time === "<1m" ? "less than a minute" : n.time}.` };
  }
  if (coordinator?.status === "blocked") return { status: "blocked", title: "The coordinator needs you", text: "Its terminal is waiting for an answer.", ...lead };
  if (is.merged) return { status: "done", title: "Merged", text };
  if (is.checked || folder === "completed") {
    if (ci === "failed") return { status: coordinator?.status === "working" ? "working" : null, title: "CI failed", text, ...lead };
    if (ci === "running") return { status: "working", title: "Waiting for CI", text };
    if (is.ready) return { status: "done", title: "Ready for you to review", text };
    if (folder === "completed") return { status: ci === "none" || is.error ? null : "done", title: "Completed", text: text || "The task is completed." };
    if (ci === "none" || is.error) return { status: null, title: "Checks passed, CI unknown", text, ...lead };
  }
  if (coordinator?.status === "working") return { status: "working", title: agents.length ? "Choosing the next step" : "Framing the task", text: last?.decision || "The coordinator is working." };
  return { status: null, title: agents.length ? "No agent is running" : "Not started", text: last?.decision || (agents.length ? "" : "The coordinator has not started an agent yet."), ...lead };
}

function lanes(nodes) {
  nodes.forEach((n, i) => {
    const taken = new Set(nodes.slice(0, i).filter((e) => e.end > n.start && n.start !== Infinity).map((e) => e.lane));
    let lane = n.red ? 1 : 0;
    while (taken.has(lane) && lane < MAX_LANE) lane++;
    n.lane = lane;
  });
}

// Each row draws its own share of every edge, so a row may grow without moving the others' rails.
// Pieces: line (top/mark to mark/bottom) in one lane, or a bend from one lane at the top to another at the mark.
function rails(nodes) {
  nodes.forEach((n) => { n.rails = []; });
  const at = new Map(nodes.map((n, i) => [n.id, i]));
  nodes.forEach((n, to) => {
    for (const id of n.from) {
      const from = at.get(id), a = nodes[from].lane, b = n.lane;
      const tone = n.red ? "fail" : n.state === "todo" ? "todo" : n.state === "working" ? "working" : "done";
      const line = (row, lane, start, end) => nodes[row].rails.push({ kind: "line", lane, start, end, tone });
      const clear = (lane) => !nodes.slice(from + 1, to).some((m) => m.lane === lane);
      const turn = a === b || clear(a) || !clear(b) ? to : from + 1;
      line(from, a, "mark", "bottom");
      for (let r = from + 1; r < turn; r++) line(r, a, "top", "bottom");
      if (a === b) line(to, a, "top", "mark");
      else {
        nodes[turn].rails.push({ kind: "bend", lane: a, to: b, tone });
        if (turn < to) {
          line(turn, b, "mark", "bottom");
          for (let r = turn + 1; r < to; r++) line(r, b, "top", "bottom");
          line(to, b, "top", "mark");
        }
      }
    }
  });
}

/** data: run.py's `show`. live: {agent id: status} for agents whose terminal still runs. pulls: what `prs` read. coordinator: {address, status} or null. */
export function build(data, live = {}, pulls = {}, coordinator = null, now = data.now) {
  const task = data.task ?? {}, criteria = task.criteria ?? [];
  const steps = (data.agents ?? []).map((a) => agentNode(a, live, now)).sort((a, b) => a.start - b.start);
  const first = steps[0]?.start;
  const frame = {
    id: "frame", name: "Frame", start: -Infinity, end: steps.length ? first : Infinity,
    state: steps.length ? "done" : task.folder === "blocked" ? "fail" : coordinator?.status === "working" ? "working" : "unclear",
    time: data.began != null && (first ?? now) >= data.began ? span((first ?? now) - data.began) : "",
    sub: criteria.length ? plural(criteria.length, "criterion", "criteria") : "No criteria in the task file yet",
    list: criteria.map((text, i) => ({ text: `${i + 1}. ${text}` })), terminal: coordinator?.address ?? null,
  };
  const nodes = [frame];
  for (const n of steps) {
    const parents = follows(n, nodes);
    n.from = parents.map((p) => p.id);
    const failed = parents.filter((p) => p.state === "fail" && JUDGES.includes(p.role));
    if (WORKERS.includes(n.role) && failed.length) { n.red = true; n.after = names(failed.map((p) => p.name)); }
    nodes.push(n);
  }
  frame.from = [];
  let previous = follows({ start: Infinity }, nodes).map((n) => n.id);
  const is = assess(data, steps, pulls);
  for (const s of tail(is)) {
    nodes.push({ ...s, start: Infinity, end: Infinity, time: "", list: [], from: previous });
    previous = [s.id];
  }
  lanes(nodes);
  rails(nodes);
  const began = data.began ?? first, over = ["completed", "blocked", "cancelled"].includes(task.folder);
  const stop = over ? Math.max(task.changed ?? 0, ...steps.map((s) => Number.isFinite(s.end) ? s.end : now)) : now;
  return {
    nodes, lanes: Math.max(...nodes.map((n) => n.lane)) + 1,
    total: [began != null ? span(stop - began) : "", steps.length ? plural(steps.length, "agent") : ""].filter(Boolean).join(", "),
    ...headline(data, nodes, is, coordinator),
  };
}

export { pullState };
