#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// AVFoundation answers a wrong setting with an Objective-C exception, which ends a Swift app. This runs
/// `work` and gives the exception back as an error.
FOUNDATION_EXPORT NSError *_Nullable FsCatch(void(NS_NOESCAPE ^ work)(void));

NS_ASSUME_NONNULL_END
