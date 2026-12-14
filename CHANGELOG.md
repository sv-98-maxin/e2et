# Changelog

## Unreleased

- Show scenario names and check counts in the report navigator, group the full checklist by scenario, and let scenario selection filter checks without opening evidence.
- Label checklist rows by what they check: the page, a request, a response, data, or logs.

## 0.6.0

- Redesign native reports with compact status counts, a segmented progress bar, a narrow case/scenario navigator, and a checklist beside its evidence. Counts and filters use the same per-check verification state, including declared checks without execution records.
- Collapse passing checks, open failures first, and show screenshots, typed expected/actual comparisons, string differences, and diagnostics in the evidence panel. Open full-flow replay in a dedicated view with the player and run steps. Add checklist search, keyboard navigation, complete Markdown copying, and responsive list/evidence tabs.

## 0.5.0

- Add managed Chrome debugging for uncaught and caught JavaScript exceptions, asynchronous triggers, pause state, scope/object/source inspection, resume, and deterministic cleanup.
- Identify exception and breakpoint pauses by the current call frame's Window, so shared script IDs cannot make iframe pauses look like main-document pauses. Discard delayed ownership checks after resume, navigation, or cleanup.
- Add a single main-document line breakpoint to `debug enable` (`--breakpoint '<http(s) URL|URL path>:<1-based line>'`). Complete URLs keep port and query; paths resolve against the main document URL. Pauses are accepted only for the owned CDP breakpoint ID, expose requested/pending/resolved and actual lines, survive URL-based rebinding after refresh without reinstalling, and reject iframe, worker, tool-script, and foreign hits.
- Add `report annotate` to attach an Agent's cause, evidence, recommendation, and missing facts to the exact FAIL/BLOCKED case without changing the original result, assertions, events, screenshots, statistics, or source report bytes.
- Permanently reject IR generation and validation for any session that successfully enabled debugging, including after later cleanup. Formal regression requires a new ordinary Source recording.
- Add redacted JSON session snapshots through `page execute --save-as` and original-field checks through `assert data --value-ref`, preserving snapshots across navigation and refresh.
- Add `assert stable` to sample an authorized live expression over a bounded time window. Every sample keeps its timestamp and actual value in the Source report; the first failure ends the check without discarding earlier evidence.
- Add `session pause-recording --reason awaiting_user|off_page_work` for explicit waits and work away from the page. Page operations and live observations resume recording automatically; reports show the skipped periods and recording duration separately from the session duration.
- Make acceptance reports explain each check's method, expectation, actual result, and outcome. Show Source action inputs and results alongside assertion evidence, with readable field comparisons and diagnosis details.

## 0.4.0

- Reduce the public command catalog from 58 to 50 commands. Input modes, selection modes, visibility checks, compilation, verification, and saving now use fewer explicit entrypoints; retired commands are rejected rather than silently aliased.
- Make `ir check` validate the linked recording's complete evidence and technical replayability together. `verify` always replays unless `--compile-only` is selected; `--save` atomically saves a successful replay, and `--force` requires `--save`.
- Make `page fill-form` write only repeated, explicit `--field 'name=value'` inputs. Check all requested fields before the first write, preserve their real DOM order, and record both initial and actual write locators. Remove `--scope`, `--skip`, and the legacy `date` action; recordings without form preflight evidence or with `date` steps require a new recording.
- Focus reports on an acceptance checklist with expectation, actual result, and outcome side by side. Keep field comparisons, screenshots, and raw records in the selected check's evidence panel; put execution details in the replay view. Improve case navigation, readable style checks, scope summaries, light/dark themes, screenshot previews, replay speed, and fullscreen controls.
- Isolate screenshots from screencast recording, serialize concurrent captures, restore recording after failures or cancellation, and keep a terminal frame. Raise the default flow limit from 1800 to 5400 frames, allow `E2ET_FLOW_MAX_FRAMES`, and show when a recording is truncated. `page execute --observe` skips its automatic screenshot.
- Allow navigation with the original URL while redacting recorded evidence. Mark navigation records that were changed by redaction as non-replayable instead of blocking the page operation.
- Publish the single `runtime` source directly and share its `shared` code with the CLI through a source-directory symlink. Remove tracked runtime/shared copies and their synchronization script; keep each replay's runtime snapshot and byte-integrity checks. Package verification checks the source, tarball, installation, and replay snapshot.
- Streamline the companion Skill around the requested task, remove the separate troubleshooting reference, and align README/Skill examples with the current command catalog.
- Add a live report preview to the README, hosted on GitHub Pages from a real local-fixture replay report.

### Command migration

| Before | Now |
| --- | --- |
| `page type` | `page fill --mode type` |
| `page choose` | `page select --add` |
| `assert visible` / `assert absent` | `assert visibility --expect visible` / `--expect hidden` |
| `assert toast` | `assert text --scope toast` |
| `auth status` | `doctor` |
| `judge` | `ir check` |
| `land` | `verify --save` |
| `render` | `verify --compile-only` |
| `verify --skip-test` | `verify --compile-only` for compilation; plain `verify` for a real replay |

## 0.3.0

- Rebuild the acceptance report around a flat execution-step stream: every step carries its own result, checks, and screenshots, with a sticky summary header and a case list beside the case detail.
- Apply one desktop viewport to screenshots, flow capture, and replay, overridable through `E2ET_VIEWPORT=<width>x<height>`. Flow frames keep full page width instead of being cropped by the browser window.
- Keep check details next to the step that produced them instead of duplicating the whole acceptance plan in a separate section.

## 0.2.0

- Generate schema 2 Source and replay reports with ordered events, linked screenshots, execution errors, and explicit evidence for checks that did not run.
- Freeze `--acceptance` before execution and bind each expectation through `--check-id` or an exact IR reference. Missing bindings remain unverified and block acceptance; failed entries cannot be hidden by another passing entry.
- Finalize replay reports from Playwright's original JSON, final test result, errors, and native HTML. `report.facts_json` contains the final facts; intermediate attachments and `--skip-test` cannot establish PASS.
- Separate the current run's identity, tool version, CLI/runtime hashes, browser, and authentication from the Source recording's provenance. Preserve generated IR, test, and fixture bytes through replay and atomic case saving.
- Improve report navigation, check details, screenshot selection, and flow playback. Preserve flow evidence across tab changes and expose the Playwright native-detail link.
- `report merge` accepts native schema 2 Source reports and preserves their execution, acceptance, and evidence. Schema 1 inputs are explicitly rejected with `REPORT_SCHEMA`.

## 0.1.1

- Expand the English and Chinese quickstarts with a repeatable local page and report/replay guidance.
- Simplify the optional e2et companion Skill and align package verification with its files.

## 0.1.0

First standalone public release as `@coder_maxin/e2et`.

- Deterministic browser actions and assertions with standard DOM/ARIA targets.
- Source traces, IR compilation, replay, native reports, and an atomic personal case library.
- Default `~/.e2et` work root and `E2ET_*` environment inputs.
- Public npm package and dependencies, a GitHub Release tarball, and Linux package verification in CI.

Install artifact: `coder_maxin-e2et-0.1.0.tgz` from GitHub Release `v0.1.0`.
