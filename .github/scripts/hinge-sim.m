// 아이폰 듀오 시뮬레이터 "안에서" 돌며 경첩(접힘) 각도를 바꾼다. — 접기 방법 A
//
// 쓰는 곳: .github/scripts/duo-shots.sh (GitHub 의 클라우드 맥). 앱에는 들어가지 않는다.
//
//   xcrun -sdk iphonesimulator clang -arch arm64 -mios-simulator-version-min=17.0 -fobjc-arc \
//       -framework Foundation -o hinge-sim hinge-sim.m && codesign -f -s - hinge-sim
//   xcrun simctl spawn <UDID> ./hinge-sim sweep 0 180 1.2     ← 1.2초에 걸쳐 펼친다
//   xcrun simctl spawn <UDID> ./hinge-sim set 0               ← 바로 접는다
//   xcrun simctl spawn <UDID> ./hinge-sim orient landscape-left
//   xcrun simctl spawn <UDID> ./hinge-sim angle               ← 지금 각도
//   맨 끝에 --one 을 붙이면 신호를 보내는 쪽 이름(provider)을 하나만 쓴다.
//
// 왜 이렇게 하나: simctl 에는 접기·펼치기 명령이 없다. Xcode 의 기기 창(Device Hub)에 있는 경첩 막대는
// 시뮬레이터에 "제조사 정의 HID 이벤트"(usage page 0xFF61, usage 0x5B)를 보내고, 그 안에 각도가 든 작은
// 사전이 들어 있다. 같은 이벤트를 시뮬레이터 안에서 직접 보낸다.
// (공개된 설명: github.com/artemnovichkov/hinge, github.com/skarol/duoctl — 그 도구를 쓰지는 않고 방식만 따랐다)
//
// 애플이 공개한 방법이 아니라서 Xcode 가 바뀌면 안 될 수 있다. 그래서 실패해도 조용히 끝내지 않고 까닭을 찍는다.
// IOKit 은 링크하지 않고 실행할 때 연다 — 링크가 안 되는 SDK 에서도 빌드는 되게 하려는 것이다.

#import <Foundation/Foundation.h>
#import <dlfcn.h>
#import <mach/mach_time.h>
#import <objc/message.h>
#import <stdio.h>
#import <stdlib.h>
#import <string.h>
#import <unistd.h>

typedef void *(*CreateClientFn)(CFAllocatorRef, int, CFDictionaryRef);
typedef void *(*CreateEventFn)(CFAllocatorRef, uint64_t, uint32_t, uint32_t, uint32_t, const uint8_t *, CFIndex, uint32_t);
typedef void (*DispatchFn)(void *, void *);
typedef CFDataRef (*SerializeFn)(CFTypeRef, CFOptionFlags);

static CreateClientFn createClient = NULL;
static CreateEventFn createEvent = NULL;
static DispatchFn dispatchEvent = NULL;
static SerializeFn serializeObject = NULL;
static BOOL oneProvider = NO;

static void *findSymbol(void *handle, const char *name) {
  void *p = NULL;
  if (handle != NULL) p = dlsym(handle, name);
  if (p == NULL) p = dlsym(RTLD_DEFAULT, name);
  if (p == NULL) fprintf(stderr, "기호를 못 찾음: %s\n", name);
  return p;
}

static BOOL loadIOKit(void) {
  const char *paths[] = {
    "/System/Library/Frameworks/IOKit.framework/IOKit",
    "/System/Library/Frameworks/IOKit.framework/Versions/A/IOKit",
    "/System/Library/PrivateFrameworks/IOKit.framework/IOKit",
  };
  void *handle = NULL;
  for (int i = 0; i < 3 && handle == NULL; i++) {
    handle = dlopen(paths[i], RTLD_NOW);
  }
  if (handle == NULL) fprintf(stderr, "IOKit 을 열지 못함: %s\n", dlerror());
  createClient = (CreateClientFn)findSymbol(handle, "IOHIDEventSystemClientCreateWithType");
  createEvent = (CreateEventFn)findSymbol(handle, "IOHIDEventCreateVendorDefinedEvent");
  dispatchEvent = (DispatchFn)findSymbol(handle, "IOHIDEventSystemClientDispatchEvent");
  serializeObject = (SerializeFn)findSymbol(handle, "IOCFSerialize");
  return createClient != NULL && createEvent != NULL && dispatchEvent != NULL && serializeObject != NULL;
}

// 사전 하나를 이벤트로 보낸다. 0 이면 보냄
static int sendDictionary(void *client, NSDictionary *dict) {
  CFDataRef data = serializeObject((__bridge CFTypeRef)dict, 1 /* 이진 형식 */);
  if (data == NULL) {
    fprintf(stderr, "사전을 이진 형식으로 못 바꿈\n");
    return 1;
  }
  void *event = createEvent(kCFAllocatorDefault, mach_absolute_time(), 0xFF61, 0x5B, 0,
                            CFDataGetBytePtr(data), CFDataGetLength(data), 0);
  if (event == NULL) {
    CFRelease(data);
    fprintf(stderr, "이벤트를 못 만듦\n");
    return 1;
  }
  dispatchEvent(client, event);
  CFRelease((CFTypeRef)event);
  CFRelease(data);
  return 0;
}

