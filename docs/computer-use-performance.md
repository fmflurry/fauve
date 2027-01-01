# Computer use performance

See the [randomized Mac comparison](computer-use-randomized.md) for the latest results. The [earlier live benchmark](computer-use-live-benchmark.md) measured one repeated workflow in Chrome and TextEdit. That workflow subsequently became part of the development suite.

## Earlier fixture benchmark before the focus and timing revisions

The workload simulates a click, 12 characters of text and Return. Each configuration runs once cold after host registration, then 20 times warm. The table shows nearest-rank percentiles. The measurements use an Apple M5 Pro, macOS 27.2.1 and Node 24.16.0. All four configurations use the same 2560 × 1440 test image with simulated input and immediate approvals.

| Gateway and driver                 | First run | Warm median | Warm p95 | Returned PNG bytes per task |
| ---------------------------------- | --------: | ----------: | -------: | --------------------------: |
| Original gateway at `a94959b`      |  2,156 ms |    2,215 ms | 2,223 ms |                     949,944 |
| Updated gateway with legacy driver |  1,978 ms |    2,009 ms | 2,033 ms |                     949,944 |
| Native individual actions          |    747 ms |      660 ms |   683 ms |                     949,944 |
| Native sequence                    |    761 ms |      657 ms |   665 ms |                     316,648 |

The native sequence ran 3.37× as fast as the original gateway on the fixture, a 70.3% drop in median latency. It saved 3 ms over native individual actions locally and returned one image for three inputs. The earlier sequence took 566 ms at the median. The next build took 657 ms with an additional observation after Return. The fixture uses simulated input, so it does not exercise live Accessibility checks. It also excludes two model round trips saved by a sequence. PNG byte counts exclude base64 expansion. Mean absolute error across decoded RGBA channels was 0 on this fixture.

| Median warm command time           |  Click |   Type | Return |
| ---------------------------------- | -----: | -----: | -----: |
| Updated gateway with legacy driver | 706 ms | 644 ms | 651 ms |
| Native individual actions          | 165 ms |  75 ms | 420 ms |
| Native sequence                    | 158 ms |  67 ms | 429 ms |

Command times include queueing and execution. Medians of individual commands need not sum to the task median. In the sequence, only Return produces a PNG.

## Where the time goes

1. **Dispatch.** A busy computer reuses its registration metadata for up to 20 seconds between polls. The native driver still checks permissions before every input. An emergency release goes to the front of the queue, requires Accessibility and skips settling and image encoding. The Node diagnostics channel `fauve.computer` publishes action kind, stage, duration and optional byte count. It omits targets, argument values and pixels. Command duration includes queue time. Approval time is separate.
2. **Capture.** On macOS 14 and later the host keeps a helper warm until release or 20 seconds of inactivity. It shares the ScreenCaptureKit still capture and PNG code with the paired Mac app. It takes pictures on demand. It compares fresh color samples with a pre-input thumbnail. It uses the visible editable control and a six-point margin when Accessibility provides the field bounds. Otherwise it uses the visible window, falling back to the full frame for individual actions without a target. The first check starts after 20 ms for typing, 25 ms for movement, 40 ms for a key, 45 ms for a click and 75 ms for scrolling. Two matching changed samples separated by at least 25 ms can finish the check early. Without a stable change the helper takes another sample at or after 400 ms. For Return or text containing a newline the helper checks again at or after 400 ms. It allows up to 600 ms for general input and 1,800 ms for single-line fields. For a single-line field, an early return requires a stable sample, a substantial field change or a second stable window update, and no Accessibility busy signal. A timeout ends observation. The final image can still show a pending operation. An unconfirmed intermediate input stops the sequence. A transient missing frame allows one read-only retry. Capture and encoding can extend these times. Ordinary individual actions retain the older driver when native preparation is unavailable.
3. **Fewer round trips.** Use `computer_sequence` for two to five predictable inputs on one computer. It sends each input separately through the same approval path, then returns one final image. No other sequence can take over that computer during the operation. For small details, `computer_region` accepts a rectangle up to 640 × 640 in full screenshot pixels. It returns a lossless crop at twice the coordinate scale. Divide the crop point by two and add the origin before using it as a click target. Actual detail depends on the display resolution.

