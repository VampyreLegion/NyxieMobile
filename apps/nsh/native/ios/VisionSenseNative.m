//
// VisionSenseNative.m
// On-device Vision framework image classification for `VisionSenseHost`.
// Exports looi_vision_* C functions consumed by src/vision_sense/ios.rs.
// Runs entirely on the Neural Engine — no network, no model download.
//

#import <AVFoundation/AVFoundation.h>
#import <CoreImage/CoreImage.h>
#import <Foundation/Foundation.h>
#import <Vision/Vision.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static char *LooiVisionDupCString(NSString *text) {
    const char *utf8 = text ? text.UTF8String : "";
    if (!utf8) utf8 = "";
    size_t len = strlen(utf8);
    char *copy = (char *)malloc(len + 1);
    if (copy) memcpy(copy, utf8, len + 1);
    return copy;
}

static void LooiVisionSetError(char **errorOut, NSString *fallback) {
    if (!errorOut) return;
    *errorOut = LooiVisionDupCString(fallback ?: @"ERR_VISION: unavailable");
}

static NSString *LooiVisionJSON(NSDictionary *dict) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:dict options:0 error:nil];
    if (!data) return @"{}";
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"{}";
}

int32_t looi_vision_available(void) {
    return 1;
}

// Classify a JPEG frame on-device. Returns JSON {ok:true,labels:[{id,c}]} with
// at most 10 entries above a low-confidence floor (Apple's classifier is
// calibrated low; ~0.2 is already a strong signal). Must be called off the
// main thread; blocks up to 6s internally.
char *looi_vision_classify(const uint8_t *bytes, int64_t length, char **error_out) {
    if (error_out) *error_out = NULL;
    if (!bytes || length <= 0) {
        LooiVisionSetError(error_out, @"ERR_VISION: empty_frame");
        return NULL;
    }
    NSData *data = [NSData dataWithBytes:bytes length:(NSUInteger)length];
    CIImage *image = [CIImage imageWithData:data];
    if (!image) {
        LooiVisionSetError(error_out, @"ERR_VISION: decode_failed");
        return NULL;
    }
    VNClassifyImageRequest *request = [VNClassifyImageRequest new];
    NSError *visionError = nil;
    VNImageRequestHandler *handler = [[VNImageRequestHandler alloc] initWithCIImage:image options:@{}];
    if (![handler performRequests:@[ request ] error:&visionError]) {
        LooiVisionSetError(error_out,
            [NSString stringWithFormat:@"ERR_VISION: %@", visionError.localizedDescription ?: @"classify_failed"]);
        return NULL;
    }
    NSArray<VNClassificationObservation *> *observations = request.results;
    NSMutableArray *labels = [NSMutableArray array];
    for (VNClassificationObservation *observation in observations) {
        if (observation.confidence < 0.12) continue;
        [labels addObject:@{@"id" : observation.identifier ?: @"", @"c" : @(observation.confidence)}];
        if (labels.count >= 10) break;
    }
    return LooiVisionDupCString(LooiVisionJSON(@{@"ok" : @YES, @"labels" : labels}));
}

void looi_vision_free_string(char *ptr) {
    if (ptr) free(ptr);
}
