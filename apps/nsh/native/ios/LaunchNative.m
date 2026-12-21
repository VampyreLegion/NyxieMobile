// LaunchNative: UIApplication helpers for the "launch" native service —
// detect installed apps (canOpenURL) and open external URLs (custom schemes,
// universal links, itms-apps:// App Store pages) from the runtime worker.
#import <UIKit/UIKit.h>

static NSURL *LaunchNativeURL(const char *url) {
  if (!url) return nil;
  NSString *text = [NSString stringWithUTF8String:url];
  if (text.length == 0) return nil;
  return [NSURL URLWithString:text];
}

int looi_launch_can_open(const char *url) {
  NSURL *target = LaunchNativeURL(url);
  if (!target) return 0;
  if ([NSThread isMainThread]) {
    return [UIApplication.sharedApplication canOpenURL:target] ? 1 : 0;
  }
  __block BOOL ok = NO;
  dispatch_sync(dispatch_get_main_queue(), ^{
    ok = [UIApplication.sharedApplication canOpenURL:target];
  });
  return ok ? 1 : 0;
}

int looi_launch_open_url(const char *url) {
  NSURL *target = LaunchNativeURL(url);
  if (!target) return 0;
  dispatch_semaphore_t sem = dispatch_semaphore_create(0);
  __block BOOL ok = NO;
  dispatch_block_t work = ^{
    [UIApplication.sharedApplication
        openURL:target
        options:@{}
        completionHandler:^(BOOL success) {
          ok = success;
          dispatch_semaphore_signal(sem);
        }];
  };
  if ([NSThread isMainThread]) {
    work();
  } else {
    dispatch_async(dispatch_get_main_queue(), work);
  }
  if (dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(5 * NSEC_PER_SEC))) != 0) {
    return 0;
  }
  return ok ? 1 : 0;
}
