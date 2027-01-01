#import "StillCapture.m"
#include <assert.h>

static CGImageRef halves(CGFloat left, CGFloat right) {
    CGColorSpaceRef rgb = CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx = CGBitmapContextCreate(NULL, 320, 180, 8, 0, rgb,
        (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(rgb);
    assert(ctx);
    CGContextSetRGBFillColor(ctx, left, left, left, 1);
    CGContextFillRect(ctx, CGRectMake(0, 0, 160, 180));
    CGContextSetRGBFillColor(ctx, right, right, right, 1);
    CGContextFillRect(ctx, CGRectMake(160, 0, 160, 180));
    CGImageRef image = CGBitmapContextCreateImage(ctx);
    CGContextRelease(ctx);
    return image;
}

int main(void) {
    @autoreleasepool {
        CGImageRef dark = halves(0, 0), light = halves(1, 1), middle = halves(0.5, 0.5);
        CGImageRef outside = halves(0, 1);
        FauveTarget *window = [FauveTarget new];
        window.crop = CGRectMake(0, 0, 160, 180);
        CFTypeRef target = (__bridge CFTypeRef)window;
        NSData *local = thumbnail(dark, target);
        assert([local isEqualToData:thumbnail(outside, target)]);
        assert(![local isEqualToData:thumbnail(light, target)]);
        NSData *full = thumbnail(dark, NULL);
        assert(![full isEqualToData:thumbnail(outside, NULL)]);
        CGImageRelease(outside);
        CFDataRef initial = (__bridge CFDataRef)full;
        __block int samples = 0;
        CFDataRef delayed = copySettled(320, 180, initial, NULL, 25, false, true, 0, 0, 0, 0, ^{
            CGImageRef frames[] = {dark, dark, middle, light, light};
            assert(samples < 5);
            return CGImageRetain(frames[samples++]);
        });
        assert(delayed && CFDataGetLength(delayed) == 0 && samples == 5);
        CFRelease(delayed);
        for (int moving = 0; moving <= 1; ++moving) {
            samples = 0;
            NSTimeInterval start = NSProcessInfo.processInfo.systemUptime;
            CFDataRef ack = copySettled(320, 180, initial, NULL, 40, false, true, 0, 0, 0, 0, ^{
                samples++;
                return CGImageRetain(!moving ? dark : (samples % 2 ? light : middle));
            });
            assert(!ack && samples >= 2 && NSProcessInfo.processInfo.systemUptime - start >= 0.4);
        }
        CFDataRef screenshot = copySettled(320, 180, initial, NULL, 40, false, false, 0, 0, 0, 0, ^{
            return CGImageRetain(dark);
        });
        assert(screenshot && CFDataGetLength(screenshot) > 8);
        CFRelease(screenshot);
        samples = 0;
        CFDataRef recovered = copySettled(320, 180, initial, NULL, 25, false, true, 0, 0, 0, 0, ^{
            return ++samples == 1 ? (CGImageRef)NULL : CGImageRetain(light);
        });
        assert(recovered && samples == 3);
        CFRelease(recovered);
        NSTimeInterval submitted = NSProcessInfo.processInfo.systemUptime;
        samples = 0;
        CFDataRef late = copySettled(320, 180, initial, NULL, 40, true, true, 0, 0, 0, 0, ^{
            samples++;
            return CGImageRetain(NSProcessInfo.processInfo.systemUptime - submitted < 0.35 ? middle : light);
        });
        assert(late && samples >= 3 && NSProcessInfo.processInfo.systemUptime - submitted >= 0.4);
        CFRelease(late);
        window.singleLine = YES;
        window.windowCrop = CGRectMake(0, 0, 320, 180);
        window.windowBefore = full;
        outside = halves(0, 1);
        const uint8_t red[] = {255, 0, 0, 255}, green[] = {0, 130, 0, 255};
        assert(substantialChange([NSData dataWithBytes:red length:4],
                                 [NSData dataWithBytes:green length:4]));
        assert(!substantialChange(local, thumbnail(outside, target)));
        assert(substantialChange(full, thumbnail(outside, NULL)));
        NSTimeInterval processing = NSProcessInfo.processInfo.systemUptime;
        CFDataRef final = copySettled(320, 180, (__bridge CFDataRef)local, target, 40,
            true, false, 0, 0, 0, 0, ^{
                return CGImageRetain(NSProcessInfo.processInfo.systemUptime - processing < 0.81
                    ? outside : light);
            });
        assert(final && NSProcessInfo.processInfo.systemUptime - processing >= 0.81);
        CFRelease(final);
        samples = 0;
        CGImageRef result = halves(0, 0.5);
        CFDataRef external = copySettled(320, 180, (__bridge CFDataRef)local, target, 40,
            true, false, 0, 0, 0, 0, ^{
                return CGImageRetain(++samples <= 2 ? outside : result);
            });
        assert(external && samples >= 4 && samples < 10);
        CFRelease(external);
        CGImageRelease(result);
        CGImageRelease(outside);
        assert(!copySettled(320, 180, initial, NULL, 40, false, false, 0, 0, 0, 0, ^{
            return (CGImageRef)NULL;
        }));
        assert(!copyPNG(light, 160, 90, 158, 88, 3, 2));
        CGImageRelease(middle);
        CGImageRelease(light);
        CGImageRelease(dark);
    }
    return 0;
}
