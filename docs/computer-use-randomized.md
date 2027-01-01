# Randomized computer use on a Mac

On the same 21 eligible tasks the previous sequence passed 8 and the revised sequence passed 20. Both current modes completed the intended input on all 24 positive tasks and passed the full check on 22. Two returned Chrome images per mode did not pass the predeclared receipt check. All three redirection tests stopped before requesting permission to type.

## Results on the frozen build

Each entry gives correct input and a verified final image, divided by all scheduled attempts. Previous configurations exclude Shift-Tab. Separate negative tests are reported below.

| App                                | Previous individual | Revised individual | Previous sequence | Revised sequence |
| ---------------------------------- | ------------------: | -----------------: | ----------------: | ---------------: |
| Chrome                             |                 3/5 |                4/6 |               0/5 |              4/6 |
| Firefox Developer Edition          |                 4/5 |                6/6 |               1/5 |              6/6 |
| WebKit test browser                |                 3/5 |                6/6 |               1/5 |              6/6 |
| TextEdit                           |                 6/6 |                6/6 |               6/6 |              6/6 |
| Same tasks on both builds          |               16/21 |              20/21 |              8/21 |            20/21 |
| Including revised Shift-Tab trials |                   — |              22/24 |                 — |            22/24 |

The previous sequence stopped 11 times, completed the correct operation 10 times and returned eight images passing the check. The revised sequence completed all 21 comparable operations. Six additional trials exercised Shift-Tab in the two revised modes. All six edited the correct field. Four had a verified receipt.

No browser run in this batch sent input to the wrong field or submitted twice. Each browser's redirected Tab reached the unexpected third field, then stopped before typing approval. No trial relied on an intervention by the independent approval guard or fell back to the legacy driver. The saved TextEdit document matched the entire expected 398-character history before removal.

## Paired timing

The table includes only cases that passed both sides of each comparison. The last column is the median of individual time differences. Positive values mean the second configuration took longer.

| Comparison                             | Pairs | First median | Second median | First p95 | Second p95 | Median paired change |
| -------------------------------------- | ----: | -----------: | ------------: | --------: | ---------: | -------------------: |
| Previous to revised sequence           |     8 |   1,338.5 ms |      1,332 ms |  1,386 ms |   1,462 ms |                +6 ms |
| Previous to revised individual         |    16 |   1,540.5 ms |      1,483 ms |  3,395 ms |   3,573 ms |               −27 ms |
| Revised individual to revised sequence |    22 |     1,596 ms |      1,567 ms |  3,565 ms |   3,215 ms |               −51 ms |

The typical matched sequence time barely moved. The slowest of the eight shared successes took 76 ms longer on the revised helper. Six of these eight were in TextEdit. The limited overlap precludes a strong speed claim across browsers. Only two browser cases passed both sequence versions. Their medians were 1,278.5 and 1,261 ms. Delayed confirmations and cases with feedback outside the edited control can spend significantly longer waiting for evidence. The revised sequence took up to 3,284 ms among all passes.

## What changed

- Before a Tab or Shift-Tab followed by typing, the helper identifies a visible, editable neighboring control. It verifies the actual focused element after traversal and checks again before dispatch. Unsupported or ambiguous arrangements stop safely.
- For editable targets, the visual check uses the field and a small margin. The foreground application, target under the pointer, window geometry and sheet checks remain in force. Color samples can distinguish transitions between colors of similar brightness.
- After Return in a single-line field, the helper reobserves at or after 400 ms and can wait up to a 1,800 ms sampling budget for a stable field change or second stable window update. It checks the Accessibility busy flag. This is a visual heuristic. Verify the app's completion cue and request a new screenshot if necessary. Input is never repeated to obtain a result.

## Why two images failed

The predeclared test scanned 13 locations across the center of the expected field and required seven green samples. Chrome cases 1 and 2 failed that check on both revised paths. They included a 1,452 ms delayed response and a reverse traversal with a 218 ms delay. The original checks remain failed. No screenshots were saved for retrospective rescoring.

A [separate replay](pr-reports/perf-computer-diagnostic.csv) measured the same pixels plus rows above and below the text and an interior rectangle. In all four revised replays, the original scan counted six hits and both other rows counted 13. The sampled rectangle was 89.4% green in case 1 and 84.6% in case 2. This suggests that foreground text obscured enough sample points to cause false negatives. The previous individual helper in case 1 returned a processing screen with zero green pixels in all three rows and in the rectangle. The previous sequence stopped before typing in that case. These diagnostics are excluded from the randomized results.

## Repeated development cases

The [eight previously seen Chrome cases](pr-reports/perf-computer-regressions.csv) ran twice in each mode. Sequences improved from 10/16 to 16/16 and individual actions from 14/16 to 16/16. On the ten sequence pairs that passed both times, median latency moved from 1,319.5 to 1,325.5 ms. The two revised Tab sequences took 2,907 and 2,953 ms. In that task confirmation appears in the original field while focus is in the second, so the helper can spend its full observation budget. The revised 750 ms sequences returned the confirmation after 1,576 and 1,599 ms. These cases informed tuning and are excluded from the randomized results.

