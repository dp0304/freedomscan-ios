#import "FsCatch.h"

NSError *FsCatch(void(NS_NOESCAPE ^ work)(void)) {
  @try {
    work();
    return nil;
  } @catch (NSException *e) {
    return [NSError errorWithDomain:e.name code:0 userInfo:@{NSLocalizedDescriptionKey : e.reason ?: e.name}];
  }
}
