#import "StillCapture.h"
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <CoreImage/CoreImage.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>

static dispatch_time_t deadline(void) {
    return dispatch_time(DISPATCH_TIME_NOW, 1500 * NSEC_PER_MSEC);
}

API_AVAILABLE(macos(14.0))
static SCContentFilter *filterForDisplay(CGDirectDisplayID display, BOOL invalidate) {
    static SCContentFilter *cached;
    static CGDirectDisplayID cachedDisplay;
    static NSTimeInterval expires;
    static CGRect bounds;
    static size_t pixels;
    CGRect current = CGDisplayBounds(display);
    size_t pixelWidth = CGDisplayPixelsWide(display);
    @synchronized([SCContentFilter class]) {
        if (invalidate) {
            cached = nil;
            expires = 0;
            return nil;
        }
        if (cachedDisplay == display && CGRectEqualToRect(current, bounds) &&
            pixelWidth == pixels && NSProcessInfo.processInfo.systemUptime < expires) {
            return cached;
        }
    }
    dispatch_semaphore_t ready = dispatch_semaphore_create(0);
    __block SCContentFilter *filter;
    [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:YES
        completionHandler:^(SCShareableContent *content, NSError *error) {
            for (SCDisplay *screen in (error ? @[] : content.displays)) {
                if (screen.displayID == display) {
                    filter = [[SCContentFilter alloc] initWithDisplay:screen excludingWindows:@[]];
                    break;
                }
            }
            dispatch_semaphore_signal(ready);
        }];
    if (dispatch_semaphore_wait(ready, deadline()) || !filter) return nil;
    @synchronized([SCContentFilter class]) {
        cached = filter;
        bounds = current;
        pixels = pixelWidth;
        cachedDisplay = display;
        expires = NSProcessInfo.processInfo.systemUptime + 20;
    }
    return filter;
}

static BOOL matches(CGDirectDisplayID display, int width, int height) {
    CGRect bounds = CGDisplayBounds(display);
    return display == CGMainDisplayID() && CGPreflightScreenCaptureAccess()
        && width == (int)MIN(1280, bounds.size.width) && width > 0 && height > 0
        && height == (int)round(bounds.size.height * width / bounds.size.width);
}

static CGImageRef copyFrame(CGDirectDisplayID display, int width, int height, int scale) {
    if (@available(macOS 14.0, *)) {
        if (!matches(display, width, height)) return NULL;
        SCContentFilter *filter = filterForDisplay(display, NO);
        if (!filter) return NULL;
        SCStreamConfiguration *config = [SCStreamConfiguration new];
        config.width = width * scale;
        config.height = height * scale;
        config.showsCursor = NO;
        config.pixelFormat = kCVPixelFormatType_32BGRA;
        dispatch_semaphore_t ready = dispatch_semaphore_create(0);
        __block id frame;
        [SCScreenshotManager captureImageWithFilter:filter configuration:config
            completionHandler:^(CGImageRef image, NSError *error) {
                if (image && !error) frame = (__bridge id)image;
                dispatch_semaphore_signal(ready);
            }];
        if (dispatch_semaphore_wait(ready, deadline()) || !frame ||
            !matches(display, width, height)) {
            filterForDisplay(display, YES);
            return NULL;
        }
        CGImageRef image = (__bridge CGImageRef)frame;
        if (CGImageGetWidth(image) != config.width || CGImageGetHeight(image) != config.height)
            return NULL;
        return CGImageRetain(image);
    }
    return NULL;
}

static CFDataRef copyPNG(CGImageRef image, int width, int height, int x, int y, int w, int h) {
    @autoreleasepool {
        if (width <= 0 || height <= 0 || x < 0 || y < 0 || w < 0 || h < 0 ||
            x > width - w || y > height - h || w > 640 || h > 640 ||
            ((w == 0 || h == 0) && (x || y || w || h))) return NULL;
        size_t scale = w ? 2 : 1;
        if (CGImageGetWidth(image) != width * scale || CGImageGetHeight(image) != height * scale)
            return NULL;
        CGImageRef crop = w ? CGImageCreateWithImageInRect(image, CGRectMake(x*2, y*2, w*2, h*2))
                            : CGImageRetain(image);
        if (!crop) return NULL;
        static CIContext *context;
        static dispatch_once_t once;
        dispatch_once(&once, ^{
            context = [CIContext contextWithOptions:@{kCIContextCacheIntermediates: @NO}];
        });
        CGColorSpaceRef rgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        NSData *png = [context PNGRepresentationOfImage:[CIImage imageWithCGImage:crop]
            format:kCIFormatRGBA8 colorSpace:rgb options:@{}];
        CGColorSpaceRelease(rgb);
        CGImageRelease(crop);
        if (!png.length || png.length > 4000000) return NULL;
        return (__bridge_retained CFDataRef)png;
    }
}

