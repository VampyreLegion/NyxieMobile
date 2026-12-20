//
// LocationNative.m
// CoreLocation bridge for `LocationHost` (one-shot fixes + continuous updates + cache).
// Exports looi_location_* C functions consumed by src/location_native/ios.rs.
//

#import <CoreLocation/CoreLocation.h>
#import <Foundation/Foundation.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static char *LooiLocationDupCString(NSString *text) {
    const char *utf8 = text ? text.UTF8String : "";
    if (!utf8) utf8 = "";
    size_t len = strlen(utf8);
    char *copy = (char *)malloc(len + 1);
    if (copy) memcpy(copy, utf8, len + 1);
    return copy;
}

static void LooiLocationSetError(char **errorOut, NSString *fallback) {
    if (!errorOut) return;
    *errorOut = LooiLocationDupCString(fallback ?: @"ERR_LOCATION: unavailable");
}

static NSString *LooiLocationJSON(NSDictionary *dict) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:dict options:0 error:nil];
    if (!data) return @"{}";
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"{}";
}

static NSDictionary * volatile gLooiLocationCache = nil;
static CLHeading * volatile gLooiHeadingCache = nil;

@interface LooiLocationDelegate : NSObject <CLLocationManagerDelegate>
@property(atomic, strong) NSDictionary *pendingFix;
@property(atomic, copy) NSString *pendingError;
@property(atomic, assign) dispatch_semaphore_t gate;
@property(atomic, strong) CLLocationManager *manager;
@end

@implementation LooiLocationDelegate

- (void)wakeWaiters {
    dispatch_semaphore_t gate = self.gate;
    if (gate) {
        self.gate = nil;
        dispatch_semaphore_signal(gate);
    }
}

- (void)locationManager:(CLLocationManager *)manager didUpdateLocations:(NSArray<CLLocation *> *)locations {
    CLLocation *latest = locations.lastObject;
    if (!latest || latest.horizontalAccuracy < 0) return;
    NSDictionary *existing = gLooiLocationCache;
    if (existing && latest.horizontalAccuracy > 200) return; // prefer quality fixes
    NSMutableDictionary *dict = [NSMutableDictionary dictionary];
    dict[@"lat"] = @(latest.coordinate.latitude);
    dict[@"lon"] = @(latest.coordinate.longitude);
    dict[@"accuracyM"] = @(latest.horizontalAccuracy);
    dict[@"speedMs"] = @(latest.speed >= 0 ? latest.speed : -1);
    dict[@"courseDeg"] = @(latest.course >= 0 ? latest.course : -1);
    dict[@"ts"] = @((int64_t)(latest.timestamp.timeIntervalSince1970 * 1000.0));
    CLHeading *heading = gLooiHeadingCache;
    if (heading && heading.trueHeading >= 0) dict[@"headingDeg"] = @(heading.trueHeading);
    gLooiLocationCache = dict;
    self.pendingFix = dict;
    [self wakeWaiters];
}

- (void)locationManager:(CLLocationManager *)manager didUpdateHeading:(CLHeading *)heading {
    if (heading.trueHeading >= 0) gLooiHeadingCache = heading;
}

- (void)locationManager:(CLLocationManager *)manager didFailWithError:(NSError *)error {
    self.pendingError = [NSString stringWithFormat:@"ERR_LOCATION: %@",
                         error.localizedDescription ?: @"fix failed"];
    [self wakeWaiters];
}

- (void)locationManagerDidChangeAuthorization:(CLLocationManager *)manager {
    [self wakeWaiters];
}

@end

static LooiLocationDelegate *gLooiDelegate(void) {
    static LooiLocationDelegate *delegate = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        delegate = [LooiLocationDelegate new];
    });
    return delegate;
}

static CLLocationManager *LooiLocationManager(void) {
    static CLLocationManager *manager = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        manager = [[CLLocationManager alloc] init];
        manager.delegate = gLooiDelegate();
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters;
        manager.activityType = CLActivityTypeFitness;
    });
    return manager;
}

