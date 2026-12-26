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
    id: a.id, name: a.label, role: a.role, start: a.started ?? a.ended ?? 0, report: a.report, terminal: status ? a.address : null,
    list: (a.criteria ?? []).map((c) => ({ state: c.ok ? "done" : "fail", text: `${c.n}. ${c.text || (c.ok ? "Passed" : "Failed")}` })),
  };
  if (a.ended != null) {
    const failed = a.criteria?.filter((c) => !c.ok) ?? [];
    node.end = a.ended;
    node.time = a.started == null ? "" : span(a.ended - a.started);
    if (a.verdict === "FAIL") {
      node.state = "fail";
      node.sub = failed.length ? `Failed: ${failed[0].text || `criterion ${failed[0].n}`}` : "Failed";
    } else if (JUDGES.includes(a.role)) {
      node.state = a.verdict === "PASS" ? "done" : "unclear";
      node.sub = a.verdict !== "PASS" ? "Report written, no verdict found in it"
        : a.criteria.length > 1 ? `All ${a.criteria.length} criteria passed` : "Passed";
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

function tail(data, prs, agents, folder) {
  const judge = agents.findLast((a) => JUDGES.includes(a.role));
  const worker = agents.findLast((a) => WORKERS.includes(a.role));
  const fast = !judge && !agents.some((a) => a.role === "impl") && worker?.role === "fix";
  const over = folder === "completed" || folder === "cancelled";
  const steps = [];
  const recheck = worker && !fast && (!judge || worker.start > judge.start);
  if (!over && folder !== "blocked" && recheck)
    steps.push({ id: "next-verify", name: "Verify", state: "todo", sub: judge ? "Checks the fix" : "Checks every criterion" });
  if (folder === "cancelled") return steps;
  const checked = !recheck && agents.length > 0 && agents.every((a) => a.end !== Infinity)
    && (fast ? data.agents.at(-1)?.verdict === "PASS" : judge?.state === "done");
  const open = prs.filter((p) => p.state === "OPEN"), merged = prs.length > 0 && prs.every((p) => p.state !== "OPEN") && prs.some((p) => p.state === "MERGED");
  const delivered = folder === "completed" || merged || (checked && open.length > 0 && open.every((p) => !p.draft));
  steps.push({
    id: "deliver", name: "Deliver", state: delivered ? "done" : checked ? "working" : "todo",
    sub: prs.length ? names(prs.map((p) => `#${p.number}`)) + (delivered ? " ready" : checked ? " getting ready" : " open, waits for a passing check")
      : delivered ? "Task completed" : checked ? "Preparing the pull request" : folder === "blocked" ? "Waits for a passing check" : "Marks the pull request ready",
  });
  const closed = folder === "completed" || merged;
  steps.push({
    id: "review", name: "Follow review", state: closed ? "done" : delivered ? "working" : "todo",
    sub: merged ? "Merged" : closed ? "Done" : delivered && open.length === 1 ? pullState(open[0]) : "CI and review comments",
  });
  return steps;
}

function headline(data, nodes, prs, coordinator, now) {
  const folder = data.task?.folder, agents = nodes.filter((n) => n.role);
  const asking = agents.filter((n) => n.state === "blocked"), busy = agents.filter((n) => n.state === "working");
  const judge = agents.findLast((n) => JUDGES.includes(n.role)), rounds = agents.filter((n) => n.red).length;
  const rows = data.decisions ?? [], last = rows.at(-1);
  if (folder === "blocked") {
    const row = rows.findLast((r) => /block|stop/i.test(`${r.phase} ${r.decision} ${r.result}`)) ?? last;
    return { status: "blocked", title: rounds && judge?.state === "fail" ? `Stopped after ${plural(rounds, "fix round")}` : "Blocked",
      text: row ? row.why || row.decision : "The reason is in the task file.", go: coordinator?.address, goLabel: "Go to coordinator" };
  }
  if (folder === "cancelled") return { status: null, title: "Cancelled", text: last?.why || "This task was cancelled." };
  if (folder === "completed" || (prs.length && prs.every((p) => p.state === "MERGED"))) {
    const open = prs.filter((p) => p.state === "OPEN");
    return { status: "done", title: open.length ? "Ready for you to review" : prs.length ? "Merged" : "Completed",
      text: [judge?.state === "done" ? `${judge.name}: ${judge.sub.toLowerCase()}.` : "The task is completed.", open.length === 1 ? `${pullState(open[0])}.` : ""].filter(Boolean).join(" ") };
  }
  if (asking.length) return { status: "blocked", title: `${names(asking.map((n) => n.name))} ${asking.length > 1 ? "need" : "needs"} you`,
    text: "The terminal is waiting for an answer.", go: asking[0].terminal, goLabel: "Go to terminal" };
  if (busy.length) {
    const n = busy.at(-1), afterFix = agents.some((a) => a.red);
    const title = n.role === "verify" ? (afterFix ? "Checking the fix" : "Checking the result") : n.role === "security" ? "Checking security"
      : n.role === "select" ? "Picking a candidate" : n.red ? `Fixing what ${n.after} found` : WORKERS.includes(n.role) ? "Implementing" : `Running ${n.name}`;
    return { status: "working", title, text: busy.length > 1 ? `${names(busy.map((b) => b.name))} are running.`
      : `${n.name} has been running for ${n.time === "<1m" ? "less than a minute" : n.time}.` };
  }
  if (coordinator?.status === "blocked") return { status: "blocked", title: "The coordinator needs you", text: "Its terminal is waiting for an answer.",
    go: coordinator.address, goLabel: "Go to coordinator" };
  const delivered = nodes.find((n) => n.id === "deliver")?.state === "done";
  if (delivered) return { status: "done", title: "Ready for you to review", text: `${judge ? `${judge.name}: ${judge.sub.toLowerCase()}. ` : ""}${prs.length === 1 ? pullState(prs[0]) + "." : ""}`.trim() };
  if (coordinator?.status === "working") return { status: "working", title: agents.length ? "Choosing the next step" : "Framing the task", text: last?.decision || "The coordinator is working." };
  return { status: null, title: agents.length ? "No agent is running" : "Not started", text: last?.decision || (agents.length ? "" : "The coordinator has not started an agent yet."),
    go: coordinator?.address, goLabel: "Go to coordinator" };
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

/** data: run.py's `show`. live: {agent id: status} for agents whose terminal still runs. coordinator: {address, status} or null. */
export function build(data, live = {}, prs = [], coordinator = null, now = data.now) {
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
  for (const s of tail({ agents: [...(data.agents ?? [])].sort((a, b) => (a.started ?? 0) - (b.started ?? 0)) }, prs, steps, task.folder)) {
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
    ...headline(data, nodes, prs, coordinator, now),
  };
}

export { pullState };
