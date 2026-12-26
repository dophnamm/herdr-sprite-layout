"""Reads one factory run for the Run panel. Runs on the space's machine; prints JSON; writes nothing.

run.py show '{"root", "space", "branches", "cwds", "tasks"}'   the run that belongs to a space
run.py prs  '{"repo", "branch"}'                               its pull requests, through gh
"""
import calendar
import glob
import json
import os
import re
import subprocess
import sys
import time

TICKET = re.compile(r"(?<![A-Za-z0-9])([A-Za-z]{2,}-\d{2,})(?!\d)")
VERDICT = re.compile(r"\b(PASS|FAIL)(?:ED)?\b")
JUDGES = ("verify", "security")
FOLDERS = ("in-progress", "blocked", "completed", "cancelled", "backlog")


def read(path, limit=400000):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read(limit)
    except OSError:
        return ""


def mtime(path):
    try:
        return os.path.getmtime(path)
    except OSError:
        return None


def number(value):
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def plain(text, limit=200):
    text = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"[*`]+", "", text)
    text = re.sub(r"\s+", " ", text).strip(" |\t-:")
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def stamp(text):
    text = (text or "").strip()
    if re.fullmatch(r"\d{9,11}(\.\d+)?", text):
        return float(text)
    m = re.match(r"(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d))?(?:\.\d+)?\s*(Z|[+-]\d\d:?\d\d)?", text)
    if not m:
        return None
    parts = tuple(int(x or 0) for x in m.groups()[:6]) + (0, 0, -1)
    try:
        if not m.group(7):
            return time.mktime(parts)
        at = calendar.timegm(parts)
    except (ValueError, OverflowError):
        return None
    if m.group(7) != "Z":
        zone = m.group(7).replace(":", "")
        at -= (1 if zone[0] == "+" else -1) * (int(zone[1:3]) * 3600 + int(zone[3:5]) * 60)
    return float(at)


def task_file(root, run):
    for folder in FOLDERS:
        path = os.path.join(root, "tasks", folder, run + ".md")
        if os.path.isfile(path):
            return folder, path
    return None, None


def task_info(root, run):
    folder, path = task_file(root, run)
    if not path:
        return {"folder": None}
    text = read(path)
    front = {}
    head = re.match(r"---\n(.*?)\n---", text, re.S)
    for line in head.group(1).splitlines() if head else []:
        key, _, value = line.partition(":")
        front[key.strip()] = value.strip().strip("\"'")
    title = re.search(r"^# (.+)$", text, re.M)
    section = re.search(r"^## Acceptance criteria\s*\n(.*?)(?=^## |\Z)", text, re.S | re.M)
    criteria = re.findall(r"^\s{0,3}\d+[.)]\s+(.+)$", section.group(1), re.M) if section else []
    return {
        "folder": folder,
        "changed": mtime(path),
        "title": plain(title.group(1)) if title else run,
        "repo": front.get("repo"),
        "base": front.get("base"),
        "branch": front.get("branch"),
        "criteria": [plain(c) for c in criteria][:40],
    }


def decisions(root, run):
    rows = []
    for line in read(os.path.join(root, "runs", run, "decisions.tsv")).splitlines():
        cells = [c.strip() for c in line.split("\t")]
        if len(cells) < 2 or cells[0].lower() == "ts":
            continue
        cells += [""] * (6 - len(cells))
        rows.append({
            "at": stamp(cells[0]), "phase": plain(cells[1], 60), "decision": plain(cells[2]),
            "why": plain(cells[3], 400), "result": plain(cells[5]),
        })
    return rows


def criterion_lines(text):
    """Lines that open with a criterion number and state PASS or FAIL. Prose that only mentions a verdict is left out."""
    found, both = {}, None  # a line that says both is not a verdict
    for line in text.splitlines():
        m = re.match(r"^[\s|>*#-]*(?:\[[ xX]\]\s*)?[*_]*(?:AC|criterion|criteria)?[\s#-]*(\d{1,2})\b[*_]*(.*)$", line, re.I)
        verdict = VERDICT.search(m.group(2)) if m else None
        if not verdict or (m.group(2)[:1] not in ("", ".", ")", ":", "|", " ", ",")):
            continue
        rest = m.group(2)
        said = plain(rest[: verdict.start()] + " " + rest[verdict.end():].lstrip(" *_:|.,-—–"))
        said = re.sub(r"^[|.):,\s—–-]+|\s*\|\s*", lambda x: "" if x.start() == 0 else ", ", said).strip(" ,")
        found[int(m.group(1))] = {"n": int(m.group(1)), "ok": both if len(set(VERDICT.findall(rest))) > 1 else verdict.group(1) == "PASS", "text": said}
    return [found[n] for n in sorted(found)]