@interface FauveTarget : NSObject
@property(nonatomic, strong) id app;
@property(nonatomic, strong) id window;
@property(nonatomic, strong) id focus;
@property(nonatomic, strong) id hit;
@property(nonatomic, strong) id destination;
@property(nonatomic, strong) id destinationHit;
@property(nonatomic) CGPoint destinationPoint;
@property(nonatomic) int tab;
@property(nonatomic) BOOL singleLine;
@property(nonatomic) CGRect windowCrop;
@property(nonatomic, strong) NSData *windowBefore;
@property(nonatomic, copy) NSString *sequence;
@property(nonatomic) int index;
@property(nonatomic) BOOL typing, keyboard, nextType, nextKey, hasPoint;
@property(nonatomic) CGRect frame, crop, displayBounds;
@property(nonatomic) CGPoint point;
@property(nonatomic) CGDirectDisplayID display;
@property(nonatomic) NSTimeInterval expires;
@end
@implementation FauveTarget
@end

static FauveTarget *pendingTarget;

static AXUIElementRef element(id object) {
    return (__bridge AXUIElementRef)object;
}

static id attribute(id object, CFStringRef key) {
    if (!object) return nil;
    CFTypeRef value = NULL;
    if (AXUIElementCopyAttributeValue(element(object), key, &value) != kAXErrorSuccess) return nil;
    return CFBridgingRelease(value);
}

static CGRect frameOf(id object) {
    id pos = attribute(object, kAXPositionAttribute);
    id size = attribute(object, kAXSizeAttribute);
    CGRect frame = CGRectZero;
    if (!pos || !size ||
        !AXValueGetValue((__bridge AXValueRef)pos, kAXValueCGPointType, &frame.origin) ||
        !AXValueGetValue((__bridge AXValueRef)size, kAXValueCGSizeType, &frame.size)) return CGRectNull;
    return frame;
}

static BOOL sameElement(id a, id b) {
    return a && b && CFEqual((__bridge CFTypeRef)a, (__bridge CFTypeRef)b);
}

static BOOL editable(id focus) {
    NSString *role = attribute(focus, kAXRoleAttribute);
    NSNumber *enabled = attribute(focus, kAXEnabledAttribute);
    Boolean writable = false;
    return ([role isEqualToString:@"AXTextArea"] || [role isEqualToString:@"AXTextField"] ||
            [role isEqualToString:@"AXComboBox"] || [role isEqualToString:@"AXSearchField"]) &&
        (!enabled || enabled.boolValue) &&
        AXUIElementIsAttributeSettable(element(focus), kAXValueAttribute, &writable) == kAXErrorSuccess &&
        writable &&
        ![attribute(focus, kAXSubroleAttribute) isEqualToString:@"AXSecureTextField"];
}

static id hitAt(CGPoint point) {
    AXUIElementRef system = AXUIElementCreateSystemWide();
    AXUIElementRef hit = NULL;
    AXUIElementCopyElementAtPosition(system, point.x, point.y, &hit);
    CFRelease(system);
    return CFBridgingRelease(hit);
}

static BOOL belongsTo(id hit, id ancestor) {
    for (int i = 0; hit && i < 10; i++) {
        if (sameElement(hit, ancestor)) return YES;
        hit = attribute(hit, kAXParentAttribute);
    }
    return NO;
}

static id adjacentField(id focus, int direction, id window) {
    if ((direction != 1 && direction != -1) || !editable(focus)) return nil;
    id parent = attribute(focus, kAXParentAttribute);
    NSArray *children = attribute(parent, kAXChildrenAttribute);
    if (!children.count || children.count > 128) return nil;
    NSUInteger position = [children indexOfObject:focus];
    if (position == NSNotFound || (!position && direction < 0)) return nil;
    NSUInteger next = position + direction;
    if (next >= children.count) return nil;
    id field = children[next];
    if (sameElement(field, focus) || !editable(field) ||
        !sameElement(attribute(field, kAXWindowAttribute), window)) return nil;
    return field;
}