// source/type/value 를 보낸다. 보내는 쪽 이름은 CoreSimulator 판마다 달라서 둘 다 보낸다.
static int sendControl(void *client, NSString *source, NSString *type, id value) {
  NSArray *providers = oneProvider
    ? @[@"com.apple.Virtualization.VirtualMachines"]
    : @[@"com.apple.Virtualization.VirtualMachines", @"com.apple.Virtualization"];
  int bad = 0;
  for (NSString *provider in providers) {
    bad |= sendDictionary(client, @{
      @"provider": provider,
      @"source": source,
      @"type": type,
      @"value": value,
    });
  }
  return bad;
}

// 각도는 소수(double)로 보낸다. 이진 형식이 소수를 못 받는 판이면 가까운 정수로 다시 보낸다.
static BOOL useWholeDegrees = NO;

static int sendHinge(void *client, double degrees) {
  if (degrees < 0) degrees = 0;
  if (degrees > 180) degrees = 180;
  NSNumber *whole = [NSNumber numberWithLongLong:(long long)(degrees + 0.5)];
  if (useWholeDegrees) return sendControl(client, @"hinge-slider-control", @"range", whole);
  if (sendControl(client, @"hinge-slider-control", @"range", [NSNumber numberWithDouble:degrees]) == 0) return 0;
  useWholeDegrees = YES;
  fprintf(stderr, "소수 각도를 못 보내서 정수로 보냄\n");
  return sendControl(client, @"hinge-slider-control", @"range", whole);
}

// 지금 각도. 못 읽으면 음수 (-1 클래스 없음, -2 메서드 없음, -3 값 없음, -4 예외)
static double readAngle(double timeout) {
  dlopen("/System/Library/Frameworks/CoreMotion.framework/CoreMotion", RTLD_NOW);
  Class cls = NSClassFromString(@"CMAngleManager");
  if (cls == Nil) return -1;
  id manager = [[cls alloc] init];
  SEL start = NSSelectorFromString(@"startAngleUpdatesToQueue:handler:");
  SEL stop = NSSelectorFromString(@"stopAngleUpdates");
  if (manager == nil || ![manager respondsToSelector:start]) return -2;
  __block int got = 0;
  __block id lastSample = nil;
  void (^handler)(id, NSError *) = ^(id data, NSError *error) {
    got += 1;
    if (data != nil) lastSample = data;
  };
  ((void (*)(id, SEL, id, id))objc_msgSend)(manager, start, [NSOperationQueue mainQueue], handler);
  NSDate *until = [NSDate dateWithTimeIntervalSinceNow:timeout];
  while (got == 0 && [until timeIntervalSinceNow] > 0) {
    [[NSRunLoop currentRunLoop] runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
    usleep(10000);
  }
  // 값이 있는 곳이 iOS 판마다 다를 수 있어 차례로 찾는다: 관리자의 mechanicalAngleDegrees · angleDegrees, 받은 표본의 것
  double value = -3;
  NSArray *sources = lastSample != nil ? @[manager, lastSample] : @[manager];
  for (id source in sources) {
    for (NSString *key in @[@"mechanicalAngleDegrees", @"angleDegrees"]) {
      if (value >= 0) break;
      @try {
        id number = [source valueForKey:key];
        if ([number respondsToSelector:@selector(doubleValue)]) value = [number doubleValue];
      } @catch (NSException *exception) {
        if (value == -3) value = -4;
      }
    }
  }
  if ([manager respondsToSelector:stop]) ((void (*)(id, SEL))objc_msgSend)(manager, stop);
  return value;
}

static int usage(void) {
  fprintf(stderr, "쓰는 법: hinge-sim set <도> | sweep <부터> <까지> <초> | orient <방향> | angle  [--one]\n");
  return 2;
}

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    if (argc >= 2 && strcmp(argv[argc - 1], "--one") == 0) {
      oneProvider = YES;
      argc -= 1;
    }
    if (argc < 2) return usage();
    NSString *command = [NSString stringWithUTF8String:argv[1]];

    if ([command isEqualToString:@"angle"]) {
      printf("각도 %.1f\n", readAngle(2.0));
      return 0;
    }

    if (!loadIOKit()) return 3;
    void *client = createClient(kCFAllocatorDefault, 4 /* 단순 클라이언트 */, NULL);
    if (client == NULL) {
      fprintf(stderr, "HID 클라이언트를 못 만듦\n");
      return 4;
    }

    int bad = 0;
    if ([command isEqualToString:@"set"] && argc >= 3) {
      bad = sendHinge(client, atof(argv[2]));
    } else if ([command isEqualToString:@"sweep"] && argc >= 5) {
      double from = atof(argv[2]);
      double to = atof(argv[3]);
      double seconds = atof(argv[4]);
      int steps = (int)(seconds * 60.0);
      if (steps < 1) steps = 1;
      // 중간에 하나가 안 나가도 끝까지 간다 — 마지막 각도가 중요하다
      for (int i = 0; i <= steps; i++) {
        double t = (double)i / (double)steps;
        double eased = t * t * (3.0 - 2.0 * t);
        bad = sendHinge(client, from + (to - from) * eased);
        usleep(16667);
      }
    } else if ([command isEqualToString:@"orient"] && argc >= 3) {
      // portrait · pud(거꾸로) · landscape-left · landscape-right · faceup · facedown
      bad = sendControl(client, @"orientation-picker-control", @"enum", [NSString stringWithUTF8String:argv[2]]);
    } else {
      return usage();
    }

    // 보낸 이벤트가 전해질 틈을 준다
    usleep(200000);
    if (bad != 0) return 5;
    printf("보냄 (%s%s%s)\n", argv[1], oneProvider ? " · 이름 하나" : "", useWholeDegrees ? " · 정수 각도" : "");
    return 0;
  }
}
