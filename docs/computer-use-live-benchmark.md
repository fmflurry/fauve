# Earlier computer use benchmarks on a live Mac

See the [randomized comparison](computer-use-randomized.md) for the later implementation and additional apps. The repeated cases below guided development and cannot establish general reliability.

**The guarded sequence completed 20/20 ordinary tasks, up from 8/20.** Native individual actions also completed 20/20. Against the original gateway the sequence ran 2.26× as fast in Chrome and 2.11× as fast in TextEdit. The extra local gain over native individual actions was small. The sequence also returned one image and used one tool call, with all three approvals intact.

## Guarded rerun

Each task clicked a field, typed a unique 12-character ASCII string and pressed Return. Each configuration ran once to warm up and ten more times per app, rotating their order each round. The [trial data](pr-reports/perf-computer-use-guarded.csv) includes the warm-ups and delayed-response trials. The table excludes warm-ups and delays. The p95 is the nearest rank, which is the maximum of ten measurements.

| App      | Path              | Complete |     Median |      p95 | Median PNG bytes |
| -------- | ----------------- | -------: | ---------: | -------: | ---------------: |
| Chrome   | Original          |    10/10 |   2,774 ms | 2,787 ms |          675,240 |
| Chrome   | Native individual |    10/10 | 1,254.5 ms | 1,365 ms |          710,911 |
| Chrome   | Guarded sequence  |    10/10 | 1,226.5 ms | 1,364 ms |        242,208.5 |
| TextEdit | Original          |    10/10 | 2,776.5 ms | 2,839 ms |        915,586.5 |
| TextEdit | Native individual |    10/10 |   1,376 ms | 1,481 ms |          980,851 |
| TextEdit | Guarded sequence  |    10/10 |   1,318 ms | 1,384 ms |        327,826.5 |

All final images passed the app-specific checks. Every TextEdit edit region matched a second capture taken at least 120 ms later. The saved document matched the full 33-task history. No native request fell back to the original driver. The sequence reduced median latency by 55.8% in Chrome and 52.5% in TextEdit relative to the original. Against native individual actions it saved 28 ms and 58 ms respectively, with about two thirds fewer PNG bytes. These small differences may vary between runs. The earlier Chrome sequence median included only the eight completions. The rerun took 41.5 ms longer at the median and completed all ten.

## Safety and freshness on the guarded build

The [safety trials](pr-reports/perf-computer-use-safety.csv) used the same local Chrome form. The independent test guard limited input to the disposable test windows.

| Perturbation                                                                 | Observed result                                                                                                                                                                             |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A separate status panel changed after a click that failed to focus the field | All five sequences stopped before asking for typing approval. Both the text and submission counts stayed at zero.                                                                           |
| A second field took focus or covered the target during typing approval       | All three focus switches and all three overlays stopped before text dispatch. The decoy received zero keyboard or input events.                                                             |
| Focus moved after the first 16 characters of a longer input                  | All three runs stopped with exactly the first chunk in the intended field. No events reached the decoy and no submission occurred.                                                          |
| The test gate denied typing or sent HTTP Stop during the second approval     | Both paths left the field empty. Immediately reenabling control did not resume the old sequence. Release took about 20 ms in this trial including polling. A standalone denial also passed. |
| A malformed, out-of-bounds or secret-bearing step followed a valid move      | The gateway rejected all three plans before asking for approval.                                                                                                                            |
| A small region was requested                                                 | The 24 × 20 request produced a 48 × 40 crop with the expected center color.                                                                                                                 |

With a 350 ms processing screen before confirmation, the original gateway, native individual path and guarded sequence each captured success 4/4 times. All three paths also captured success at 180 ms and 330 ms without a processing screen. Each of the 18 delayed trials submitted exactly once. The earlier native individual build had captured confirmation only 1/4 times at 350 ms.

The host compares the active window and checks the foreground app, window geometry, sheets and the Accessibility element under the target point. Before typing it verifies a writable, nonsecure field and checks focus again before dispatch and between text chunks. This includes TextEdit, which omitted the enabled attribute but reported a writable value. Return and text containing a newline trigger an additional observation at or after 400 ms. A failed frame can be read again once. No recovery path resends the input.

These measurements cover two apps on one Mac. They cannot establish a universal failure rate or guarantee that a slower service has committed an operation. A completed input sequence confirms dispatch. Verify the app's completion cue and request a new screenshot if it is still pending. Stop can prevent subsequent inputs, but cannot undo events already delivered to macOS.

