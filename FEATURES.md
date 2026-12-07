# agy-tern Feature Reference (v0.1.0 to v3.1.4)

This document summarizes every user-facing capability shipped in `agy-tern` from its initial release through `v3.1.4`.

For chronological release notes, see [CHANGELOG.md](CHANGELOG.md). For highlights of the `v0.5.0` to `v3.1.4` release wave, see [WHATS_NEW.md](WHATS_NEW.md). For installation and quickstart instructions, see [README.md](README.md).

---

## 1. Architecture & Trust Boundary

- **Official Subprocess Delegation**: Spawns `agy acp --sandbox` over stdio ACP v1. Authentication, OAuth credentials, model routing, tool execution, and Google API communication stay strictly inside the official `agy` binary.
- **Zero Credential Storage**: `agy-tern` never stores tokens, cookies, or account secrets. Local state (`prefs.json`, `profiles.json`, session names, prompt history, templates, cached transcripts) lives under `$XDG_STATE_HOME/agy-tern` with `0700` directory and `0600` file permissions.
- **Explicit One-Time Approvals**: Tool permission requests render inline via `<tool status="ask">` with server-provided option IDs only. Use `Tab`, `Ctrl+Y` (allow once), or `Ctrl+N` (deny); `Enter` never approves a tool call.
- **Automatic Terminal Fallback & Return-to-Shell Exit**: Launches native Tern Surface Protocol UI inside Tern (APC on POSIX, ConPTY `OSC 877` on native Windows 11) and delegates to official `agy --sandbox` in non-Tern terminals. When launched directly inside Tern without a parent shell, `Ctrl+C`, **Quit**, or `/quit` hands the pane cleanly to `$SHELL` (`pwsh.exe` / `powershell.exe` / `cmd.exe` on Windows) unless `AGY_TERN_NO_SHELL_FALLBACK=1` is set.
- **Built-In Diagnostics & Cross-Platform Self-Updater**: `agy-tern --doctor [--json]` checks Bun, `agy`, ACP support, `tern`, the bridge plugin, `agent_command`, and clipboard tools; `agy-tern update [--check|--force|--version TAG]` upgrades across Linux, macOS, and Windows 11 with SHA-256 verification, safe archive path checks, and automatic `agy-tern-bridge` refresh (or fast-forward git pull on local clones).

---

## 2. Native Tern Surface & Display Modes

- **Screen Mode (Default) & Opt-In Native Chat Mode (`--native-chat`)**:
  - Default `screen` mode renders a dedicated scrollable transcript with a centered rounded composer (`92ch` max width), persistent draggable scrollbar, and responsive breakpoints.
  - Opt-in `native-chat` mode (`--native-chat` CLI flag or `/settings` -> **Surface mode**) opens an inline `omp.session` surface so Tern's live **Reader / Spine / Console** styles, **Fold Work**, **Fold Thinking**, **Workplane**, and **Bring-to-Middle** apply natively, keeping the transcript in scrollback on exit.
- **Atomic `send` / `sendable` Protocol**: Advertises Tern's `send` feature on `<editor key="draft">` so Tern's **Send Selection to Agent (`Ctrl+Alt+Shift+L`)**, **Reply with Selection**, Carly, and Workplane submit or queue prompts atomically.
- **Semantic Tern Annotations**: Tags messages, notices, HUD rows, and composer controls with `chatPart` (`prompt`, `reply`, `notice`, `working`, `queue`, `welcome`) and `composerPart` (`composer`, `bar`, `foldUnfocused: false`), plus native `command` hover-copy, `access`, and `intent` metadata on `<tool>` cards.
- **Adaptive Rendering & Performance**:
  - Configurable streaming frame cap (`--max-fps 5..60`, default `25`) and motion mode (`--motion auto|full|reduced`) that follows terminal reduced-motion signals.
  - Per-entry memoization, settled-entry `settle` hints, bounded history windowing with on-demand expansion, and non-blocking async path-existence probes.
