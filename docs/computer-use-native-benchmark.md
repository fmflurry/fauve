# Computer use in native Mac apps

Sequences saved a median **92.5 ms (6.2%)** across the 20 tasks where both modes succeeded. They succeeded on 20/24 scheduled tasks compared with 24/24 for individual actions. All three native confirmation stops were in Preview. An independent guard interrupted a fourth trial in TextEdit when the app lost focus. I would keep individual actions for PDF navigation until that gap closes.

| App           | Individual passes | Sequence passes | Matched pairs | Median individual | Median sequence | Median paired saving |
| ------------- | ----------------: | --------------: | ------------: | ----------------: | --------------: | -------------------: |
| Preview       |               6/6 |             3/6 |             3 |          1,481 ms |        1,389 ms |                92 ms |
| Numbers       |               6/6 |             6/6 |             6 |        1,063.5 ms |        1,026 ms |              65.5 ms |
| Script Editor |               6/6 |             6/6 |             6 |        1,543.5 ms |      1,509.5 ms |              92.5 ms |
| TextEdit      |               6/6 |             5/6 |             5 |          1,502 ms |        1,119 ms |               107 ms |
| All           |             24/24 |           20/24 |            20 |          1,442 ms |        1,102 ms |              92.5 ms |

Timings in every row use only pairs passing both ways. Sequences won 17/20. The median of each pair's time difference and the median of each pair's percentage saving are computed separately. Subtracting the two column medians gives a different answer. Matched p95 latencies were 2,433 ms and 2,085 ms using nearest rank. Total time on those 20 pairs fell from 29.535 s to 26.954 s. This comparison excludes the cost of recovering from failures. It does not show a speedup for completed work across the whole workload.

[Every scheduled attempt](pr-reports/perf-computer-native.csv) · [Generated tasks and order](pr-reports/perf-computer-native-plan.json)

## What failed

- Preview stopped after confirming 1 of 5, 0 of 3 and 2 of 4 actions. In all three cases the observed page agreed with one more key than was confirmed. The last observed pages were 3, 2 and 2. The targets were 2, 2 and 3. In the middle case the requested path went through page 3 and back to 2, so the final page alone would give a false pass. None of the stopped calls returned a usable final image. The error indicates uncertain execution. The logs do not establish which native check failed.
- During TextEdit's highlight task the foreground app changed. The test stopped. A later check of the temporary document found the right replacement but only one of the three letters selected. The row counts as a failure and has no end-to-end time. The run resumed with the next untouched attempt, using the original plan. Excluding that interruption would give sequences 20/23.
- Denying step two left exactly the intended first effect in all eight controls. No scored row used a fallback driver. No trial retried an uncertain input. The interruption prevents a complete event-by-event safety account.

The next experiment should record which condition stopped each step, the age of the sampled frame, and the page or selection reported by Accessibility. Test whether a fresh target-specific observation can confirm settled navigation. Keep input approval, focus checks and the prohibition on replay. Freeze changes before a new draw.

## How to read the measurements

Four agents worked independently without access to the driver, past results or each other's tests. One designed the PDF paths, one designed spreadsheet selections, one designed editor transformations, and one challenged the color checker with synthetic positives and negatives. Each editor received its own draw. The agents specified families of tasks. I knew the families and calibrated app controls on disposable examples before drawing the held-out parameters. This tests unseen cases inside those families. It does not measure autonomous planning or arbitrary workflows.

I kept the existing gateway and native helper unchanged, hashed the generators and scorer, then drew a single plan from Node's system randomness. For each of the four apps, three pairs used individual actions first and three used a sequence first. The same document content, start position, actions and expected outcome were used on both sides. A separate set of four two-step controls denied the second action in both modes. Cases were never replaced. The plan includes every action and its expected result.

The Mac ran macOS 27.2.1 on an Apple M5 Pro, with a 2560 × 1440 desktop and 1280 × 720 returned frames. Node 24.16.0 ran an authenticated local HTTP request through the gateway, per-action approval callback, native input and screenshot path. Timings start just before sending the first request and end after decoding the final response into PNG bytes. Setup, initial observation, the later independent check, model time, human approval time and WAN latency are excluded. Both modes include the local safety checks. The short trials exercised the host driver, without a remote paired desktop client.

### App checks