## Earlier build before the four fixes

A task consists of one click, 12 characters of unique ASCII text and Return. Each configuration ran once to warm up and ten more times per app, rotating their order each round. The [per-trial CSV](pr-reports/perf-computer-use.csv) includes the warm-ups, failures and separate delayed-response trials.

| App      | Path              | Complete |     Median |      p95 | Median PNG bytes |
| -------- | ----------------- | -------: | ---------: | -------: | ---------------: |
| Chrome   | Original          |    10/10 | 2,731.5 ms | 2,797 ms |          621,931 |
| Chrome   | Native individual |    10/10 | 1,432.5 ms | 1,721 ms |          656,802 |
| Chrome   | Native sequence   |     8/10 |   1,185 ms | 1,418 ms |          224,712 |
| TextEdit | Original          |    10/10 | 2,771.5 ms | 2,855 ms |          860,483 |
| TextEdit | Native individual |    10/10 |   2,046 ms | 2,114 ms |          931,267 |
| TextEdit | Native sequence   |     0/10 |          — |        — |                — |

The table includes only completed tasks in latency and image statistics. A fast abort is a failure. Chrome interrupted one sequence after the click and one after typing. Neither submitted the form. All ten TextEdit sequences stopped after the click with the insertion point correctly placed. Median time to that interruption was 708.5 ms. No native request fell back to the legacy driver. The p95 is the nearest rank, which is the maximum for these small samples.

### What the earlier checks caught

- **Focus.** A Chrome handler prevented an input field from gaining focus and changed a separate status panel. Four of five sequences requested permission to type anyway. The test gate denied every such request. No text was posted. That build checked whether pixels changed and stabilized. That alone cannot identify the intended recipient of keystrokes.
- **Late confirmation.** The form showed a processing state followed by a success state after 350 ms. The original captured success 4/4 times. Native individual actions captured it 1/4 times. Chrome confirmed exactly one submission on all eight tasks. The three early native images showed the intermediate state, and subsequent checks confirmed success. Only one of four sequences reached Return. It captured success. In two additional trials with delays of 180 and 330 ms and no processing state, both individual paths captured success. Both sequences stopped after the click.
- **Unrelated motion.** A separate diagnostic build counted changes between consecutive 320 × 180 grayscale samples. In five more interrupted TextEdit clicks, each final comparison found zero changed pixels inside the test window and changes outside. In one case only five pixels changed, by at most two grayscale levels. The earlier settling loop required exact equality across the entire thumbnail. The diagnostic build is excluded from all timing results.
- **Stop and denial.** A real HTTP Stop during the second approval prevented typing and submission even when control was reenabled. The helper acknowledged release in approximately 19 ms in that trial, including polling granularity. A separate denied typing step left the focused field empty. Three invalid sequence tails were rejected before approval. An earlier attempt to test denial had stopped before reaching the second approval.
- **Region.** A 24 × 20 request returned a 48 × 40 image. The center color matched the requested location in the full screenshot.

## Measurement boundary

The environment was an Apple M5 Pro on macOS 27.2.1, a 2560 × 1440 logical display, 1280 × 720 returned frames, Node 24.16.0, Google Chrome 159.0.8154.113 and TextEdit 1.21. The original gateway was built from `a94959b` with the installed dependencies and shared package. Both gateways ran on loopback with isolated stores and authenticated MCP turns. An automated test callback granted or denied each step in place of a human. The benchmark checked the exact text, target and action order independently.

Timing started immediately before the first HTTP tool call and ended after parsing the final response and decoding its image from base64. It includes local HTTP, per-step test authorization, queueing, real macOS input, actual screen acquisition, settling and PNG encoding. It includes the guard work inside each authorization callback. It excludes app launch, host registration, target discovery, setup, post-task verification, LLM decisions, human reaction time and remote transport. The comparison covers the Mac host, leaving the paired Tauri client unmeasured.

Chrome used a temporary offline profile and local form. The benchmark checked field focus, click count, exact text, one Return, one submission and visual state markers. TextEdit used a disposable RTF document. The test checked the insertion point and document text through Accessibility, compared the final image around the edit against a later capture, and verified the saved document against the entire expected history. The scratch documents and browser profiles were removed. The report retains no screenshots.

The benchmark independently verified the foreground process, unique window and intended input target. These extra safeguards were part of the test harness. They limit what the results can establish about unattended operation. The [fixture benchmark](computer-use-performance.md) excludes live acquisition and application response. It should be used for regression checks separately from the live timings.