static int32_t LooiLocationMapAuth(CLAuthorizationStatus status, BOOL servicesOn) {
    if (!servicesOn) return 4;
    switch (status) {
        case kCLAuthorizationStatusAuthorizedWhenInUse:
        case kCLAuthorizationStatusAuthorizedAlways:
            return 1;
        case kCLAuthorizationStatusDenied: return 2;
        case kCLAuthorizationStatusRestricted: return 3;
        default: return 0;
    }
}

static int32_t LooiLocationAuthCode(void) {
    BOOL servicesOn = [CLLocationManager locationServicesEnabled];
    return LooiLocationMapAuth(CLLocationManager.authorizationStatus, servicesOn);
}

int32_t looi_location_permission_status(void) {
    return LooiLocationAuthCode();
}

int32_t looi_location_request_permission(char **error_out) {
    int32_t current = LooiLocationAuthCode();
    if (current == 1 || current == 2 || current == 3 || current == 4) return current;
    LooiLocationDelegate *delegate = gLooiDelegate();
    dispatch_semaphore_t gate = dispatch_semaphore_create(0);
    delegate.pendingError = nil;
    delegate.pendingFix = nil;
    delegate.gate = gate;
    dispatch_async(dispatch_get_main_queue(), ^{
        [LooiLocationManager() requestWhenInUseAuthorization];
    });
    long waited = dispatch_semaphore_wait(gate, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(120 * NSEC_PER_SEC)));
    NSString *pending = delegate.pendingError;
    delegate.gate = nil;
    if (waited != 0) {
        LooiLocationSetError(error_out, @"ERR_LOCATION_TIMEOUT: authorization unanswered");
        return -1;
    }
    if (pending) {
        LooiLocationSetError(error_out, pending);
        return -1;
    }
    return LooiLocationAuthCode();
}

char *looi_location_current(char **error_out) {
    if (LooiLocationAuthCode() != 1) {
        LooiLocationSetError(error_out, LooiLocationAuthCode() == 0
            ? @"ERR_LOCATION_NOT_DETERMINED: permission not requested yet"
            : @"ERR_LOCATION_DENIED: location permission denied");
        return NULL;
    }
    NSDictionary *cached = gLooiLocationCache;
    if (cached) {
        int64_t ageMs = (int64_t)([NSDate date].timeIntervalSince1970 * 1000.0) - [cached[@"ts"] longLongValue];
        if (ageMs >= 0 && ageMs < 15000) return LooiLocationDupCString(LooiLocationJSON(cached));
    }
    LooiLocationDelegate *delegate = gLooiDelegate();
    dispatch_semaphore_t gate = dispatch_semaphore_create(0);
    delegate.pendingFix = nil;
    delegate.pendingError = nil;
    delegate.gate = gate;
    dispatch_async(dispatch_get_main_queue(), ^{
        [LooiLocationManager() requestLocation];
    });
    long waited = dispatch_semaphore_wait(gate, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(12 * NSEC_PER_SEC)));
    NSDictionary *fix = delegate.pendingFix;
    NSString *pending = delegate.pendingError;
    delegate.gate = nil;
    if (waited != 0 || !fix) {
        if (gLooiLocationCache) {
            return LooiLocationDupCString(LooiLocationJSON(gLooiLocationCache));
        }
        LooiLocationSetError(error_out, pending ?: @"ERR_LOCATION_TIMEOUT: no GPS fix in time");
        return NULL;
    }
    return LooiLocationDupCString(LooiLocationJSON(fix));
}

void looi_location_start_updates(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [LooiLocationManager() startUpdatingLocation];
        [LooiLocationManager() startUpdatingHeading];
    });
}

void looi_location_stop_updates(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [LooiLocationManager() stopUpdatingLocation];
        [LooiLocationManager() stopUpdatingHeading];
    });
}

char *looi_location_last(char **error_out) {
    NSDictionary *cached = gLooiLocationCache;
    if (!cached) {
        LooiLocationSetError(error_out, @"ERR_LOCATION_NO_FIX: no cached fix yet");
        return NULL;
    }
    return LooiLocationDupCString(LooiLocationJSON(cached));
}

void looi_location_free_string(char *ptr) {
    if (ptr) free(ptr);
}
