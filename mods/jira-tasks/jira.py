"""Reads your Jira tickets for the Tickets view, through curl. Only ever sends GET requests.

jira.py list          open tickets assigned to you
jira.py issue <key>   one ticket's description and last comments, as Markdown
jira.py setup         asks for the site, email and API token, tries them, then saves them

The sign-in is ~/.config/herdr-jira/netrc, readable by you only. curl reads the token from it, so it
never shows in a process list and never reaches the mod.
"""
import calendar
import getpass
import json
import os
import re
import subprocess
import sys
import time
from urllib.parse import quote, urlencode

FILE = os.path.expanduser("~/.config/herdr-jira/netrc")
JQL = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC"
KEY = re.compile(r"[A-Z][A-Z0-9_]*-\d+")


class Problem(Exception):
    def __init__(self, kind, text):
        super().__init__(text)
        self.kind, self.text = kind, text


def site(path):
    try:
        with open(path) as f:
            m = re.search(r"^machine\s+([A-Za-z0-9.-]+)\s*$", f.read(), re.M)
    except OSError:
        m = None
    if not m:
        raise Problem("setup", "Jira is not set up")
    return m.group(1)


def get(path, params=None, file=FILE):
    url = "https://%s/rest/api/3/%s" % (site(file), path) + ("?" + urlencode(params) if params else "")
    try:
        r = subprocess.run(["curl", "-sS", "--proto", "=https", "--max-time", "20", "--netrc-file", file, "-H", "Accept: application/json",
                            "-w", "\n%{http_code}", url], capture_output=True, text=True)
    except OSError:
        raise Problem("other", "curl is not installed")
    if r.returncode:
        raise Problem("offline", r.stderr.strip()[:200] or "curl failed")
    body, _, code = r.stdout.rpartition("\n")
    if code == "401":
        raise Problem("auth", "Jira refused the email or token")
    if code != "200":
        raise Problem("other", "Jira answered %s" % code)
    try:
        return json.loads(body)
    except ValueError:
        raise Problem("other", "Jira did not answer with JSON")


def when(text):
    m = re.match(r"(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d+)?(Z|[+-]\d\d:?\d\d)", text or "")
    if not m:
        return None
    at = calendar.timegm(tuple(int(x) for x in m.groups()[:6]) + (0, 0, 0))
    zone = m.group(7).replace(":", "")
    if zone != "Z":
        at -= (1 if zone[0] == "+" else -1) * (int(zone[1:3]) * 3600 + int(zone[3:5]) * 60)
    return at * 1000


def name(value, key="name"):
    return (value or {}).get(key) or ""


def tickets():
    out, token = [], None
    for _ in range(5):
        params = {"jql": JQL, "fields": "summary,status,priority,issuetype,updated,created", "maxResults": 100}
        if token:
            params["nextPageToken"] = token
        page = get("search/jql", params)
        for i in page.get("issues", []):
            f = i.get("fields") or {}
            out.append({
                "key": i["key"], "title": f.get("summary") or "", "status": name(f.get("status")),
                "category": name((f.get("status") or {}).get("statusCategory"), "key"), "priority": name(f.get("priority")),
                "type": name(f.get("issuetype")), "level": (f.get("issuetype") or {}).get("hierarchyLevel") or 0,
                "updated": when(f.get("updated")), "created": when(f.get("created")),
            })
        token = page.get("nextPageToken")
        if not token or page.get("isLast"):
            break
    if not out:
        get("myself")  # search may answer a refused sign-in with an empty list; this one says 401
    return {"site": site(FILE), "tasks": out}


def escape(text):
    return re.sub(r"([\\`*_\[\]<>!#|~])", r"\\\1", text)


def inline(nodes):
    out = ""
    for n in nodes or []:
        kind, attrs = n.get("type"), n.get("attrs") or {}
        if kind == "text":
            marks = {m.get("type"): m.get("attrs") or {} for m in n.get("marks") or []}
            raw = n.get("text") or ""
            if "code" in marks:
                text = "`%s`" % raw.replace("`", "'")
            else:
                text = escape(raw)
                bare = text.strip()
                if bare:
                    for mark, sign in (("strong", "**"), ("em", "*"), ("strike", "~~")):
                        if mark in marks:
                            bare = sign + bare + sign
                    text = re.match(r"\s*", text).group() + bare + re.search(r"\s*$", text).group()
            href = marks.get("link", {}).get("href") or ""
            if re.match(r"https?://[^\s()<>]+$", href):
                text = "[%s](%s)" % (text, href)
            out += text
        elif kind == "hardBreak":
            out += "  \n"
        elif kind in ("mention", "emoji", "status", "date"):
            text = attrs.get("text") or attrs.get("shortName") or ""
            if kind == "date" and str(attrs.get("timestamp", "")).isdigit():
                text = time.strftime("%Y-%m-%d", time.gmtime(int(attrs["timestamp"]) / 1000))
            out += escape(text)
        elif kind == "inlineCard":
            url = attrs.get("url") or ""
            out += "[%s](%s)" % (escape(url), url) if re.match(r"https?://[^\s()<>]+$", url) else escape(url)
        else:
            out += inline(n.get("content"))
    return out


