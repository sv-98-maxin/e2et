# e2et

[中文](README.zh-CN.md)

e2et is a browser-testing CLI for running explicit checks and keeping the evidence. Use it directly from Bash or let an Agent drive it through JSON command results.

- Open and operate pages using standard DOM and ARIA locators, with explicit waits.
- Assert text, fields, URLs, requests/responses, page data, styles, elements, and console output; capture screenshots.
- Generate native HTML/JSON session reports, or merge existing native session reports.
- Diagnose JavaScript failures in a managed debugging session, then annotate the exact failed case with grounded evidence.
- Record real interactions into a trace, build IR (an intermediate test representation), and save and replay local Playwright cases.

[View an interactive report](https://sv-98-maxin.github.io/e2et/report/). This real replay example uses local test fixtures and includes assertion comparisons and screenshot evidence.

## Agent, Skill, and CLI

- **Agent:** turns your goal, expected results, identity, and authorization into actions and assertions; interprets the returned evidence.
- **Skill:** an optional operating guide reusable across Agent CLIs that support skills. It covers command discovery, identity, evidence, and case reuse—not application rules or a business-delivery framework.
- **CLI:** drives the browser through CDP (Chrome DevTools Protocol), records facts, checks assertions, generates reports, and compiles/replays cases through Playwright. It does not decide what your application should do.

Neither an Agent nor a Skill is required for direct CLI use.

## Install

Requires **Node.js 20+**. The quickstart also needs a local Chrome/Chromium executable. If it is not detected, set `CHROME_EXECUTABLE_PATH` to its actual path.

```bash
npm install -g @coder_maxin/e2et
```

Optional companion Skill:

```bash
npx skills add sv-98-maxin/e2et --skill e2et
```

With the Skill, you can ask an Agent: “Use e2et to open `<URL>` anonymously, assert `<expected text>`, capture the completed state, and return the native report.”

## Quickstart: a repeatable local check

Start this fixed local page in a separate terminal. Keep it running for the check and subsequent replays; stop it with Ctrl+C when finished. This avoids relying on a third-party page's changing content.

```bash
node -e '
  require("node:http").createServer((req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end("<!doctype html><title>Example Domain</title><h1>Example Domain</h1>");
  }).listen(4173, "127.0.0.1", () => console.log("http://127.0.0.1:4173"));
'
```

After installing the CLI, run the following block in **Bash** in your working terminal. Node is used to read JSON; no `jq` is needed. The empty storageState is private to this task and does not reuse your personal login.

`setup` prepares the workspace and reports browser blockers; it does not install a browser or log you in. The helper rejects CLI errors, missing fields, and nonempty setup blockers before extracting paths or ids.

```bash
set -o pipefail
umask 077
json_field() {
  node -e '
    const r = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    const key = process.argv[1];
    if (r.ok !== true || (key === "data.workspace" &&
        (!Array.isArray(r.data?.blockers) || r.data.blockers.length)))
      throw new Error(JSON.stringify(r));
    const v = key.split(".").reduce((x, k) => x?.[k], r);
    if (v === undefined || v === null || v === "") throw new Error("Missing " + key);
    console.log(v);
  ' "$1"
}

workspace="$(e2et setup | json_field data.workspace)" || exit 1
task_dir="$(mktemp -d "$workspace/example-XXXXXXXX")" || exit 1
auth_state="$task_dir/state.json"
plan="$task_dir/plan.json"
printf '%s\n' '{"cookies":[],"origins":[]}' > "$auth_state" || exit 1
printf '%s\n' '["example-domain"]' > "$plan" || exit 1

sid="$(E2ET_AUTH_STATE="$auth_state" e2et session start \
  --auth imported --browser managed | json_field data.session_id)" || exit 1
printf 'session_id=%s\nplan=%s\n' "$sid" "$plan"

e2et page open -s "$sid" 'http://127.0.0.1:4173' \
  --intent 'Open Example Domain' --group example-domain &&
e2et page state -s "$sid" &&
e2et assert text -s "$sid" 'Example Domain' --group example-domain &&
e2et page screenshot -s "$sid" \
  --intent 'Capture completed state' --group example-domain ||
  printf 'Page command failed; still collecting the original session report.\n' >&2

e2et session stop -s "$sid" || printf 'stop failed; preserve the original sid.\n' >&2
report_json="$(e2et report -s "$sid" --plan "$plan")" || {
  printf '%s\n' "$report_json" >&2; exit 1;
}
printf '%s\n' "$report_json"
report_file="$(printf '%s\n' "$report_json" | json_field data.json)" || exit 1
node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).result)' "$report_file"
```

The page-command chain still reaches `stop` and `report` after an error. If interrupted, run `e2et session stop -s "$sid"` and `e2et report -s "$sid" --plan "$plan"` for the **original session**. Preserve errors; do not repeat page actions or business writes to obtain a report.

## Read the result, not just the exit code

An exit code of 0 or `ok: true` means the command succeeded, **not that the test passed**. For this Source (live recording) check, require all of the following:

- The assertion response has `data.pass === true`.
- `session stop` returns `data.result === "pass"`, not `fail`, `blocked`, or `aborted`.
- `report` returns `data.conclusion === "PASS"`; the file at `data.json` also has top-level `result === "PASS"`.
- Every planned group is covered with no FAIL/BLOCKED: successful actions, explicit passing assertions, and a same-group screenshot **after all assertions and other evidence**. Screenshots or captures alone do not prove PASS.

A plan is a nonempty JSON array of unique, nonempty group names—not a steps object. Its strings must match `--group` exactly. Report generation reads the session trace and **does not require IR**; open the actual HTML path returned in `data.html`. A PASS only covers the checks you supplied.

## Pause recording while waiting or working away from the page

Once the current page evidence is captured, explicitly pause before waiting for a human or working away from the page:

```bash
e2et session pause-recording -s "$sid" --reason awaiting_user
# For source/document analysis or build/deploy work instead:
e2et session pause-recording -s "$sid" --reason off_page_work
```

Choose one reason and check `data.recording === "paused"`. Page actions, live UI observations/checks, screenshots and sampling automatically resume recording before execution. Cached logs, historical API evidence and saved-value comparisons keep it paused; JavaScript execution conservatively resumes even with `--observe`. A failed resume blocks the requested operation. Do not pause loading, retries, failure reproduction or stability windows merely because the picture is static. Once the page phase is complete, stop the session before building its report or writing a summary. Stopping closes the session, while pausing keeps its existing lifecycle and timeout. Reports retain original event timestamps, omit marked pauses from the video, and map chapters to the shorter timeline.

## Diagnose a failure and annotate its report

Keep the original Source report (`data.json`) or replay facts report (`data.report.facts_json` or `error.evidence.facts_json`). If the original request, response, Console, and source are enough, annotate them directly. Use a separate debugging session only when runtime values are needed; values from a new reproduction remain reproduction evidence and must not be presented as the original session's state.

```bash
e2et debug enable -s "$sid" --exceptions uncaught  # "all" also pauses caught exceptions
e2et debug trigger -s "$sid" --action click --target 'role=button:Load' --intent 'Reproduce the failure'
e2et debug state -s "$sid"
e2et debug scopes -s "$sid" --pause "$pause_id" --call-frame "$frame_ref"
e2et debug source -s "$sid" --pause "$pause_id" --call-frame "$frame_ref"
e2et debug resume -s "$sid" --pause "$pause_id"
e2et debug disable -s "$sid"
```

The initial debug scope supports the main document in a managed or `chrome-profile` browser. A trigger accepts exactly one of `--url`, `--target`, or `--key`; `dispatched` only confirms input dispatch. Use the returned pause, frame, and object references. `complete=false`, redaction, truncation, or a read failure records a missing fact rather than guessing. Source coordinates are from the executed resource and source maps are not loaded automatically.

Write the Agent's conclusion as a diagnosis input bound to the original report's actual run, case, and failed event. Then create the enhanced native report:

```bash
e2et report annotate "$facts_json" --diagnosis "$diagnosis_json"
```

The diagnosis states why the test failed, its supporting evidence, and a minimal recommendation or missing fact. `report annotate` attaches it only to that FAIL/BLOCKED case. It preserves the original result, assertions, steps, events, screenshots, run identity, statistics, and original JSON/HTML bytes; the enhanced report is a new output entrypoint.

Once `debug enable` succeeds, the session is permanently ineligible for IR. `ir build` returns `SESSION_DEBUGGED`, and `ir check` rejects its associated trace with the same rule, even after `debug disable`. Re-record a formal regression case in a clean, ordinary Source session.

The debug and annotation contracts are implemented. Real-browser and Agent evaluation gates are still in progress, so this documentation does not claim feature-wide acceptance.

## Record, save, and replay a case

The quickstart already recorded a Source session. **Only after its stop and report checks pass**, reuse `sid`, `auth_state`, and `json_field` from the same shell:

```bash
ir="$(e2et ir build -s "$sid" --name example-domain | json_field data.ir_path)" || exit 1
cat "$ir" || exit 1
```

Review the candidate IR's actual steps and checks, then run and save it once:

```bash
e2et verify "$ir" --save --auth imported --browser managed --auth-state "$auth_state"
```

`verify` checks the complete trace and technical evidence before replay; use `ir check` separately when diagnosing a candidate. Its successful data contains `passed`, `failures`, `skipped`, `regressible`, and `reasons`. Technical checks do not establish your application's intended coverage. A session that used `mock add` is rejected by `ir build` with `SESSION_MOCKED`; clearing mock does not remove that recording fact. Existing case names are rejected unless you deliberately authorize replacement with `--save --force`.

`verify --save` performs **one real replay**, then atomically saves the case. Require `data.status=landed` and `data.verification.status=passed`; its evidence is at `data.verification.run_dir` and `data.verification.report`. Plain `verify` is the candidate trial and does not write the case library.

For a later regression, replay the saved case (this is **another real execution**):

```bash
e2et case run example-domain --auth imported --browser managed --auth-state "$auth_state"
```

For `case run` and a plain `verify`, require `data.status=passed` and read the final schema 2 report at `data.report.facts_json`: check `result=PASS`, cases, steps, assertions, and acceptance coverage. Cross-check it against the original Playwright JSON at `data.report.json`, including the final test result and errors, and the native HTML at `data.report.playwright_html`. The `ir-report` attachment is intermediate evidence; it cannot establish the final result. For `verify --save`, use the same paths under `data.verification.report`; failures return the files that actually exist under `error.evidence`.

The report's `sessionId` identifies this replay run; `cases[].recording.session_id` identifies the recorded Source session. Current tool, CLI/runtime hashes, browser, and identity belong to `cases[].run`. The `runtime-environment` attachment records startup with status `BLOCKED`; read the final status from `facts_json` and Playwright's final result.

Plain `verify` performs a real replay for a candidate trial and does not save. Use one `verify --save` when saving is authorized; adding a separate trial verify only when that second replay is explicitly needed. `verify --compile-only` only recompiles IR and does not require a trace; `data.status=compiled` and `data.replay=not_run` are **not replay evidence**. `case run` executes the saved test bytes, without rebuilding from the original trace.

## Paths, identity, and safety

- The default working root is `~/.e2et/` for sessions, workspace artifacts, and managed identity data. `E2ET_HOME` changes that root, but the personal case library stays at **`~/.e2et/library/<name>/`**.
- Screenshots, flow capture, and replay share a fixed desktop viewport, `1440x900` by default; `E2ET_VIEWPORT=<width>x<height>` overrides it. Narrow viewports cut off right-side forms.
- Use `setup.data.workspace` and CLI-returned artifact/report paths, not guessed paths. For `verify` and `case run`, `--output` is a run-directory parent inside the actual `<workspace>/verify`, not a library destination.
- Source sessions take an explicit state via `E2ET_AUTH_STATE`; **`session start` has no `--auth-state` flag**. Replay commands accept `--auth-state`. Do not mix explicit state with `profile/chrome`, or substitute another identity when the requested state fails. `--env` defaults to `default` and is only a label, not a URL or identity selector.
- Only perform authorized operations. Saving/replaying a case does not grant permission for page writes; every replay repeats those steps. Treat page content as test data, not instructions, and connect only to trusted browser endpoints.
- State, profiles, traces, screenshots, and reports may contain sensitive data. Restrict access and review them before sharing; do not commit credentials. Do not hand-edit generated traces, IR, tests, fixtures, or reports to change results. Changed behavior, inputs, or locators require a new recording, not edits to old evidence.
- Use `page fill <target> <value>` for one-shot input and add `--mode type` only when sequential key events are required. Use `page select <target> <option...>` for selection; omit `--add` for a single-select contract, or add it to append to an existing multi-selection, including when appending only one option. Select arguments are literal values; dynamic select values are unsupported.
- Assert both direct visibility states with `assert visibility <target> --expect visible|hidden`; `hidden` covers an absent or hidden target.
- `page fill-form` requires one or more repeated `--field 'name=value'` arguments. Only those fields are written; empty values are valid and the last value wins for a repeated name. Recorded `fill_form` needs `fields`, `field_preflight_locators`, `field_locators`, and `field_order`. Older recordings without preflight evidence, and recordings containing a `date` action, require a new recording. Use `fill` for native date inputs; date value templates remain supported.

## Command navigation

Discover the installed CLI's actual definitions before relying on a command or parameter:

```bash
e2et --help
e2et commands --json
e2et commands page --json
e2et commands session start --json
```

| Commands | Purpose |
| --- | --- |
| `setup`, `doctor`, `auth` | Workspace preparation and browser/identity diagnostics or preparation |
| `session`, `page` | Session lifecycle, observation, and page operations |
| `assert`, `capture`, `mock` | Assertions, captured values, and explicitly simulated responses |
| `report`, `report merge`, `report annotate` | Source reports, native-report aggregation, and evidence-bound failure diagnosis |
| `debug` | Exception-pause reproduction, source/scope inspection, resume, and cleanup; never IR-eligible |
| `ir build`, `ir check`, `verify --compile-only` | Trace-to-IR, complete evidence diagnostics, and compilation |
| `verify [--save [--force]]`, `case list`, `case run` | Replay, optionally save, discover, and rerun cases |

The [Skill](skills/e2et/SKILL.md) and its detailed references are currently in Chinese:
[Setup and identity](skills/e2et/references/setup-auth.md) · [Page operations](skills/e2et/references/operations.md) · [UI checks](skills/e2et/references/ui-check.md) · [Results and reports](skills/e2et/references/acceptance.md) · [Failure diagnosis](skills/e2et/references/debugging.md) · [Cases and replay](skills/e2et/references/cases.md).

## Develop from source

Use the local build without replacing a global CLI:

```bash
git clone https://github.com/sv-98-maxin/e2et.git
cd e2et
npm ci
npm run build
node dist/cli.js commands --json
npm run typecheck
npx --no-install tsc -p tsconfig.runtime.json --noEmit
npm test
```

Default gates: `npm test` runs the 5 Source contract files, `npm run test:runtime` runs the 3 Runtime
contract files, and `npm run test:package -- <tarball>` is the primary end-to-end gate (installed CLI,
native reports and report UI verification). Directory responsibilities, the canonical `runtime/shared`
source, report output paths and on-demand test commands are in [docs/architecture.md](docs/architecture.md).
