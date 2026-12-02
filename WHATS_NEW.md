# What's New: v0.5.0 to v2.0.0 (2026-12-02)

This guide summarizes every capability, command, Tern integration, and stability improvement shipped across the four major releases published on **2026-12-02** (`v0.5.0`, `v0.6.0`, `v1.0.0`, and `v2.0.0`).

For the full evergreen capability catalog (`v0.1.0` to `v2.0.0`), see [FEATURES.md](FEATURES.md). For per-commit release notes, see [CHANGELOG.md](CHANGELOG.md).

---

## Release Overview

| Version | Tag | Headline Theme | Key Additions |
| --- | --- | --- | --- |
| **v0.5.0** | `v0.5.0` | Tern `0.9.41` Parity & `agy 1.5.22` CLI Parity | `chatPart`/`composerPart`, `OSC 7501`, `agy-tern-bridge` plugin, `-r`/`--resume`, direct `agy usage`/`changelog`, `agy conversations list\|compact` |
| **v0.6.0** | `v0.6.0` | Native Chat Mode & Workspace Cockpit | `--native-chat` (`inline` `omp.session`), atomic `send`/`sendable`, `<tool status="ask">`, `<agent>` subagent cards, `/follow`, `/profile`, `/turns` fork, `/mic` |
| **v1.0.0** | `v1.0.0` | Smart Rendering, Interactive Docs & Parallel Worktrees | `<stacktrace>`, foldable `<json>`, color `<ansi>`, `<web>` localhost preview, `/doc` margin comments, right-side sheet docking, `/worktree`, `agy-deck` widget + `OSC 9;4` |
| **v2.0.0** | `v2.0.0` | Persistent Mission Control, CLI Lenses, Carly & Rewind | `[[blocks]]` Mission Control (Desktop/Web/Mobile), `[[lenses]]` for `agy` CLI, `tern.carly.export`, `/rewind` git `write-tree` checkpoints, `/pin-file`, inline `<questions>`, `<chart>` telemetry |

---

## 1. v0.5.0: Official `agy 1.5.16` to `1.5.22` Parity & Tern Bridge Foundation

### Official CLI Parity
- **Resume Flag Aliases**: Added `-r` and `--resume <ID>` in [src/cli-args.ts](src/cli-args.ts).
- **Direct CLI Reports**: Auto-detects direct `agy usage` (`1.5.22+`) and `agy changelog` (`1.5.20+`) subcommands in [src/reports.ts](src/reports.ts), falling back cleanly to `--print /<command>` on older `agy` versions.
- **Conversation Storage Management**: Added **Storage** (`agy conversations list --limit 30 --sort size`) and confirmed **Compact** (`agy conversations compact --dry-run` then `--yes`) directly inside `/sessions` (plus `/conversations` alias).
- **MCP & Session Diagnostics**: Added `--` separator parsing in `parseMcpAddCommand`, clearer `-32002` desktop-session load messages in [src/agent.ts](src/agent.ts), and dynamic `clientInfo.version`.

### Deep Tern Protocol & UI Polish
- **Native Semantic Tags**: Annotated transcript messages, notices, working HUD, queue, and composer bars with `chatPart` and `composerPart`, and added `command` (hover copy), `access`, and `intent` metadata on `<tool>` nodes.
- **Program Status (`OSC 7501`)**: Reports `idle`, `working`, and `blocked` state to Tern for tab spinners, attention inbox, and close-confirmation safety.
- **Layout & Keyboard Fixes**: Fixed folded composer bar overlap on blur, clipped modal inputs and option labels, duplicate command previews on expanded `Run command` cards, and added `Ctrl+Home`/`Ctrl+End` scroll, `Ctrl+Shift+Z`/`Alt+Up` jump to latest reply, double-`Esc` to open `/turns`, plus `/settings` toggles for session tabs, `Ctrl+A` select-all, and `sans`/`mono` typography.
- **Bundled `agy-tern-bridge` Plugin**: Shipped `tern-plugin/agy-tern-bridge` with Wayland/X11/macOS `Ctrl+V` image paste forwarding, `Ctrl+Home`/`Ctrl+End` scroll, and overlay-aware `Ctrl+A` (`--configure-tern` for backed-up `settings.json` setup).

---

## 2. v0.6.0: Opt-In Native Tern Chat Mode & Workspace Cockpit

