#pragma once
#include <CoreGraphics/CoreGraphics.h>

CFTypeRef _Nullable FauveCopyTarget(CGDirectDisplayID display, int width, int height,
    const char * _Nullable sequence, int index, int x, int y, bool typing, bool keyboard,
    bool nextType, bool nextKey, int tab) CF_RETURNS_RETAINED;
bool FauveTargetReady(CFTypeRef _Nonnull target);
bool FauveContinue(CFTypeRef _Nonnull target);
void FauveForgetTarget(void);
CFDataRef _Nullable FauveCopyBaseline(CGDirectDisplayID display, int width, int height,
    CFTypeRef _Nullable target) CF_RETURNS_RETAINED;
CFDataRef _Nullable FauveCopyScreenshot(CGDirectDisplayID display, int width, int height,
    CFDataRef _Nullable baseline, CFTypeRef _Nullable target, int settleMs, bool submit,
    bool skip, int x, int y, int w, int h) CF_RETURNS_RETAINED;
CFDataRef _Nullable FauveCopyFixture(CGImageRef _Nonnull image, int settleMs, bool submit, bool skip,
    int x, int y, int w, int h) CF_RETURNS_RETAINED;
bool FauveFrameReady(bool changed, bool quiet, int elapsedMs, int minimumMs);