- **Multi-Stage Startup Intro & Centered Spring Composer**:
  - Launches empty desktop sessions with a Tern-native braille + ASCII aurora horizon sky, glowing Antigravity crest, streaming `flux` energy filament, stage-aware startup progress (`Opening workspace session`), and a centered `92ch` composer (`agy.dock.lift`) with quick-start chips.
  - Typing or attaching context glides the composer cleanly to the bottom dock (`agy.dock.floor`, `560ms` spring) while respecting `prefers-reduced-motion` and keeping mobile layouts anchored without shrinking desktop viewports during dual-viewer connections.
- **Pinned Collapsible Plan Dock & Live `tok/s` Throughput**:
  - Active `update_steps` / ACP plans pin cleanly above the composer (`PinnedPlanDock`) with `Alt+P` expand/collapse controls and post-completion `Hide`.
  - Displays live estimated `~tok/s` during streaming and exact `tok/s` from `PromptResponse.usage` upon turn completion inside the composer bar and `/context`, alongside non-overlapping working HUD and queued prompt stacks.
- **Terminal Attention, Auto-Named Tabs & Native Status Signals**: Derives local session titles automatically from the first prompt (`deriveAutoSessionTitle`), emits deduplicated `OSC 0` terminal pane titles (`AGY: <session or workspace>`), `OSC 7501` (`idle` / `working` / `blocked`), `OSC 9;4` progress states (so Tern's `cx.agents:list()` tracks live state automatically), `OSC 9` terminal alerts, and OS desktop notifications (`notify-send` / `osascript`).

---

## 3. Smart Tool Output Rendering & Interactive Media

- **Interactive `<stacktrace>` Parser**: Automatically detects JS/TS/Bun/Node, Python, Go, Rust, and Java/Kotlin stacktraces in tool outputs, attaches local source excerpts for workspace frames, dims library frames, opens `file:line` in a Tern split on double-click, and provides a 1-click **Fix this error** prompt action.
- **Foldable `<json>` Tree**: Renders structured JSON tool outputs as interactive foldable trees (`open={1}`) instead of raw text walls.
- **Color-Preserving `<ansi>` Output**: Keeps ANSI SGR colors intact from test runners and build tools (`bun test`, `pytest`, `vitest`, `cargo`) inside `<ansi preview={{ lines: 12 }} follow>`.
- **Embedded `<web>` Localhost Previews**: Detects `localhost`, `127.0.0.1`, and `[::1]` dev-server URLs in tool outputs and assistant replies and opens them inside Tern's embedded `<web>` preview (strictly restricted to safe `http://localhost|127.0.0.1|[::1]` and `https:` URLs).
- **Live Subagent & Swarm Cards (`<agent>`)**: Renders `invoke_subagent`, `swarm` (`add`), and `run_workflow` tool calls as native `<agent>` cards with model/workspace badges, duration timers, and an active subagent counter badge in the working HUD.
- **Inline Diffs, Media & File Actions**: Displays inline unified/split diffs, clickable inline images and generated artifacts (click for full modal preview), and tool header pills (`Open file`, `Inspect`, `Inspect diff`, `Split`, `Copy`, `Run in split`).

---

## 4. Interactive `<doc>` Review & Persistent Side Sheet

- **Markdown Plan & Response Review (`/doc [path]`)**: Open any Markdown file or the latest assistant reply (or click **Review doc** on assistant responses and Markdown file previews) inside Tern's native `<doc edit comment>` element.
- **Margin Comments & Inline Edits**: Select prose inside `<doc>` to attach, edit, or remove margin comments (`comment`, `uncomment`, `editing`, `change` wire events), then click **Send comments to Antigravity** or **Load into draft** to serialize every quoted note and inline edit into a structured revision prompt.
- **Persistent Right-Side Sheet Docking**: Switch **Inspector & doc review dock layout** in `/settings` (`Center modal` | `Right side sheet`) or click **Dock right** / **Center modal** directly on Inspect, Doc Review, Task Inspect, and Context overlays (`<overlay side="right" variant="inset" modal={false}>`) to inspect code, diffs, web previews, and docs alongside live chat.

---

## 5. Composer, Attachments & Queueing

- **Multiline Native Composer**: `Enter` sends (or queues follow-up prompts while busy), `Shift+Enter` inserts a newline, `Up`/`Down` walks wrapped lines and persistent 50-entry workspace prompt history, `Ctrl+Z` undoes edits, and `Ctrl+A` supports either line-start or full select-all (configurable in `/settings`; `Meta+A` always selects all).
- **`@` File, Directory & Gitignored Mention Autocomplete**: Fuzzy, case-insensitive, and multi-token search across the workspace and `--add-dir` roots (including `[gitignored]` paths). Press `Tab` on a directory to drill into its contents; auto-quotes paths containing spaces (`@"..."`).
- **Clipboard Image Paste**: Attach screenshots and copied image files via `Ctrl+V` (with `agy-tern-bridge`), `Alt+V`, or `/paste-image` on Wayland (`wl-paste`), X11 (`xclip`), and macOS (`osascript` / `pngpaste`), plus auto-attach for pasted image paths.
- **Prompt Queue (`/queue`) & Immediate Interrupt (`Send now` / `Alt+Enter`)**: Queue multiple follow-up prompts while a turn is streaming; reorder (`Move up`/`Move down`), edit back into draft, drop items, or click **Send now** (`Alt+Enter`) from the busy composer bar, docked queue card, or `/queue` modal to cancel the active ACP turn and dispatch immediately while preserving unsent drafts.
- **Grouped `/model` & Orchestrator Configuration (`Alt+O`)**: Filter live ACP models across `All`, `Gemini`, `Orchestrator`, and `Claude` tabs, inspect inline Planner/Executor metadata, configure Orchestrator models atomically in `~/.gemini/antigravity-cli/settings.json`, or run one-shot prompts via `/model <id> <prompt>`.
- **Full `agy 1.5.25` ACP & CLI Parity**: Supports native ACP `session/fork` (`/fork`), fast-resume session hydration (`session/resume`), `update_steps` `<checklist>` rendering, `_meta.antigravity.autoReview` badges, `SubagentGroupCard` grouping, `/skills`, `/hooks`, `/artifact` (`Ctrl+R`), `/codesearch` (`/cs` case-insensitive ripgrep), `/thinking [on|off]`, `/copy [n|btw]`, `/btw`, `/add-dir`, `/open`, `/logout`, standalone `agy` subcommand passthrough (`models`, `usage`, `changelog`, `mcp`, `plugin`, `conversations`, `remote-control`, `agents`, `mic-serve`), and headless `-p`/`--print` passthrough.
- **Workspace Prompt Templates (`/templates`)**: Save, search, insert, and delete reusable per-workspace prompts.
- **Composer Control Bar, Sticky Pinned Files & Turn Telemetry**: Clickable model, thinking effort, mode, usage, and context meter controls directly under the composer, with a 1-click **Compact** advisor when context usage crosses 75% or 90%, sticky pinned files (`/pin-file [path|clear]` or **Pin sticky** in the file inspector) that stay attached across turns until unpinned, a per-attachment token breakdown, and native `<chart kind="bars">` / `<chart kind="line">` turn latency & context growth telemetry inside `/context`.

---

## 6. Sessions, History, Turns & Parallel Worktrees

- **Cross-Workspace Sessions (`/sessions`, `/conversations`, `/resume`, `/switch`)**:
  - Browse **`This folder`**, **`All workspaces`**, and **`Local named`** conversations.
  - Full-text search across titles, local labels, folder names, session IDs, and cached chat content (`Chat match`).
  - Actions: Load, fast Resume, local Rename, Close, **Copy resume cmd** (`agy-tern --cwd ... -r <id>`), inspect disk usage (`agy conversations list`), and confirmed compaction (`agy conversations compact`).
  - Quick session tab strip above the transcript (`Ctrl+Tab` / `Alt+1..6`, toggleable in `/settings`).
- **Turn Outline & Fork Branching (`/turns`, `/outline`)**: Jump to any prompt turn, pin/unpin turns, reuse prompts, or **Fork from turn** to branch a new session carrying context from that turn onward. Double-`Esc` on an empty idle draft opens `/turns`.
- **Transcript Search & Export (`/find`, `/export`)**: Filter messages, thoughts, tools, diffs, plans, and notices by category, or export the active transcript to Markdown or JSON inside the workspace.
- **Parallel Git Worktree Sessions (`/worktree`, `/wt`)**: List worktrees, create sibling checkouts (`../<repo>-wt-<slug>`) for new or existing branches, launch isolated parallel `agy-tern` agents in new Tern tabs (`tern new tab`) or splits (`tern split`), and safely remove linked worktrees (main and active worktrees are protected).
- **Lightweight Git Turn Checkpoints (`/rewind`, `/checkpoint`)**: Automatically captures tracked workspace state via a temporary `GIT_INDEX_FILE` + `git write-tree` before every turn (zero `git stash` pollution, zero real index mutation). Preview exact diffs since any turn, capture manual snapshots, and roll back tracked files cleanly with confirmation (untracked files are never deleted).
- **Per-Workspace Presets (`/profile`)**: Save and auto-apply per-folder defaults (model, thinking effort, mode, `--add-dir`, and `AGY_ACCOUNT` sign-in hint) in `$XDG_STATE_HOME/agy-tern/profiles.json` (`0600`, zero credentials); explicit CLI flags always override saved presets.
- **Follow-Edits Live Split (`/follow [on|off]`)**: Automatically previews edited files and generated image artifacts in a Tern preview split as tool steps finish.

---

## 7. Git, Tasks, Extensions, Reports & Handoff

- **Working Tree & Session Diffs (`/changes`, `/diff`)**: Review session edits and `git status` changes with live unified/split diff previews; stage, unstage, discard (confirmed), copy diff, or open files in a Tern split.
- **Commit Contribution Heatmap (`/commits`, `/heatmap`)**: GitHub-style daily commit heatmap, streak summary, and recent commit patch inspector.
- **Live Task & Process Monitor (`/tasks`, `/ps`)**: Inspect running tool calls, session child processes, and MCP stdio helpers, view live streaming output, or send `SIGTERM`/`SIGKILL` to hung processes.
- **Official Extension Managers (`/mcp`, `/plugins`, `/agents`)**: Manage MCP servers (add with `--type`/`--env`/`--header`/`--`, enable/disable, remove, **Reload MCP**), plugins/skills (install, import from `claude`/`gemini`/dir, validate, enable/disable, uninstall, side-by-side OAuth sign-in split), and configured agent profiles.
- **Usage, Quota & Account (`/usage`, `/account`, `/credits`, `/changelog`, `/permissions`)**:
  - Parses official `agy usage` (`1.5.22+` direct subcommand with `--print /usage` fallback) into quota meters, reset countdowns, daily **Antigravity usage activity heatmap**, and a structured **`Details`** tab.
  - Interactive official sign-in and account switching (with explicit shared-credential warning) and capability/sandbox audit in `/permissions`.
- **Interactive Follow-Up Questions (Inline & Modal)**: Renders choice-based assistant follow-up questions inline directly inside the transcript using Tern's native `<questions variant="inline">` element, and handles ACP `elicitation/create` forms/URLs and free-text follow-ups in a full keyboard-navigable modal (`Tab`, arrows, custom answers, free notes).
- **Smooth Official CLI Handoff (`/agy`) & Loopback Voice (`/mic`)**:
  - `/agy` suspends and closes the Tern surface cleanly, hands off to official `agy --sandbox` (for `/plugin`, `/fork`, `/btw`), and resumes `agy-tern` automatically on exit.
  - `/mic [start|stop|status]` manages a loopback-only `agy mic-serve` (`127.0.0.1:4713`) subprocess with automatic cleanup on exit.

---

## 8. Bundled Tern Companion Plugin (`agy-tern-bridge`)

Installed automatically into `~/.config/tern/plugins/agy-tern-bridge` (`plugin.toml`, `window.luau`, `host.luau`) by `scripts/install.sh` (disable with `--no-tern-plugin`; configure Tern defaults with `--configure-tern`):

- **Persistent Mission Control Block (`agy-tern-bridge.mission-control`)**: Daemon-backed `[[blocks]]` full-pane dashboard (`New Antigravity Mission Control block`) visible across Tern Desktop, Web, and Mobile showing all live `agy-tern` panes, status filters (`All`, `Active`, `Waiting`), 1-click **Focus**, **Interrupt (Esc)**, **Copy directory**, and **New agy-tern tab**.
- **Native `agy` CLI Command Lenses (`agy-tern-bridge.agy-cli`)**: `[[lenses]]` host lens automatically transforming `agy usage`, `agy conversations list`, `agy mcp list`, and `agy plugin list` shell output in any regular Tern shell into native quota meters, summary stats, and tables (with clean fallback to raw output).
- **Carly Orchestrator Exports (`tern.carly.export`)**: Exposes `list_panes`, `focus_waiting`, `dispatch`, and `open_worktree` plus a live `tern.carly.context` pane summary so Tern's Carly meta-agent can coordinate parallel `agy-tern` panes across worktrees.
- **Mission Control `agy-deck` Widget**: Registers `tern.chrome.widget("agy-deck")` with a live status bar summary (`working`, `waiting`, `idle`) and a hover card listing every active `agy-tern` pane with 1-click **Focus** buttons.
- **Jump to Waiting Pane**: Adds the `agy-tern-bridge.focus-waiting` command palette action to jump straight to any `agy-tern` pane awaiting tool approval.
- **Native Program Icon**: Registers `tern.chrome.program_icon("agy-tern", "tern")` for Tern tabs, palette rows, and parked cards.
- **Shortcut Bridges**: Forwards `Ctrl+V` clipboard image paste (Wayland/X11/macOS), `Ctrl+Home`/`Ctrl+End` transcript scrolling, and overlay-aware `Ctrl+A` (`agy-tern-bridge.ctrl-a`) without patching Tern themes or bundles.

---

## 9. Preferences & CLI Reference

- **4-Page `<prefs>` Settings Modal (`/settings`)**: Persisted locally in `$XDG_STATE_HOME/agy-tern/prefs.json`:
  - **Appearance & UI**: Diff layout (`auto`/`unified`/`split`), tool card display, default thought expansion, density (`comfortable`/`compact`), timestamps, typography (`sans`/`mono`), surface mode (`screen`/`native-chat`), inspector dock layout (`modal`/`sheet`), follow-edits split, auto media preview, terminal notifications, composer max lines, streaming FPS cap, motion mode, shortcut legend, session tab strip, and `Ctrl+A` select-all.
  - **Session & Model**: Live ACP `configOptions` (model, reasoning effort, booleans) and remembered model/thinking defaults.
  - **Permissions & Sandbox**: Live mode selector, sandbox audit, account actions, and manual update check.
  - **Keybindings**: Complete interactive shortcut catalog.
- **Key CLI Flags**: `update [--check|--force|--version TAG]`, standalone `agy` subcommands, `-p`/`--print`/`--output-format`/`--json-schema`/`--remote-agent`, `--cwd`, `--add-dir`, `--agent`, `--model`, `--mode`, `--thinking`/`--effort`, `--append-system-prompt`, `--sandbox`, `--log-file`, `--project`/`--new-project`/`--remote-control`, `--max-fps`, `--motion`, `--native-chat`/`--screen`, `-c`/`--continue`, `-r`/`--resume`/`--conversation`, `-i`/`--prompt-interactive`, `--agy`, `--doctor [--json]`, `-V`/`--version`, `-h`/`--help`.