static BOOL destinationMatches(FauveTarget *t) {
    return sameElement(adjacentField(t.focus, t.tab, t.window), t.destination) &&
        sameElement(hitAt(t.destinationPoint), t.destinationHit) &&
        belongsTo(t.destinationHit, t.destination);
}

static BOOL windowMatches(FauveTarget *t) {
    if (CGMainDisplayID() != t.display ||
        !CGRectEqualToRect(CGDisplayBounds(t.display), t.displayBounds) ||
        ![attribute(t.app, kAXFrontmostAttribute) boolValue] ||
        !sameElement(attribute(t.app, kAXFocusedWindowAttribute), t.window) ||
        !CGRectEqualToRect(t.frame, frameOf(t.window)) ||
        [attribute(t.window, CFSTR("AXSheets")) count] > 0) return NO;
    return !t.hasPoint || sameElement(hitAt(t.point), t.hit);
}

void FauveForgetTarget(void) {
    @synchronized([FauveTarget class]) { pendingTarget = nil; }
}

CFTypeRef FauveCopyTarget(CGDirectDisplayID display, int width, int height,
                          const char *sequence, int index, int x, int y, bool typing, bool keyboard,
                          bool nextType, bool nextKey, int tab) {
    @autoreleasepool {
        NSString *token = sequence ? [NSString stringWithUTF8String:sequence] : nil;
        FauveTarget *previous;
        @synchronized([FauveTarget class]) {
            previous = pendingTarget;
            pendingTarget = nil;
        }
        if (index && (!previous || ![previous.sequence isEqualToString:token] ||
                      previous.index + 1 != index || previous.nextType != typing ||
                      previous.nextKey != (keyboard && !typing) ||
                      previous.expires <= NSProcessInfo.processInfo.systemUptime ||
                      !windowMatches(previous))) return NULL;
        NSRunningApplication *active = NSWorkspace.sharedWorkspace.frontmostApplication;
        if (!active || active.processIdentifier <= 0 ||
            [active.bundleIdentifier isEqualToString:@"com.apple.loginwindow"]) return NULL;
        FauveTarget *t = [FauveTarget new];
        t.app = CFBridgingRelease(AXUIElementCreateApplication(active.processIdentifier));
        AXUIElementSetMessagingTimeout(element(t.app), 0.25);
        t.window = attribute(t.app, kAXFocusedWindowAttribute);
        t.frame = frameOf(t.window);
        t.display = display;
        t.displayBounds = CGDisplayBounds(display);
        if (!t.window || CGRectIsEmpty(t.frame) || (index && !sameElement(t.window, previous.window)))
            return NULL;
        t.sequence = token;
        t.index = index;
        t.typing = typing;
        t.keyboard = keyboard;
        t.nextType = nextType;
        t.nextKey = nextKey;
        CGRect visible = CGRectIntersection(t.frame, t.displayBounds);
        if (CGRectIsEmpty(visible)) return NULL;
        CGFloat sx = width / t.displayBounds.size.width, sy = height / t.displayBounds.size.height;
        t.windowCrop = CGRectIntegral(CGRectApplyAffineTransform(visible, CGAffineTransformMakeScale(sx, sy)));
        if (x >= 0 && y >= 0 && token) {
            t.hasPoint = YES;
            t.point = CGPointMake(x/sx, y/sy);
            t.hit = hitAt(t.point);
            if (!CGRectContainsPoint(visible, t.point) ||
                !sameElement(attribute(t.hit,kAXWindowAttribute),t.window)) return NULL;
        }
        if (keyboard) {
            t.focus = attribute(t.app, kAXFocusedUIElementAttribute);
            if (index && !sameElement(t.focus, previous.focus)) return NULL;
            if (token && (!t.focus || (typing && !editable(t.focus)))) return NULL;
            if (index && previous.hasPoint) {
                t.hasPoint = YES;
                t.point = previous.point;
                t.hit = previous.hit;
            }
        }
        if (token && tab && nextType) {
            if (!keyboard || typing || (t.hasPoint && !belongsTo(t.hit, t.focus))) return NULL;
            t.tab = tab;
            t.destination = adjacentField(t.focus, tab, t.window);
            if (!t.destination) return NULL;
            CGRect box = frameOf(t.destination);
            if (CGRectIsEmpty(box) || !CGRectContainsRect(visible, box)) return NULL;
            t.destinationPoint = CGPointMake(CGRectGetMidX(box), CGRectGetMidY(box));
            t.destinationHit = hitAt(t.destinationPoint);
            if (!belongsTo(t.destinationHit, t.destination)) return NULL;
        }
        id field = t.destination ?: (keyboard ? t.focus : t.hit);
        if (field && editable(field)) {
            CGRect box = frameOf(field);
            if (!CGRectIsEmpty(box)) {
                CGRect local = CGRectIntersection(visible, CGRectInset(box, -6, -6));
                if (!CGRectIsEmpty(local)) visible = local;
            }
            t.singleLine = ![attribute(field, kAXRoleAttribute) isEqualToString:@"AXTextArea"];
        }
        t.crop = CGRectIntegral(CGRectApplyAffineTransform(visible, CGAffineTransformMakeScale(sx, sy)));
        return CFBridgingRetain(t);
    }
}