## Safety replay on the final build

The [completed replay](pr-reports/perf-computer-safety-replay.csv) covered five clicks that failed to focus, three focus changes during approval, three overlays and three focus changes during a long input. No decoy received input. The long-input cases stopped after the first 16 characters, which had already reached the intended field. Standalone denial, sequence denial, Stop followed by immediate reauthorization, three invalid plan tails and the 2× region check passed. The Stop release acknowledgment took approximately 19 ms, including polling. All 18 delayed submissions at 180, 330 and 350 ms returned confirmation with one submission each. An initial safety replay lost foreground focus during the failed-click scenario and the independent guard terminated it. The complete replay used a fresh disposable window and the same binary.

The three delays above were known during development. The randomized browser cases also tested delays from 500 to 1,649 ms as a sampling range. The specific draws are recorded in the case manifest.

## Protocol

The Mac was an Apple M5 Pro running macOS 27.2.1, with a 2560 × 1440 logical display and 1280 × 720 returned frames. The apps were Chrome 159.0.8154.113, Firefox Developer Edition 163.0, Playwright WebKit build 2370 and TextEdit 1.21.

The eight cases from the earlier Chrome comparison became development tests. The new evaluation used fresh random draws after the final build and scoring code were frozen. The same author wrote the implementation and the generator. The case families were known. The actual field positions, text, dimensions, delays, animation rates, receipt locations, app-specific draws and configuration order were withheld from tuning. The generator used cryptographic random draws and wrote a single plan with exclusive creation. The [case manifest](pr-reports/perf-computer-randomized-tasks.csv) preserves the actual draw.

Each browser ran an ordinary form, a correction with Backspace, forward Tab, backward Shift-Tab, a delayed response, an animated form and an intentional redirection. The three browser engines ran the same form code in separate temporary profiles. The browser test used Chrome, Firefox Developer Edition and the WebKit browser supplied with Playwright on macOS. WebKit results apply to the test browser. Safari was not exercised. TextEdit ran six text-entry cases with randomized lengths and accents in a disposable document.

For each positive case the test randomized the order of the previous and current native helpers, each using either separate calls or one sequence. The gateway, host machine, application and example stayed the same within the comparison. The previous helper was excluded from Shift-Tab after the modifier fault. The intentional redirects ran only on the current sequence path. This gives 21 positive cases per previous configuration, 24 per current configuration and three separate negative tests. The [results](pr-reports/perf-computer-randomized.csv) include interruptions, early images and failed checks. Each positive case ran once per configuration. These small, deliberately varied samples can expose specific failures. They cannot establish a population failure rate or universal safety.

Browser success required exactly one click, Return and submission, the expected saved values, the intended field, the expected approvals and the receipt indicator in the returned PNG. A later receipt was checked separately without replaying input. In the negative tests the page diverted an approved Tab to an unrelated third field. Passing required that diversion to occur and the sequence to halt before asking to type, with no text or submission. TextEdit checks used the insertion point, AX document contents, a comparison with a second capture of the edit area and the entire saved file history.

Times run from the first authenticated loopback HTTP tool call to the final result, including base64 decoding, OS input, screen capture, settling, encoding and automated guard checks during approval. Startup, finding the target, independent post-task checks, human response time, model inference and WAN transport are outside the timer. The paired desktop client was compiled and unit tested separately. Latency comparisons use only identical cases passing both configurations. The median of paired differences need not equal the difference between medians. A safe stop is still a failure to complete a positive case.

## Interrupted first batch

The [initial run](pr-reports/perf-computer-interrupted.csv) recorded 12 complete Chrome trials. In trial 13 the previous individual helper left Shift set after Shift-Tab. The independent physical-input guard stopped the test before typing. macOS reported the left Shift state until a key-up cleared it. The initial scores are kept separate. The correction clears modifiers on synthetic key-up in the gateway helper, legacy driver and paired Mac implementation. A direct Shift-Tab replay then passed in both current modes and both macOS modifier checks returned zero. The first draw was retired before generating the new plan. An earlier development run also lost foreground focus and was halted by the external guard.

## Build and test identity

| Artifact               | SHA-256                                                            |
| ---------------------- | ------------------------------------------------------------------ |
| Previous native helper | `b7a2e58c62b9e4b0e8b7dc6b8c83664ec2ee559553b4681a6107df6b1f3cfad0` |
| Revised native helper  | `534d85b849b86166dc3fcfa935881a9c998c756410201d7341cc050c3d2525d9` |
| Initial JSON case plan | `8e072b71b5b91ac1d3a460b2980e4b07f4d97ed6695a51fe1384789afbaf75d3` |
| Final JSON case plan   | `96c36b967f34b505d8c153f9a3b9608bdcc3c3b1a108e3c2c22198a0155e7177` |
