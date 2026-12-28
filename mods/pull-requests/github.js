const QUERY = `query($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: 100, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { number title url isDraft reviewDecision updatedAt repository { nameWithOwner } statusCheckRollup { state } } }
  }
}`;
const SEARCH = "is:pr is:open author:@me";
const PLACES = ["gh", "/home/linuxbrew/.linuxbrew/bin/gh", "/opt/homebrew/bin/gh", "/usr/local/bin/gh"];
const MISSING = /cannot run (\S*\/)?gh\b/;
const UNKNOWN = ["Unknown", "muted"];
const REVIEW = new Map([
  ["APPROVED", ["Approved", "ansi10"]], ["CHANGES_REQUESTED", ["Changes requested", "ansi9"]],
  ["REVIEW_REQUIRED", ["Review required", "ansi3"]], [null, ["No decision", "dim"]],
]);
const CI = new Map([
  ["SUCCESS", ["Passed", "ansi2"]], ["FAILURE", ["Failed", "ansi9"]], ["ERROR", ["Failed", "ansi9"]],
  ["PENDING", ["Running", "ansi12"]], ["EXPECTED", ["Running", "ansi12"]], [null, ["No checks", "dim"]],
]);

export const reviewOf = (pr) => REVIEW.get(pr.review) ?? UNKNOWN;
export const ciOf = (pr) => CI.get(pr.ci) ?? UNKNOWN;
export const keyOf = (pr) => `${pr.repo}#${pr.number}`;

export function problem(message, code) {
  if (MISSING.test(message)) return { error: "missing", text: "GitHub CLI (gh) is not installed" };
  if (code === 4 || /HTTP 401|Bad credentials/i.test(message)) return { error: "auth", text: "gh is signed out, run gh auth login" };
  if (/error connecting|dial tcp|timeout|timed out|deadline exceeded|took longer than/i.test(message)) return { error: "offline", text: "GitHub unreachable" };
  return { error: "other", text: message.trim().split("\n").at(-1) };
}

export function finder(run) {
  let found = "gh";
  return async (args) => {
    let missing;
    for (const place of new Set([found, ...PLACES])) {
      try {
        const r = await run(place, args);
        found = place;
        return r;
      } catch (e) {
        if (!MISSING.test(String(e.message ?? e))) throw e;
        missing = e;
      }
    }
    throw missing;
  };
}

function parse(text) {
  try { return JSON.parse(text); } catch { return null; }
}

async function page(gh, after) {
  const r = await gh(["api", "graphql", "-f", `query=${QUERY}`, "-f", `q=${SEARCH}`, ...(after ? ["-f", `after=${after}`] : [])]);
  const answer = parse(r.stdout), found = answer?.data?.search, errors = answer?.errors ?? [];
  if (!found?.nodes || (r.code !== 0 && !errors.length)) {
    const message = r.stderr.trim() || errors[0]?.message || (r.code ? `gh stopped with exit code ${r.code}` : "gh gave an answer that is not readable");
    throw Object.assign(new Error(message), { code: r.code });
  }
  const failed = (i) => errors.some((e) => (e.path?.[2] ?? i) === i);
  const prs = found.nodes.map((n, i) => n?.number && n.repository ? {
    repo: n.repository.nameWithOwner, number: n.number, title: n.title ?? "", url: n.url, draft: Boolean(n.isDraft),
    review: n.reviewDecision === undefined ? "UNKNOWN" : n.reviewDecision,
    ci: n.statusCheckRollup === null && !failed(i) ? null : n.statusCheckRollup?.state ?? "UNKNOWN",
    updated: Date.parse(n.updatedAt) || 0,
  } : null).filter(Boolean);
  return { prs, errors, next: found.pageInfo?.hasNextPage ? found.pageInfo.endCursor : null };
}

export async function read(gh) {
  try {
    const all = new Map(), errors = [];
    let after = null;
    do {
      const got = await page(gh, after);
      errors.push(...got.errors);
      for (const pr of got.prs) all.set(keyOf(pr), pr);
      after = got.next;
    } while (after);
    const prs = [...all.values()], left = errors[0]?.message;
    if (errors.length && !prs.length) return problem(left ?? "GitHub gave an error");
    return errors.length ? { prs, error: "partial", text: `GitHub left something out: ${left ?? "no message"}` } : { prs, error: null, text: null };
  } catch (e) {
    return problem(String(e.message ?? e), e.code);
  }
}

export function groups(prs, query) {
  const q = query.trim().toLowerCase(), by = new Map();
  for (const pr of prs) if (`${pr.repo} #${pr.number} ${pr.title}`.toLowerCase().includes(q)) by.set(pr.repo, [...(by.get(pr.repo) ?? []), pr]);
  for (const list of by.values()) list.sort((a, b) => b.updated - a.updated);
  return [...by].sort((a, b) => a[0].localeCompare(b[0]));
}