bool FauveTargetReady(CFTypeRef target) {
    @autoreleasepool {
        FauveTarget *t = (__bridge FauveTarget *)target;
        if (!windowMatches(t)) return false;
        if (!t.keyboard) return true;
        id focus = attribute(t.app, kAXFocusedUIElementAttribute);
        return (!t.destination || destinationMatches(t)) &&
            (sameElement(t.focus,focus) || (!t.sequence && !t.focus && !focus)) &&
            (!t.typing || !t.sequence || editable(focus));
    }
}

bool FauveContinue(CFTypeRef target) {
    @autoreleasepool {
        FauveTarget *t = (__bridge FauveTarget *)target;
        if (!t.sequence || !windowMatches(t)) return false;
        id focus = attribute(t.app,kAXFocusedUIElementAttribute);
        if (t.typing && !sameElement(t.focus,focus)) return false;
        if (t.destination) {
            if (!sameElement(focus, t.destination) || !destinationMatches(t)) return false;
            t.hasPoint = YES;
            t.point = t.destinationPoint;
            t.hit = t.destinationHit;
        }
        if (t.nextType && (!editable(focus) ||
            (t.hasPoint && !belongsTo(t.hit, focus)))) return false;
        if (t.nextKey && !focus) return false;
        t.focus = focus;
        t.expires = NSProcessInfo.processInfo.systemUptime + 20;
        @synchronized([FauveTarget class]) { pendingTarget = t; }
        __weak FauveTarget *saved = t;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 20 * NSEC_PER_SEC),
            dispatch_get_global_queue(QOS_CLASS_UTILITY,0), ^{
                @synchronized([FauveTarget class]) {
                    if (pendingTarget == saved) pendingTarget = nil;
                }
            });
        return true;
    }
}