## Safety and accuracy

- Use individual inputs at uncertain focus, navigation, sensitive operations or any decision that depends on a new screen. Sequences reject secret references. Use the existing computer-bound secret flow separately.
- A sequence checks the foreground app, window, display, sheets and the element at the pointer target. A click followed by typing requires a matching focused, writable field. The next step must present the same sequence ID and consecutive index within 20 seconds. The helper rechecks focus before dispatch and between text chunks. When Tab or Shift-Tab leads directly to typing, the helper requires a visible, writable, nonsecure adjacent sibling in the same window and verifies that the field actually received focus. Custom tab order or ambiguous nesting can interrupt a sequence. Modifier flags apply on key down and clear on key up. Use individual tools when an app lacks the required Accessibility information.
- A thumbnail change is evidence of redraw. It cannot prove which app has focus or that a task succeeded. For intermediate typing, clicks, keys and scrolling, failure to establish a changed, quiet frame halts the sequence. Pointer movement can be acknowledged after checking the target because capture hides the cursor. Verify the app's completion cue after submission. If the result is unclear, use a fresh screenshot without repeating the input.
- A refusal, Stop, disconnected call, loss of the turn, competing live control or reported size change interrupts the sequence. Stop withdraws pending actions. An input already delivered to the OS may have taken effect. The driver never resends an ambiguous input. Inspect the screen before continuing.
- Clients without the new protocol can keep using individual actions. They decline sequences and regions. A failed crop never returns the full screen instead.

## Reproduce

On macOS with the repository dependencies and Xcode tools installed, run these commands from the repository root.

```sh
pnpm --filter @fauve/gateway build
node apps/gateway/scripts/benchmark-computer.mjs 20
```

For the original gateway row of the comparison, also supply a trusted, compiled copy of the original gateway as the last argument. The following commands build the original gateway sources against the installed packages in a fresh directory.

```sh
mkdir -p .reviews
base=$(mktemp -d "$PWD/.reviews/computer-base.XXXXXX")
git archive a94959b apps/gateway/src apps/gateway/package.json apps/gateway/tsconfig.json tsconfig.base.json | tar -xf - -C "$base"
ln -s "$PWD/apps/gateway/node_modules" "$base/apps/gateway/node_modules"
pnpm exec tsc -p "$base/apps/gateway/tsconfig.json"
node apps/gateway/scripts/benchmark-computer.mjs 20 "$base/apps/gateway/dist"
```

The [benchmark](../apps/gateway/scripts/benchmark-computer.mjs) enters through the in-process MCP handler and the actual command queue. It measures through serialization and base64 decoding. It checks approval order and image dimensions outside the timed interval. The legacy driver runs real JXA permission probes, event construction and `sips`, copying the fixture in place of screen capture. The native driver uses helper IPC, event construction, pacing, synthetic frames, the production settling loop and lossless encoding. The fixture starts with a black reference thumbnail and presents a stable changed frame. The test also exercises a slow field transition and a two-stage update outside the control, motion outside a window, late submission, a delayed change, no change, continuous animation, transient and persistent missing frames, a display size mismatch, crop bounds and both corners of a 2× crop.

The benchmark posts no events and takes no desktop screenshots. It excludes real screen acquisition, app response, model inference, human approval delay and network transport. On a dedicated test Mac, measure those costs separately with a disposable local form. Check the focused field, exact text, one submission, final image, Stop during approval and a display change. Compare median and p95 alongside task success, incorrect targets and duplicate actions before drawing conclusions about live speed or accuracy.