def blocking_lines(text):
    """Findings written as `blocking <file>:<line> what`: a fix round starts on each, whatever the criteria say."""
    found = re.findall(r"^[\s|>*#-]*(?:\d+[.)]\s*)?[*_`]*blocking[*_`]*[\s:|]+(`?[^\s`|]+:\d+.*)$", text, re.I | re.M)
    return [plain(x) for x in found][:10]


def overall(text, lines, blocking):
    """The verdict a report states or its criteria add up to. None when it states none, or contradicts itself."""
    final, stated = None, set()
    for line in text.splitlines():
        if re.search(r"PASS\s*(?:/|or)\s*FAIL", line, re.I):
            continue
        m = re.match(r"^[\s|>*#-]*[*_]*((?:overall|final)\s+)?(verdict|result|overall)\b[^A-Za-z]{0,12}(?:slice\s+\S+\s*)?(PASS|FAIL)\b", line, re.I)
        if m:
            stated.add(m.group(3).upper())
            if m.group(1) or m.group(2).lower() == "overall":
                final = m.group(3).upper()
            continue
        m = re.match(r"^[\s>*#-]*[*_]*(PASS|FAIL)(?:ED)?[*_.]*\s*$", line)
        if m:
            stated.add(m.group(1))
    said = final or ("FAIL" if "FAIL" in stated else "PASS" if stated else None)
    results = [c["ok"] for c in lines]
    if said == "FAIL" or blocking:
        return "FAIL"
    if said == "PASS":
        return None if False in results else "PASS"
    if False in results:
        return "FAIL"
    return "PASS" if results and None not in results else None


def summary(text):
    fenced = False
    for line in text.splitlines():
        if line.lstrip().startswith("```"):
            fenced = not fenced
        elif not fenced and line.strip() and not re.match(r"\s*(#|\||---|<|\w+:\s*$)", line):
            said = plain(line, 160)
            if len(said) > 8 and not criterion_lines(line):
                return said
    return ""


def agents(root, run, rows):
    base = os.path.join(root, "runs", run)
    out = []
    for path in sorted(glob.glob(os.path.join(base, "agents", "*.json"))):
        try:
            rec = json.loads(read(path))
        except ValueError:
            continue
        if not isinstance(rec, dict) or not rec.get("role"):
            continue
        role, n = str(rec["role"]), rec.get("n")
        label = str(rec.get("label") or "%s-%s" % (role, n))
        report = os.path.join(base, "%s-%s.md" % (role, n))
        ended = mtime(report)
        text = read(report) if ended else ""
        lines = criterion_lines(text)
        blocking = blocking_lines(text)
        verdict = overall(text, lines, blocking) if ended else None
        if ended and not verdict and not lines and role in JUDGES:
            names = {label, "%s-%s" % (role, n)}
            for row in rows:
                said = " ".join((row["decision"], row["result"]))
                if any(re.search(r"(?<![\w-])%s(?![\w-])" % re.escape(x), said) for x in names):
                    kinds = set(VERDICT.findall(said))
                    verdict = kinds.pop() if len(kinds) == 1 else verdict
        out.append({
            "id": str(rec.get("name") or label), "label": label, "role": role, "n": n,
            "address": rec.get("address"), "started": number(rec.get("started")), "ended": ended,
            "report": report if ended else None, "verdict": verdict, "criteria": lines[:40], "blocking": blocking,
            "summary": summary(text),
        })
    return out


def under(path, folder):
    return bool(path and folder) and (path == folder or path.startswith(folder.rstrip("/") + "/"))


