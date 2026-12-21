//
//  WebImageView.m
//  Native `looi.WebImageView`: loads a remote picture via URLSession off-thread and
//  renders it aspect-fit for the show_picture voice tool. Entry points hop to the
//  main queue when called off-main, matching the DeviceCamera view conventions.
//

#import <UIKit/UIKit.h>

@interface NyxWebImageView : UIView
@property (nonatomic, strong) UIImageView *imageView;
@property (nonatomic, strong) NSURLSessionDataTask *loadTask;
@end

@implementation NyxWebImageView

- (instancetype)initWithFrame:(CGRect)frame {
  self = [super initWithFrame:frame];
  if (self) {
    self.backgroundColor = UIColor.blackColor;
    _imageView = [[UIImageView alloc] initWithFrame:self.bounds];
    _imageView.contentMode = UIViewContentModeScaleAspectFit;
    _imageView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    [self addSubview:_imageView];
  }
  return self;
}

- (void)showURLString:(NSString *)urlString {
  [self.loadTask cancel];
  NSURL *url = urlString.length > 0 ? [NSURL URLWithString:urlString] : nil;
  if (!url) {
    self.imageView.image = nil;
    return;
  }
  __weak NyxWebImageView *weakSelf = self;
  self.loadTask = [[NSURLSession sharedSession]
      dataTaskWithURL:url
    completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
      UIImage *image = data.length > 0 ? [UIImage imageWithData:data] : nil;
      dispatch_async(dispatch_get_main_queue(), ^{
        NyxWebImageView *strongSelf = weakSelf;
        if (strongSelf) {
          strongSelf.imageView.image = image;
        }
      });
    }];
  [self.loadTask resume];
}

@end

static void nyx_run_on_main(dispatch_block_t block, BOOL wait) {
  if ([NSThread isMainThread]) {
    block();
  } else if (wait) {
    dispatch_sync(dispatch_get_main_queue(), block);
  } else {
    dispatch_async(dispatch_get_main_queue(), block);
  }
}

void *looi_web_image_view_create(void) {
  __block void *handle = NULL;
  nyx_run_on_main(^{
    NyxWebImageView *view = [[NyxWebImageView alloc] initWithFrame:CGRectZero];
    handle = (__bridge_retained void *)view;
  }, YES);
  return handle;
}

void looi_web_image_view_set_url(void *handle, const char *url) {
  if (!handle) {
    return;
  }
  NSString *urlString = url ? [NSString stringWithUTF8String:url] : @"";
  nyx_run_on_main(^{
    NyxWebImageView *view = (__bridge NyxWebImageView *)handle;
    [view showURLString:urlString];
  }, NO);
}

void looi_web_image_view_release(void *handle) {
  if (!handle) {
    return;
  }
  nyx_run_on_main(^{
    NyxWebImageView *view = (__bridge_transfer NyxWebImageView *)handle;
    [view.loadTask cancel];
  }, NO);
}
