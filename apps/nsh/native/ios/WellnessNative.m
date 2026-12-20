//
// WellnessNative.m
// CoreMotion pedometer + haptics bridge for `WellnessHost`.
// Exports looi_wellness_* C functions consumed by src/wellness/ios.rs.
//

#import <CoreMotion/CoreMotion.h>
#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static char *LooiWellnessDupCString(NSString *text) {
    const char *utf8 = text ? text.UTF8String : "";
    if (!utf8) utf8 = "";
    size_t len = strlen(utf8);
    char *copy = (char *)malloc(len + 1);
    if (copy) memcpy(copy, utf8, len + 1);
    return copy;
}

static void LooiWellnessSetError(char **errorOut, NSString *fallback) {
    if (!errorOut) return;
    *errorOut = LooiWellnessDupCString(fallback ?: @"ERR_WELLNESS: unavailable");
}

static NSString *LooiWellnessJSON(NSDictionary *dict) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:dict options:0 error:nil];
    if (!data) return @"{}";
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"{}";
}

int32_t looi_wellness_available(void) {
    return [CMPedometer isStepCountingAvailable] ? 1 : 0;
}

static char *LooiWellnessQueryRange(int64_t startMs, int64_t endMs, char **error_out) {
    NSDate *start = [NSDate dateWithTimeIntervalSince1970:startMs / 1000.0];
    NSDate *end = [NSDate dateWithTimeIntervalSince1970:endMs / 1000.0];
    CMPedometer *pedometer = [[CMPedometer alloc] init];
    dispatch_semaphore_t gate = dispatch_semaphore_create(0);
    __block NSDictionary *result = nil;
    __block NSString *failure = nil;
    [pedometer queryPedometerDataFromDate:start toDate:end withHandler:^(CMPedometerData *data, NSError *error) {
        if (data) {
            NSMutableDictionary *dict = [NSMutableDictionary dictionary];
            dict[@"steps"] = @(data.numberOfSteps.longLongValue);
            dict[@"distanceM"] = @(data.distance.doubleValue);
            if (data.floorsUp) dict[@"floorsUp"] = @(data.floorsUp.doubleValue);
            if (data.floorsDown) dict[@"floorsDown"] = @(data.floorsDown.doubleValue);
            if (data.activeEnergyBurned) dict[@"activeEnergyKcal"] = @(data.activeEnergyBurned.doubleValue);
            result = dict;
        } else if (error) {
            failure = [NSString stringWithFormat:@"ERR_PEDOMETER: %@", error.localizedDescription ?: @"query failed"];
        }
        dispatch_semaphore_signal(gate);
    }];
    long waited = dispatch_semaphore_wait(gate, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(10 * NSEC_PER_SEC)));
    if (waited != 0) {
        LooiWellnessSetError(error_out, @"ERR_PEDOMETER_TIMEOUT");
        return NULL;
    }
    if (!result) {
        LooiWellnessSetError(error_out, failure ?: @"ERR_PEDOMETER: no data");
        return NULL;
    }
    return LooiWellnessDupCString(LooiWellnessJSON(result));
}

char *looi_wellness_pedometer_since(int64_t start_ms, char **error_out) {
    return LooiWellnessQueryRange(start_ms, (int64_t)([NSDate date].timeIntervalSince1970 * 1000.0), error_out);
}

char *looi_wellness_pedometer_days(int32_t days, char **error_out) {
    int32_t capped = days <= 0 ? 7 : (days > 31 ? 31 : days);
    NSCalendar *cal = [NSCalendar currentCalendar];
    NSDate *now = [NSDate date];
    NSMutableArray *out = [NSMutableArray array];
    NSString *firstError = nil;
    for (int32_t i = capped - 1; i >= 0; i--) {
        NSDate *dayStart = [cal dateByAddingUnit:NSCalendarUnitDay value:-i toDate:now options:0];
        NSDate *start = [cal startOfDayForDate:dayStart];
        NSDate *end = (i == 0) ? now : [cal dateByAddingUnit:NSCalendarUnitDay value:1 toDate:start options:0];
        char *err = NULL;
        char *one = LooiWellnessQueryRange(
            (int64_t)(start.timeIntervalSince1970 * 1000.0),
            (int64_t)(end.timeIntervalSince1970 * 1000.0), &err);
        if (one) {
            NSData *data = [NSData dataWithBytes:one length:strlen(one)];
            id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            if ([parsed isKindOfClass:NSDictionary.class]) {
                NSMutableDictionary *entry = [(NSDictionary *)parsed mutableCopy];
                NSDateFormatter *fmt = [NSDateFormatter new];
                fmt.dateFormat = @"yyyy-MM-dd";
                fmt.locale = [NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
                entry[@"date"] = [fmt stringFromDate:start];
                [out addObject:entry];
            }
            free(one);
        } else if (!firstError && err) {
            firstError = [NSString stringWithUTF8String:err];
        }
        if (err) free(err);
    }
    if (out.count == 0) {
        LooiWellnessSetError(error_out, firstError ?: @"ERR_PEDOMETER: no days returned");
        return NULL;
    }
    return LooiWellnessDupCString(LooiWellnessJSON(@{@"days": out}));
}

void looi_wellness_vibrate(const char *pattern) {
    NSString *name = pattern ? [NSString stringWithUTF8String:pattern] : @"impact_medium";
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([name hasPrefix:@"notify_"]) {
            UINotificationFeedbackGenerator *gen = [[UINotificationFeedbackGenerator alloc] init];
            [gen prepare];
            if ([name isEqualToString:@"notify_warning"]) {
                [gen notificationOccurred:UINotificationFeedbackTypeWarning];
            } else if ([name isEqualToString:@"notify_error"]) {
                [gen notificationOccurred:UINotificationFeedbackTypeError];
            } else {
                [gen notificationOccurred:UINotificationFeedbackTypeSuccess];
            }
            return;
        }
        UIImpactFeedbackStyle style = [name isEqualToString:@"impact_light"] ? UIImpactFeedbackStyleLight
                                 : [name isEqualToString:@"impact_heavy"] ? UIImpactFeedbackStyleHeavy
                                 : [name isEqualToString:@"impact_soft"] ? UIImpactFeedbackStyleSoft
                                 : UIImpactFeedbackStyleMedium;
        UIImpactFeedbackGenerator *gen = [[UIImpactFeedbackGenerator alloc] initWithStyle:style];
        [gen prepare];
        [gen impactOccurred];
        if ([name isEqualToString:@"success_triple"]) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.18 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                [[UIImpactFeedbackGenerator.alloc initWithStyle:style] impactOccurred];
            });
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.36 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                [[UIImpactFeedbackGenerator.alloc initWithStyle:style] impactOccurred];
            });
        }
    });
}

void looi_wellness_free_string(char *ptr) {
    if (ptr) free(ptr);
}