def find(root, want):
    """The run a space belongs to: what its agents say, then its name, then its worktree or branch. Never just the newest."""
    runs = {os.path.basename(p) for p in glob.glob(os.path.join(root, "runs", "*"))
            if os.path.isdir(os.path.join(p, "agents")) or os.path.isfile(os.path.join(p, "decisions.tsv"))}
    for folder in ("in-progress", "blocked"):
        runs |= {os.path.basename(p)[:-3] for p in glob.glob(os.path.join(root, "tasks", folder, "*.md"))}
    space = want.get("space") or ""
    bare = re.sub(r"-\d$", "", space)
    m = TICKET.search(space)
    ticket = re.compile(r"(?<![A-Za-z0-9])%s(?!\d)" % re.escape(m.group(1)), re.I) if m else None
    named = {r for r in runs if r in (space, bare) or (ticket and ticket.search(r))}
    labelled = runs & set(want.get("tasks") or [])

    def newest(ids):
        def when(run):
            base = os.path.join(root, "runs", run)
            times = [mtime(p) for p in [os.path.join(base, "decisions.tsv"), task_file(root, run)[1] or ""]
                     + glob.glob(os.path.join(base, "agents", "*.json"))]
            return max([t for t in times if t] or [0])
        return max(ids, key=when)

    for ids in (labelled & named, labelled, named):
        if ids:
            return newest(ids)
    cwds, branches = want.get("cwds") or [], set(want.get("branches") or [])
    placed = set()
    for run in runs:
        for cwd in cwds:
            if "/worktrees/" in cwd and re.search(r"/worktrees/[^/]+/%s(/|$)" % re.escape(run), cwd):
                placed.add(run)
        if run in placed or not branches:
            continue
        info = task_info(root, run)
        if info.get("branch") in branches - {info.get("base"), "main", "master"}:
            placed.add(run)
    return newest(placed) if placed else None


def show(want):
    root = want.get("root") or os.environ.get("SF_ROOT") or "~/Desktop/software-factory"
    root = os.path.realpath(os.path.expanduser(root))
    if not os.path.isdir(os.path.join(root, "tasks")) and not os.path.isdir(os.path.join(root, "runs")):
        return {"root": None, "run": None}
    run = find(root, want)
    if not run:
        return {"root": root, "run": None}
    rows = decisions(root, run)
    ticket = TICKET.search(run)
    return {
        "root": root, "run": run, "ticket": ticket.group(1).upper() if ticket else run, "now": time.time(),
        "task": task_info(root, run), "agents": agents(root, run, rows), "decisions": rows[-60:],
        "began": next((r["at"] for r in rows if r["at"]), None),
    }


def ci(checks):
    counts = {"passed": 0, "failed": 0, "running": 0}
    for c in checks or []:
        done = c.get("conclusion") or c.get("state") or ""
        if done in ("SUCCESS", "NEUTRAL", "SKIPPED"):
            counts["passed"] += 1
        elif done in ("", "PENDING", "EXPECTED"):
            counts["running"] += 1
        else:
            counts["failed"] += 1
    return counts


def prs(want):
    repo, branch = os.path.expanduser(want.get("repo") or ""), want.get("branch") or ""
    if not os.path.isdir(repo) or not branch:
        return {"prs": []}
    fields = "number,title,url,state,isDraft,reviewDecision,headRefName,statusCheckRollup"
    try:
        r = subprocess.run(["gh", "pr", "list", "--state", "all", "--limit", "30", "--search", "head:" + branch, "--json", fields],
                           cwd=repo, capture_output=True, text=True, timeout=25)
    except (OSError, subprocess.TimeoutExpired) as e:
        return {"prs": [], "error": "gh did not run: %s" % type(e).__name__}
    if r.returncode:
        return {"prs": [], "error": plain(r.stderr) or "gh failed"}
    slices = (branch + "/", branch + "-") if TICKET.fullmatch(branch) else (branch + "/",)
    mine = [p for p in json.loads(r.stdout) if p["headRefName"] == branch or p["headRefName"].startswith(slices)]
    return {"prs": [{"number": p["number"], "title": p["title"], "url": p["url"], "state": p["state"], "draft": p["isDraft"],
                     "review": p.get("reviewDecision") or "", "ci": ci(p.get("statusCheckRollup"))}
                    for p in sorted(mine, key=lambda p: p["number"])]}


if __name__ == "__main__":
    print(json.dumps({"show": show, "prs": prs}[sys.argv[1]](json.loads(sys.argv[2]))))
