// 17회차 시험용 (CI 전용). plugins/withHorizontalBars.js 가 만든 LKHorizontalBars.m 을 이 파일로 바꿔서 빌드한다.
// 스토어에 올리는 앱에는 들어가지 않는다.
//
// 앱을 켤 때 붙이는 말로 켜고 끈다:
//   -lkBars vertical   세로 막대를 끄지 않는다 (견줄 때)
//   -lkCompact 1       탭바 틀(UITabBarController)에 "좁은 폭"이라고 알린다 — 넓은 화면에서도 탭바가 아래에 놓이는지 본다
//
// 알아낸 것은 NSUserDefaults 에 적는다 (촬영용 길잡이가 읽어 기록에 남긴다):
//   lkBarInstalled  답을 바꿔 둔 클래스 수 (-1 = 옛 SDK 로 빌드돼 아무것도 못 함)
//   lkBarAsked      iOS 가 그 답을 물어본 횟수
//   lkCompactSet    "좁은 폭"을 알린 횟수
#import <UIKit/UIKit.h>
#import <objc/runtime.h>

static NSInteger lkAsked = 0;
static NSInteger lkCompactSet = 0;
static void (*lkOrigViewDidLoad)(id, SEL) = NULL;

static void lkNote(NSString *key, NSInteger value) {
  [[NSUserDefaults standardUserDefaults] setInteger:value forKey:key];
}

static void lkViewDidLoad(UIViewController *controller, SEL selector) {
  if (lkOrigViewDidLoad != NULL) {
    lkOrigViewDidLoad(controller, selector);
  }
  if ([controller isKindOfClass:[UITabBarController class]]) {
    if (@available(iOS 17.0, *)) {
      if (UIDevice.currentDevice.userInterfaceIdiom == UIUserInterfaceIdiomPhone) {
        controller.traitOverrides.horizontalSizeClass = UIUserInterfaceSizeClassCompact;
        lkCompactSet += 1;
        lkNote(@"lkCompactSet", lkCompactSet);
      }
    }
  }
}

@interface LKHorizontalBars : NSObject
@end

@implementation LKHorizontalBars

+ (void)load {
  NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
  NSInteger installed = 0;
  lkNote(@"lkBarAsked", 0);
  lkNote(@"lkCompactSet", 0);
#if defined(__IPHONE_27_1)
  if (@available(iOS 27.1, *)) {
    if (![[defaults stringForKey:@"lkBars"] isEqualToString:@"vertical"]) {
      SEL sel = @selector(preferredVerticalBarBehavior);
      NSArray<Class> *classes = @[ [UIViewController class], [UINavigationController class], [UITabBarController class] ];
      for (Class cls in classes) {
        Method method = class_getInstanceMethod(cls, sel);
        if (method == NULL) {
          continue;
        }
        IMP imp = imp_implementationWithBlock(^UIVerticalBarBehavior(__unused id asked) {
          lkAsked += 1;
          if (lkAsked <= 3 || lkAsked % 20 == 0) {
            lkNote(@"lkBarAsked", lkAsked);
          }
          return UIVerticalBarBehaviorDisabled;
        });
        class_replaceMethod(cls, sel, imp, method_getTypeEncoding(method));
        installed += 1;
      }
    }
  }
#else
  installed = -1;
#endif
  lkNote(@"lkBarInstalled", installed);

  if ([defaults boolForKey:@"lkCompact"]) {
    Method method = class_getInstanceMethod([UITabBarController class], @selector(viewDidLoad));
    if (method != NULL) {
      lkOrigViewDidLoad = (void (*)(id, SEL))method_getImplementation(method);
      method_setImplementation(method, (IMP)lkViewDidLoad);
    }
  }
}

@end