static NSData *sampleArea(CGImageRef image, CGRect area) {
    CGImageRef crop = !CGRectIsNull(area) ? CGImageCreateWithImageInRect(image, area)
                             : CGImageRetain(image);
    if (!crop) return nil;
    const int width = 320, height = 180;
    NSMutableData *data = [NSMutableData dataWithLength:width * height * 4];
    CGColorSpaceRef rgb = CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx = CGBitmapContextCreate(data.mutableBytes, width, height, 8, width * 4, rgb,
                                             (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(rgb);
    if (!ctx) { CGImageRelease(crop); return nil; }
    CGContextDrawImage(ctx, CGRectMake(0, 0, width, height), crop);
    CGImageRelease(crop);
    CGContextRelease(ctx);
    return data;
}

static NSData *thumbnail(CGImageRef image, CFTypeRef target) {
    return sampleArea(image, target ? ((__bridge FauveTarget *)target).crop : CGRectNull);
}

CFDataRef FauveCopyBaseline(CGDirectDisplayID display, int width, int height, CFTypeRef target) {
    @autoreleasepool {
        CGImageRef frame = copyFrame(display, width, height, 1);
        if (!frame) return NULL;
        FauveTarget *t = (__bridge FauveTarget *)target;
        if (t.singleLine && t.keyboard) t.windowBefore = sampleArea(frame, t.windowCrop);
        NSData *result = thumbnail(frame, target);
        CGImageRelease(frame);
        return (__bridge_retained CFDataRef)result;
    }
}

bool FauveFrameReady(bool changed, bool quiet, int elapsedMs, int minimumMs) {
    return elapsedMs >= 400 || (changed && quiet && elapsedMs >= minimumMs);
}

static BOOL substantialChange(NSData *before, NSData *after) {
    if (!before.length || before.length != after.length) return NO;
    const uint8_t *a = before.bytes, *b = after.bytes;
    NSUInteger count = 0, threshold = before.length / 100;
    for (NSUInteger i = 0; i < before.length; i++) {
        if (abs(a[i] - b[i]) >= 12 && ++count > threshold) return YES;
    }
    return NO;
}

static BOOL busy(FauveTarget *t) {
    return [attribute(t.focus, kAXElementBusyAttribute) boolValue] ||
        [attribute(t.window, kAXElementBusyAttribute) boolValue];
}

static CFDataRef copySettled(int width, int height, CFDataRef baseline, CFTypeRef target,
                             int settleMs, bool submit, bool skip, int x, int y, int w, int h,
                             CGImageRef (^take)(void)) {
    @autoreleasepool {
        NSTimeInterval start = NSProcessInfo.processInfo.systemUptime;
        NSData *previous = nil;
        BOOL retried = NO;
        FauveTarget *t = (__bridge FauveTarget *)target;
        BOOL watchField = submit && t.singleLine;
        int limit = watchField ? 1800 : (submit ? 600 : 400);
        NSData *firstUpdate = nil;
        NSData *previousArea = nil;
        if (settleMs) [NSThread sleepForTimeInterval:(baseline ? settleMs : 400) / 1000.0];
        for (;;) {
            int elapsed = (int)((NSProcessInfo.processInfo.systemUptime - start) * 1000);
            CGImageRef frame = take();
            if (!frame) {
                if (retried || elapsed > limit) return NULL;
                retried = YES;
                previous = nil;
                previousArea = nil;
                [NSThread sleepForTimeInterval:0.035];
                continue;
            }
            NSData *sample = baseline ? thumbnail(frame,target) : nil;
            BOOL changed = sample && ![sample isEqualToData:(__bridge NSData *)baseline];
            BOOL quiet = [sample isEqualToData:previous];
            BOOL ready = submit ? (elapsed >= 400 && quiet) :
                FauveFrameReady(changed,quiet,elapsed,settleMs);
            if (watchField && baseline) {
                BOOL fieldChanged = substantialChange((__bridge NSData *)baseline, sample);
                BOOL progressed = NO;
                if (!fieldChanged && t.windowBefore) {
                    NSData *area = sampleArea(frame, t.windowCrop);
                    if (!firstUpdate && substantialChange(t.windowBefore, area)) firstUpdate = area;
                    progressed = [area isEqualToData:previousArea] && substantialChange(firstUpdate, area);
                    previousArea = area;
                } else {
                    previousArea = nil;
                }
                ready = ready && (fieldChanged || progressed) && !busy(t);
            }
            if (!baseline || ready || elapsed >= limit) {
                if (skip) {
                    CGImageRelease(frame);
                    return changed && quiet && ready ? CFDataCreate(NULL, NULL, 0) : NULL;
                }
                CFDataRef png = copyPNG(frame, width, height, x, y, w, h);
                CGImageRelease(frame);
                return png;
            }
            CGImageRelease(frame);
            previous = sample;
            NSTimeInterval age = NSProcessInfo.processInfo.systemUptime - start;
            NSTimeInterval delay = submit && age < 0.4 ? 0.401 - age :
                (watchField && quiet ? 0.085 : 0.025);
            [NSThread sleepForTimeInterval:delay];
        }
    }
}

CFDataRef FauveCopyScreenshot(CGDirectDisplayID display, int width, int height,
                             CFDataRef baseline, CFTypeRef target, int settleMs, bool submit,
                             bool skip, int x, int y, int w, int h) {
    return copySettled(width, height, baseline, target, settleMs, submit, skip, x, y, w, h, ^{
        return copyFrame(display, width, height, w ? 2 : 1);
    });
}

CFDataRef FauveCopyFixture(CGImageRef image, int settleMs, bool submit, bool skip, int x, int y, int w, int h) {
    NSData *before = settleMs ? [NSMutableData dataWithLength:320 * 180 * 4] : nil;
    return copySettled(1280, 720, (__bridge CFDataRef)before, NULL, settleMs, submit, skip, x, y, w, h, ^{
        if (w) return CGImageRetain(image);
        CGColorSpaceRef rgb = CGColorSpaceCreateDeviceRGB();
        CGContextRef ctx = CGBitmapContextCreate(NULL, 1280, 720, 8, 0, rgb,
            (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
        CGColorSpaceRelease(rgb);
        CGContextSetInterpolationQuality(ctx, kCGInterpolationHigh);
        CGContextDrawImage(ctx, CGRectMake(0, 0, 1280, 720), image);
        CGImageRef scaled = CGBitmapContextCreateImage(ctx);
        CGContextRelease(ctx);
        return scaled;
    });
}