- **Native Tern Chat Mode (`--native-chat` / `--screen`)**: Opt into an `inline` `omp.session` surface via CLI flag or `/settings` -> **Surface mode** so Tern's live **Reader / Spine / Console** styles, **Fold Work**, **Fold Thinking**, **Workplane**, and **Bring-to-Middle** apply natively.
- **Atomic `send` / `sendable` Protocol**: Advertised Tern's `send` feature on `<editor key="draft">` so **Send Selection to Agent (`Ctrl+Alt+Shift+L`)**, **Reply with Selection**, Carly, and Workplane submit or queue prompts atomically.
- **Native `<tool status="ask">` Approval Styling**: Upgraded pending tool permission prompts to native Tern approval styling while keeping server-provided option IDs and the `Enter` never-approves rule.
- **Live `<agent>` Subagent Cards**: Automatically renders `invoke_subagent`, `swarm` (`add`), and `run_workflow` tool steps as native `<agent>` cards ([src/subagents.ts](src/subagents.ts)) with an active subagent counter badge in the dock HUD.
- **Follow-Edits Split Mode (`/follow [on|off]`)**: Auto-previews edited files and generated image artifacts in a Tern preview split as tools complete.
- **Smart Context Advisor**: Displays a 1-click **Compact** button beside the composer context meter above 75%/90% usage plus a sorted **Draft Attachment Token Breakdown** inside `/context`.
- **Workspace Presets (`/profile`)**: Saves per-folder defaults (model, effort, mode, `--add-dir`, `AGY_ACCOUNT` hint) in `$XDG_STATE_HOME/agy-tern/profiles.json` (`0600`, zero credentials); explicit CLI flags always override saved presets.
- **Turn Forking, Resume Copy, & Loopback Voice**: Added **Fork from turn** in `/turns`, **Copy resume cmd** in `/sessions`, `/mic [start|stop|status]` for loopback-only `agy mic-serve` (`127.0.0.1:4713`), and `Antigravity (ACP)` registration under `agents.custom` in `scripts/install.sh --configure-tern`.

---

## 3. v1.0.0: Smart Rendering, Interactive `<doc>` Review & Parallel Worktrees

- **Smart Tool Output Rendering ([src/output-parser.ts](src/output-parser.ts))**:
  - **`<stacktrace>`**: Auto-parses JS/TS/Bun/Node, Python, Go, Rust, and Java/Kotlin tracebacks with workspace code excerpts, double-click jump to `file:line` in a Tern split, and a 1-click **Fix this error** prompt loader.
  - **`<json>`**: Renders structured JSON tool outputs as interactive foldable trees (`open={1}`).
  - **`<ansi>`**: Preserves ANSI SGR colors from test runners and CLI tools (`bun test`, `pytest`, `vitest`, `cargo`) inside `<ansi preview={{ lines: 12 }} follow>`.
  - **`<web>`**: Extracts safe local dev-server URLs (`localhost`, `127.0.0.1`, `[::1]`) and provides 1-click embedded Tern web previews.
- **Interactive `<doc>` Markdown Review ([src/doc-review.ts](src/doc-review.ts))**:
  - Run `/doc [path]` or click **Review doc** on assistant responses and Markdown file previews to open Tern's native `<doc edit comment>` surface.
  - Attach, edit, or delete margin comments and inline edits (`comment`, `uncomment`, `editing`, `change` wire events), then click **Send comments to Antigravity** or **Load into draft**.
- **Persistent Right-Side Sheet Docking**:
  - Toggle **Dock right** / **Center modal** directly on Inspect, Doc Review, Task Inspect, and Context overlays (or configure globally in `/settings` -> **Inspector & doc review dock layout**) to dock panels as `<overlay side="right" variant="inset" modal={false}>` beside live chat.
- **Parallel Git Worktree Sessions (`/worktree`, [src/worktrees.ts](src/worktrees.ts))**:
  - List, create sibling worktrees (`../<repo>-wt-<slug>`), remove linked worktrees safely (protecting main and active worktrees), and launch parallel `agy-tern` panes in new Tern tabs (`tern new tab`) or splits (`tern split`).
  - Smooth `surface.suspend()` + `surface.close({ keep })` transitions for `/agy` handoff, login, and `--native-chat` exit.
- **Mission Control `agy-deck` Widget & `OSC 9;4` Status**:
  - Added `tern.chrome.widget("agy-deck")` with hover cards listing all live `agy-tern` panes and 1-click **Focus**, `tern.chrome.program_icon("agy-tern", "tern")`, and the **Jump to waiting agy-tern pane** command (`focus-waiting`).
  - Emits `OSC 9;4` progress states alongside `OSC 7501` so Tern's native `cx.agents:list()` tracks working, waiting-for-approval, and idle panes automatically.