- Preview 11.0 opened generated six-page PDFs. Each page had a distinct background. In this Mac's continuous view, Right Arrow scrolled sideways during calibration. Before drawing cases, I mapped forward and backward to the app's Next Item and Previous Item shortcuts, Option–Down and Option–Up. A pass required the Accessibility page at the starting viewport center, the new marker in the returned frame and the same marker in a later frame.
- Numbers 14.4 imported an 8 × 11 CSV. A guarded click selected D6 before timing. The checker required the exact selected rows and columns in the screenshot and again in a later capture. For single cells, it also checked the cell value in the status bar. For ranges the status bar had to leave the single-cell state. The range check shares the same header detector across frames and is sensitive to theme, zoom and layout.
- Script Editor 2.11 and TextEdit 1.21 opened synthetic sentences. Script Editor was used only to edit text. No script was run. The checker compared the exact text, caret and selection through Accessibility. The changed line also had to match a later capture within two pixel columns for caret blink. This checks visible change and agreement with the later state, without OCR.
- The later check waited 440 ms outside the timer. A missing final frame or an incomplete positive sequence failed even if the later state matched. Xcode showed a setup dialog in calibration and was closed without accepting any options. It was never in the randomized plan.

The independent guard checked the foreground app, a unique test title, the process, window bounds, focused control, unexpected sheets and held keys or mouse buttons. Each input required a matching planned action. The checks cannot rule out every race between permission and dispatch. A small successful denial sample cannot establish safety for arbitrary apps, destructive actions or concurrent user input.

## Screenshot checker

The [earlier study](computer-use-randomized.md) remains at 22/24 in each revised mode. Its checker used 13 center-line samples. The [replacement](../apps/gateway/scripts/computer-image-check.mjs) measures the interior of the intended control and the four edge bands. It requires at least 70% coverage, at least 50% in every edge band and less than 15% in the same region before the action. It ignores nonopaque pixels, permits 36 levels of channel variation, and rejects malformed or out-of-bounds inputs. This test recognizes a newly appearing solid marker. It cannot establish document correctness by itself.

The [independent image draw](pr-reports/perf-computer-image-holdout.csv) accepted 32/32 positives and rejected 72/72 negatives. Negatives included stale colors, content changes on an already colored field, neighboring fields, wrong colors, partial fills, stripes and transparency. The [diagnostic Chrome replay](pr-reports/perf-computer-checker-replay.csv) recovered four obscured receipts across the two current modes, preserved the eight previous positives and rejected a genuinely early frame from an older helper. The redirected Tab still stopped before typing. The replay used known cases and contributes no new holdout wins.

## Repeat the experiment

From the repository root, run `node --test apps/gateway/scripts/computer-image-check.test.mjs` for the deterministic checker tests. Run `node apps/gateway/scripts/mac-benchmark/check-images.mjs` for a new independent image draw, or `node apps/gateway/scripts/mac-benchmark/run.mjs --draw` for a preview of a new plan. Neither command operates the desktop.

For live tests, build the gateway with `pnpm --filter @fauve/gateway build`. Use a free, unlocked desktop matching the geometry above, including the Numbers layout. Close the four benchmark apps first. The runner needs Accessibility and Screen Recording access and the Swift compiler. It uses real input, launches one temporary document per attempt, and refuses an already-running target app. Leave the mouse and keyboard idle. Run `node apps/gateway/scripts/mac-benchmark/run.mjs --live-safety` for only the denial checks or `node apps/gateway/scripts/mac-benchmark/run.mjs --live` for a fresh draw including both safety and timed trials. The runner saves the generated plan and sanitized JSON lines in a unique directory under `.reviews`. A guard failure can leave a test window open for inspection. Report the interrupted row separately. Never silently reroll the plan.

The full measurements used the local harness. The [packaged runner](../apps/gateway/scripts/mac-benchmark/run.mjs) uses the same generator and scoring logic with an in-memory store and a dedicated output directory. Its separate live safety smoke test passed 8/8. Those repeats are excluded from the holdout.

| Frozen artifact                                                              | SHA-256                                                            |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Native production helper                                                     | `534d85b849b86166dc3fcfa935881a9c998c756410201d7341cc050c3d2525d9` |
| Marker checker                                                               | `fa3f1764b68f84626ff1a9be198f427111b6d0b78f7aaa8b8cef0664a210d6d7` |
| Original native judge                                                        | `2e4cab257cc710c4541e8a96273d1a04879e7d30b9bd85b5e1e3d027b025f3b5` |
| Original native runner                                                       | `40ef74a57a620a4e9a5a35ebff7292c736309736554297baec1b72f024214adb` |
| Drawn plan serialized with two-space JSON indentation and a trailing newline | `8bbeba87df05722ba0f25f43b9d2bbe9e394cb77e9a758791a104015f39b110f` |