def markdown(nodes):
    """Atlassian Document Format to Markdown. An unknown block keeps its text."""
    out = []
    for n in nodes or []:
        kind, attrs, inside = n.get("type"), n.get("attrs") or {}, n.get("content") or []
        if kind == "heading":
            out.append("#" * min(6, max(3, int(attrs.get("level") or 3))) + " " + inline(inside))
        elif kind in ("bulletList", "orderedList", "taskList", "decisionList"):
            rows = []
            for i, item in enumerate(inside):
                mark = "%d. " % (i + 1) if kind == "orderedList" else "- "
                if item.get("type") in ("taskItem", "decisionItem"):
                    text = ("☑ " if (item.get("attrs") or {}).get("state") == "DONE" else "☐ ") + inline(item.get("content"))
                elif item.get("type") in ("taskList", "decisionList"):
                    text = markdown([item])
                else:
                    text = markdown(item.get("content"))
                rows.append(mark + text.replace("\n", "\n" + " " * len(mark)))
            out.append("\n".join(rows))
        elif kind == "codeBlock":
            code = "".join(c.get("text") or "" for c in inside)
            fence = "`" * max(3, 1 + max([len(x) for x in re.findall(r"`+", code)] or [0]))
            out.append("%s\n%s\n%s" % (fence, code, fence))
        elif kind == "rule":
            out.append("---")
        elif kind == "table":
            rows = [[re.sub(r"\s*\n\s*", " ", markdown(c.get("content"))) for c in r.get("content") or []] for r in inside]
            if rows and rows[0]:
                wide = max(len(r) for r in rows)
                rows = ["| " + " | ".join(r + [""] * (wide - len(r))) + " |" for r in rows]
                out.append("\n".join([rows[0], "|" + " --- |" * wide] + rows[1:]))
        elif kind in ("mediaSingle", "mediaGroup", "media"):
            out.append("*Attachment, open it in Jira*")
        elif kind == "blockquote":
            out.append("> " + markdown(inside).replace("\n", "\n> "))
        elif kind == "paragraph":
            out.append(inline(inside))
        elif any(c.get("type") == "text" for c in inside):
            out.append(inline(inside))
        else:
            out.append(markdown(inside))
    return "\n\n".join(x for x in out if x.strip())


def body(doc):
    return markdown(doc.get("content")) if isinstance(doc, dict) else escape(doc or "")


def issue(key):
    if not KEY.fullmatch(key):
        raise Problem("other", "Not a ticket key")
    fields = get("issue/" + quote(key), {"fields": "description,reporter"}).get("fields") or {}
    comments = get("issue/%s/comment" % quote(key), {"orderBy": "-created", "maxResults": 10})
    return {
        "description": body(fields.get("description")), "reporter": name(fields.get("reporter"), "displayName"),
        "total": comments.get("total") or 0,
        "comments": [{"by": name(c.get("author"), "displayName"), "at": when(c.get("created")), "text": body(c.get("body"))}
                     for c in comments.get("comments", [])],
    }


def setup():
    print("Connect Herdr to Jira\n\nMake a token at https://id.atlassian.com/manage-profile/security/api-tokens\n(\"Create API token\", not the one with scopes)\n")
    host = re.sub(r"^https?://|/.*$", "", input("Jira address (name.atlassian.net): ").strip())
    email = input("Email: ").strip()
    token = getpass.getpass("API token (hidden): ").strip()
    if not re.fullmatch(r"[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+", host) or not re.fullmatch(r"\S+", email) or not re.fullmatch(r"\S+", token):
        print("\nThe address, email and token are all needed. Nothing was saved.")
        return 1
    os.makedirs(os.path.dirname(FILE), mode=0o700, exist_ok=True)
    draft = FILE + ".new"
    if os.path.exists(draft):
        os.remove(draft)
    with os.fdopen(os.open(draft, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
        f.write("machine %s\nlogin %s\npassword %s\n" % (host, email, token))
    try:
        me = get("myself", file=draft)
    except Problem as p:
        os.remove(draft)
        print("\n%s. Nothing was saved." % p.text)
        return 1
    os.replace(draft, FILE)
    print("\nConnected as %s. Your tickets show up in Tickets within a few seconds." % (me.get("displayName") or email))
    return 0


if __name__ == "__main__":
    if sys.argv[1] == "setup":
        try:
            code = setup()
        except (KeyboardInterrupt, EOFError):
            code = 1
            print("\nNothing was saved.")
        try:
            input("\nPress Enter to close.")
        except (KeyboardInterrupt, EOFError):
            pass
        sys.exit(code)
    try:
        print(json.dumps(tickets() if sys.argv[1] == "list" else issue(sys.argv[2])))
    except Problem as p:
        print(json.dumps({"error": p.kind, "text": p.text}))