- **Modular Dock Refactor & PTY E2E Suite**:
  - Extracted dock/HUD/approval/welcome/tabs components into [src/ui-dock.tsx](src/ui-dock.tsx) and added [test/e2e/cockpit.e2e.test.ts](test/e2e/cockpit.e2e.test.ts).

---

## 4. v2.0.0: Persistent Mission Control Block, CLI Lenses, Carly & Rewind

- **Persistent Mission Control Block (`[[blocks]]` in [tern-plugin/agy-tern-bridge/host.luau](tern-plugin/agy-tern-bridge/host.luau))**:
  - Open **New Antigravity Mission Control block** from Tern's command palette for a daemon-backed full-pane dashboard visible across **Desktop, Tern Web Client, and Tern Mobile**.
  - Includes live counts (`Total`, `Working`, `Waiting approval`, `Idle`), filter buttons, selectable pane table, 1-click **Focus**, **Interrupt (Esc)**, **Copy directory**, and **New agy-tern tab** (`r` refresh, `n` launch, `Enter` focus).
- **Native `agy` CLI Command Lenses (`[[lenses]]` in [tern-plugin/agy-tern-bridge/host.luau](tern-plugin/agy-tern-bridge/host.luau))**:
  - Running `agy usage`, `agy conversations list`, `agy mcp list`, or `agy plugin list` in any regular Tern shell automatically renders native Tern quota meters, summary stats, and structured tables (falling back cleanly to raw terminal output when unmatched).
- **Carly Orchestrator Exports (`tern.carly.export` in [tern-plugin/agy-tern-bridge/window.luau](tern-plugin/agy-tern-bridge/window.luau))**:
  - Exposes `list_panes()`, `focus_waiting()`, `dispatch(pane_id, prompt)`, and `open_worktree(branch, cwd?)`, plus a live `tern.carly.context` summary so Tern's Carly meta-agent can coordinate multiple parallel `agy-tern` panes.
- **Git Turn Checkpoints & Time-Travel Rollback (`/rewind`, [src/checkpoints.ts](src/checkpoints.ts))**:
  - Captures tracked working-tree snapshots via temporary `GIT_INDEX_FILE` + `git write-tree` before every turn (zero `git stash` pollution, zero mutation of your real git index).
  - `/rewind` (aliases `/checkpoint`, `/checkpoints`) previews exact diffs since any turn, captures manual snapshots, and rolls back tracked files with confirmation without touching untracked files.
- **Sticky Pinned Context Files (`/pin-file`)**:
  - Run `/pin-file <path>` (aliases `/pin`, `/unpin`) or click **Pin sticky** inside the file inspector so key files remain attached automatically across turns until unpinned.
- **Inline `<questions>` & Turn Telemetry `<chart>` ([src/turn-telemetry.ts](src/turn-telemetry.ts))**:
  - Choice-based assistant follow-up questions render inline inside the transcript using Tern's native `<questions variant="inline">` element alongside the modal fallback.
  - Per-turn latency, TTFT, throughput, and context growth are visualized with native `<chart kind="bars">` and `<chart kind="line">` graphs inside `/context`.

---

## Quick Verification Cheat Sheet

Run these commands inside Tern after upgrading to `v2.0.0`:

```sh
agy-tern --version          # Verify 2.0.0 is active
agy-tern --doctor           # Verify agy, tern, bridge plugin, and clipboard tools
tern plugin list            # Confirm: agy-tern-bridge 2.0.0 (1 blocks, 1 lenses, window ready)
agy usage                   # Trigger the native agy-cli Tern command lens in any shell
```

Inside an `agy-tern` session:
- `/pin-file README.md` to pin a sticky context file across turns
- `/context` to inspect pinned files, attachment token breakdown, and turn latency `<chart>` graphs
- `/doc` to open the latest reply in interactive `<doc>` review with margin comments
- `/worktree` to spin up a parallel branch session in a new Tern tab or split
- `/rewind` to inspect git `write-tree` turn checkpoints and diff/restore tracked changes
- `/profile` to save per-workspace model/effort/mode/account presets
- Command Palette in Tern -> **New Antigravity Mission Control block** or **Edit widgets...** -> `agy-tern-bridge/agy-deck`
