import { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import {
  currentBranchFromVcs,
  describePr,
  gitBranch,
  gitHead,
  lookupPr,
  openUrl,
  type PullRequest,
} from "./pr.ts"

const BRANCH_POLL_MS = 10_000
const EVENT_DEBOUNCE_MS = 1_500
const PENDING_CI_INITIAL_MS = 15_000
const PENDING_CI_MAX_MS = 60_000
const PENDING_CI_MAX_ATTEMPTS = 20

export default Plugin.define({
  id: "pr-status",
  setup(context) {
    const location = context.location ?? context.data.location.default()
    const directory = (location as { directory?: string } | undefined)?.directory ?? process.cwd()

    const [pr, setPr] = createSignal<PullRequest | undefined>()
    const [branch, setBranch] = createSignal<string | undefined>()

    let disposed = false
    let fetching = false
    let queued = false
    let head: string | undefined
    let debounceTimer: ReturnType<typeof setTimeout> | undefined
    let pollTimer: ReturnType<typeof setTimeout> | undefined
    let pollDelay = PENDING_CI_INITIAL_MS
    let pollAttempts = 0

    function clearPoll() {
      if (pollTimer) clearTimeout(pollTimer)
      pollTimer = undefined
    }

    // Only poll while checks are actually running, and back off so a long CI
    // run costs a handful of requests instead of one every minute forever.
    function schedulePendingPoll() {
      clearPoll()
      const value = pr()
      if (disposed || !value || value.state !== "OPEN" || value.ci !== "pending") {
        pollDelay = PENDING_CI_INITIAL_MS
        pollAttempts = 0
        return
      }
      if (pollAttempts >= PENDING_CI_MAX_ATTEMPTS) return
      pollTimer = setTimeout(() => {
        pollTimer = undefined
        pollAttempts += 1
        void refresh()
      }, pollDelay)
      pollDelay = Math.min(pollDelay * 2, PENDING_CI_MAX_MS)
    }

    async function refresh() {
      const name = branch()
      if (!name || disposed) return
      if (fetching) {
        queued = true
        return
      }

      fetching = true
      let result: PullRequest | undefined
      try {
        result = await lookupPr(directory, name)
      } finally {
        fetching = false
        if (disposed) return
        if (branch() === name) {
          // Keep the last known badge when a lookup fails transiently.
          if (result !== undefined) setPr(result)
          if (queued) {
            queued = false
            clearPoll()
            void refresh()
          } else {
            schedulePendingPoll()
          }
        } else if (queued) {
          queued = false
          void refresh()
        }
      }
    }

    function requestRefresh(options: { immediate?: boolean } = {}) {
      pollDelay = PENDING_CI_INITIAL_MS
      pollAttempts = 0
      clearPoll()
      if (options.immediate) {
        if (debounceTimer) clearTimeout(debounceTimer)
        debounceTimer = undefined
        void refresh()
        return
      }
      if (debounceTimer) return
      debounceTimer = setTimeout(() => {
        debounceTimer = undefined
        void refresh()
      }, EVENT_DEBOUNCE_MS)
    }

    async function syncBranch() {
      try {
        await context.data.location.vcs.sync(location)
      } catch {}
      const next =
        currentBranchFromVcs(context.data.location.vcs.info(location)) ??
        (await gitBranch(directory))
      const nextHead = await gitHead(directory)
      const branchChanged = next !== branch()
      const headChanged = !!head && !!nextHead && nextHead !== head
      head = nextHead
      if (disposed || (!branchChanged && !headChanged)) return
      if (branchChanged) {
        setBranch(next)
        setPr(undefined)
      }
      requestRefresh()
    }

    const branchTimer = setInterval(() => void syncBranch(), BRANCH_POLL_MS)
    const stopTurns = context.data.on("session.execution.succeeded", () => requestRefresh())
    void syncBranch()

    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "pr-status.refresh",
          title: "PR: refresh status",
          group: "PR",
          palette: true,
          run: () => requestRefresh({ immediate: true }),
        },
        {
          id: "pr-status.open",
          title: "PR: open in browser",
          group: "PR",
          palette: true,
          enabled: () => !!pr(),
          run: () => {
            const value = pr()
            if (value) openUrl(value.url)
          },
        },
        {
          id: "pr-status.checks",
          title: "PR: open CI checks",
          group: "PR",
          palette: true,
          enabled: () => !!pr(),
          run: () => {
            const value = pr()
            if (value) openUrl(`${value.url}/checks`)
          },
        },
      ],
      bindings: [],
    }))

    const TONE_TOKENS: Record<string, string[]> = {
      success: ["success", "diffAdded"],
      warning: ["warning"],
      error: ["error", "diffRemoved"],
      accent: ["accent", "primary"],
      muted: ["textMuted", "text"],
    }

    const TONE_FALLBACK: Record<string, string> = {
      success: "#4ade80",
      warning: "#fbbf24",
      error: "#f87171",
      accent: "#a78bfa",
      muted: "#9ca3af",
    }

    function resolveColor(tone: string) {
      const theme = context.theme as unknown as Record<string, any>
      for (const name of TONE_TOKENS[tone] ?? []) {
        let value = theme?.[name] ?? theme?.current?.[name]
        if (value && typeof value === "object" && "base" in value) value = value.base
        if (typeof value === "string") return value
        if (value && typeof value === "object" && "r" in value && "g" in value && "b" in value) {
          return value
        }
      }
      return TONE_FALLBACK[tone] ?? TONE_FALLBACK.muted
    }

    function render() {
      const value = pr()
      if (!value) return null
      const { text, tone } = describePr(value)
      return (
        <text fg={resolveColor(tone)}>
          <a href={value.url}>{text}</a>
        </text>
      )
    }

    const disposePrompt = context.ui.slot({ append: "prompt.footer.status", render })
    const disposeHome = context.ui.slot({ append: "home.footer.status", render })

    return () => {
      disposed = true
      clearInterval(branchTimer)
      if (debounceTimer) clearTimeout(debounceTimer)
      clearPoll()
      if (typeof stopTurns === "function") stopTurns()
      if (typeof disposePrompt === "function") disposePrompt()
      if (typeof disposeHome === "function") disposeHome()
    }
  },
})
