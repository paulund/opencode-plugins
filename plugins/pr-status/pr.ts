import { execFile } from "node:child_process"

export type CiState = "success" | "failure" | "pending" | "none"

export type PullRequest = {
  number: number
  state: "OPEN" | "MERGED" | "CLOSED"
  isDraft?: boolean
  title?: string
  url: string
  mergeable?: string
  mergeStateStatus?: string
  ci?: CiState
}

export type PrTone = "success" | "warning" | "error" | "accent" | "muted"

const STATE_ORDER: Record<string, number> = { OPEN: 0, MERGED: 1, CLOSED: 2 }

const FAILED_CONCLUSIONS = new Set([
  "FAILURE",
  "TIMED_OUT",
  "ACTION_REQUIRED",
  "STARTUP_FAILURE",
  "ERROR",
])

const NEUTRAL_CONCLUSIONS = new Set(["SUCCESS", "NEUTRAL", "SKIPPED", "CANCELLED", "STALE"])

function isPendingEntry(row: Record<string, any>): boolean {
  return row.__typename === "StatusContext"
    ? row.state === "PENDING" || row.state === "EXPECTED"
    : row.status !== "COMPLETED"
}

function entryTime(row: Record<string, any>): number {
  const at = Date.parse(row.completedAt ?? row.startedAt ?? row.createdAt ?? "")
  if (!Number.isNaN(at)) return at
  // A queued run has no timestamps yet, but it is the run that replaced the
  // finished one, so rank it newest instead of letting the old result win.
  return isPendingEntry(row) ? Number.POSITIVE_INFINITY : 0
}

function outranks(row: Record<string, any>, previous: Record<string, any>): boolean {
  const at = entryTime(row)
  const previousAt = entryTime(previous)
  if (at !== previousAt) return at > previousAt
  // Same timestamp: a run that is still going must not lose to a finished one.
  return isPendingEntry(row) || !isPendingEntry(previous)
}

export function rollupState(entries: unknown): CiState {
  if (!Array.isArray(entries) || entries.length === 0) return "none"

  // A rerun leaves the old run in the rollup too, so keep only the newest
  // entry for each check name or status context.
  const latest = new Map<string, Record<string, any>>()
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue
    const row = entry as Record<string, any>
    const key =
      row.__typename === "StatusContext"
        ? `context:${row.context ?? ""}`
        : `check:${row.workflowName ?? ""}/${row.name ?? ""}`
    const previous = latest.get(key)
    if (!previous || outranks(row, previous)) latest.set(key, row)
  }

  let pending = false
  let success = false
  for (const row of latest.values()) {
    if (row.__typename === "StatusContext") {
      if (row.state === "FAILURE" || row.state === "ERROR") return "failure"
      if (row.state === "PENDING" || row.state === "EXPECTED") pending = true
      if (row.state === "SUCCESS") success = true
      continue
    }
    if (row.status !== "COMPLETED") {
      pending = true
      continue
    }
    if (FAILED_CONCLUSIONS.has(row.conclusion)) return "failure"
    if (NEUTRAL_CONCLUSIONS.has(row.conclusion)) success = true
    else pending = true
  }

  if (pending) return "pending"
  return success ? "success" : "none"
}

export function hasMergeConflict(pr: Pick<PullRequest, "mergeable" | "mergeStateStatus">): boolean {
  return pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY"
}

export function describePr(pr: PullRequest): { text: string; tone: PrTone } {
  const parts = [`PR #${pr.number}`]
  const conflict = pr.state === "OPEN" && hasMergeConflict(pr)

  if (pr.state === "MERGED") parts.push("merged")
  else if (pr.state === "CLOSED") parts.push("closed")
  else if (pr.isDraft) parts.push("draft")

  if (pr.state === "OPEN" && !pr.isDraft) {
    if (pr.ci === "failure") parts.push("✗ CI")
    else if (pr.ci === "pending") parts.push("… CI")
    else if (pr.ci === "success") parts.push("✓ CI")
  }
  if (conflict) parts.push("⚠ conflict")

  const tone: PrTone = conflict || pr.ci === "failure"
    ? "error"
    : pr.state === "MERGED"
      ? "accent"
      : pr.state === "CLOSED"
        ? "muted"
        : pr.isDraft || pr.ci === "pending"
          ? "warning"
          : pr.ci === "success"
            ? "success"
            : "success"

  return { text: parts.join(" "), tone }
}

export function pickPr(rows: unknown): PullRequest | undefined {
  if (!Array.isArray(rows)) return undefined
  const candidates = rows.filter(
    (row): row is PullRequest =>
      !!row &&
      typeof row === "object" &&
      typeof (row as PullRequest).number === "number" &&
      typeof (row as PullRequest).url === "string" &&
      typeof (row as PullRequest).state === "string",
  )
  candidates.sort((a, b) => (STATE_ORDER[a.state] ?? 9) - (STATE_ORDER[b.state] ?? 9))
  return candidates[0]
}

function run(command: string, args: string[], cwd: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { cwd, timeout: 15_000, maxBuffer: 1024 * 1024 },
      (error, stdout) => resolve(error ? undefined : stdout),
    )
  })
}

export async function lookupPr(cwd: string, branch: string): Promise<PullRequest | undefined> {
  if (!branch) return undefined
  const out = await run(
    "gh",
    [
      "pr",
      "list",
      "--head",
      branch,
      "--state",
      "all",
      "--json",
      "number,state,url,title,isDraft,mergeable,mergeStateStatus,statusCheckRollup",
      "--limit",
      "10",
    ],
    cwd,
  )
  if (!out) return undefined
  try {
    const pr = pickPr(JSON.parse(out))
    if (!pr) return undefined
    const rollup = (pr as PullRequest & { statusCheckRollup?: unknown }).statusCheckRollup
    return { ...pr, ci: rollupState(rollup) }
  } catch {
    return undefined
  }
}

export async function gitBranch(cwd: string): Promise<string | undefined> {
  const out = await run("git", ["rev-parse", "--abbrev-ref", "HEAD"], cwd)
  const branch = out?.trim()
  return branch && branch !== "HEAD" ? branch : undefined
}

export async function gitHead(cwd: string): Promise<string | undefined> {
  const out = await run("git", ["rev-parse", "HEAD"], cwd)
  return out?.trim() || undefined
}

export function currentBranchFromVcs(info: unknown): string | undefined {
  const branch = (info as { branch?: unknown } | undefined)?.branch
  if (typeof branch === "string") return branch
  const current = (branch as { current?: unknown } | undefined)?.current
  return typeof current === "string" ? current : undefined
}

export function openUrl(url: string): void {
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]]
  execFile(command, args, () => {})
}
