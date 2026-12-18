// 맥 쪽에서 아이폰 듀오 시뮬레이터의 경첩(접힘) 각도를 바꾼다. — 접기 방법 B (방법 A 가 안 될 때)
//
// 쓰는 곳: .github/scripts/duo-shots.sh (GitHub 의 클라우드 맥). 앱에는 들어가지 않는다.
//
//   clang -fobjc-arc -framework Foundation -framework IOKit -o hinge-host hinge-host.m
//   DEVELOPER_DIR=$(xcode-select -p) ./hinge-host <UDID> sweep 0 180 1.2
//   DEVELOPER_DIR=$(xcode-select -p) ./hinge-host <UDID> set 0
//   맨 끝에 --one 을 붙이면 신호를 보내는 쪽 이름(provider)을 하나만 쓴다.
//
// 방법 A(hinge-sim.m)와 같은 이벤트를 보내되, 시뮬레이터 안이 아니라 맥에서 시뮬레이터의 HID 창구
// (com.apple.coredevice.feature.remote.hid.vendordefined)로 보낸다. Xcode 의 기기 창이 쓰는 길과 같다.
// (공개된 설명: github.com/tosbaha/duo-fold-control — 그 도구를 쓰지는 않고 방식만 따랐다)
//
// 애플이 공개한 방법이 아니라서 Xcode 가 바뀌면 안 될 수 있다. 실패하면 까닭을 찍고 0 이 아닌 값으로 끝난다.
// 비공개 함수는 링크하지 않고 실행할 때 찾는다 — 없는 SDK 에서도 빌드는 되게 하려는 것이다.

#import <Foundation/Foundation.h>
#import <IOKit/IOCFSerialize.h>
#import <dlfcn.h>
#import <mach/mach.h>
#import <objc/message.h>
#import <stdio.h>
#import <stdlib.h>
#import <string.h>
#import <unistd.h>
#import <xpc/xpc.h>

#define SERVICE "com.apple.coredevice.feature.remote.hid.vendordefined"

typedef xpc_object_t (*EndpointFn)(mach_port_t);
typedef xpc_connection_t (*ConnectionFn)(xpc_object_t);
typedef void (*EnableFn)(xpc_connection_t);

static BOOL oneProvider = NO;

static BOOL useWholeDegrees = NO;

static void sendHinge(xpc_connection_t connection, double degrees) {
  if (degrees < 0) degrees = 0;
  if (degrees > 180) degrees = 180;
  NSArray *providers = oneProvider
    ? @[@"com.apple.Virtualization.VirtualMachines"]
    : @[@"com.apple.Virtualization.VirtualMachines", @"com.apple.Virtualization"];
  for (NSString *provider in providers) {
    // 각도는 소수(double)로 보낸다. 이진 형식이 소수를 못 받는 판이면 가까운 정수로 다시 만든다.
    NSNumber *whole = [NSNumber numberWithLongLong:(long long)(degrees + 0.5)];
    NSDictionary *dict = @{
      @"provider": provider,
      @"source": @"hinge-slider-control",
      @"type": @"range",
      @"value": useWholeDegrees ? whole : [NSNumber numberWithDouble:degrees],
    };
    CFDataRef data = IOCFSerialize((__bridge CFTypeRef)dict, kIOCFSerializeToBinary);
    if (data == NULL && !useWholeDegrees) {
      useWholeDegrees = YES;
      fprintf(stderr, "소수 각도를 못 보내서 정수로 보냄\n");
      dict = @{
        @"provider": provider,
        @"source": @"hinge-slider-control",
        @"type": @"range",
        @"value": whole,
      };
      data = IOCFSerialize((__bridge CFTypeRef)dict, kIOCFSerializeToBinary);
    }
    if (data == NULL) {
      fprintf(stderr, "사전을 이진 형식으로 못 바꿈\n");
      continue;
    }
    xpc_object_t payload = xpc_dictionary_create(NULL, NULL, 0);
    xpc_dictionary_set_uint64(payload, "usagePage", 0xFF61);
    xpc_dictionary_set_uint64(payload, "usage", 0x5B);
    xpc_dictionary_set_uint64(payload, "version", 0);
    xpc_dictionary_set_data(payload, "data", CFDataGetBytePtr(data), (size_t)CFDataGetLength(data));
    xpc_object_t message = xpc_dictionary_create(NULL, NULL, 0);
    xpc_dictionary_set_string(message, "messageType", "IndigoVendorDefinedEvent");
    xpc_dictionary_set_string(message, "featureIdentifier", SERVICE);
    xpc_dictionary_set_value(message, "payload", payload);
    xpc_connection_send_message(connection, message);
    CFRelease(data);
  }
}

static int usage(void) {
  fprintf(stderr, "쓰는 법: hinge-host <UDID> set <도> | sweep <부터> <까지> <초>  [--one]\n");
  return 2;
}

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    if (argc >= 2 && strcmp(argv[argc - 1], "--one") == 0) {
      oneProvider = YES;
      argc -= 1;
    }
    if (argc < 4) return usage();
    NSString *udid = [NSString stringWithUTF8String:argv[1]];
    NSString *command = [NSString stringWithUTF8String:argv[2]];
    BOOL isSet = [command isEqualToString:@"set"];
    BOOL isSweep = [command isEqualToString:@"sweep"] && argc >= 6;
    if (!isSet && !isSweep) return usage();

    // 1) 시뮬레이터 기기를 찾는다
    if (dlopen("/Library/Developer/PrivateFrameworks/CoreSimulator.framework/CoreSimulator", RTLD_NOW) == NULL) {
      fprintf(stderr, "CoreSimulator 를 열지 못함: %s\n", dlerror());
      return 3;
    }
    Class contextClass = NSClassFromString(@"SimServiceContext");
    if (contextClass == Nil) {
      fprintf(stderr, "SimServiceContext 클래스가 없음\n");
      return 3;
    }
    const char *developerDir = getenv("DEVELOPER_DIR");
    NSString *developer = developerDir != NULL
      ? [NSString stringWithUTF8String:developerDir]
      : @"/Applications/Xcode.app/Contents/Developer";
    NSError *error = nil;
    id context = ((id (*)(id, SEL, id, NSError **))objc_msgSend)(
      contextClass, NSSelectorFromString(@"sharedServiceContextForDeveloperDir:error:"), developer, &error);
    if (context == nil) {
      fprintf(stderr, "시뮬레이터 서비스에 못 붙음: %s\n", error.description.UTF8String);
      return 3;
    }
    id deviceSet = ((id (*)(id, SEL, NSError **))objc_msgSend)(
      context, NSSelectorFromString(@"defaultDeviceSetWithError:"), &error);
    if (deviceSet == nil) {
      fprintf(stderr, "기기 목록을 못 얻음: %s\n", error.description.UTF8String);
      return 3;
    }
    id device = nil;
    for (id candidate in (NSArray *)[deviceSet valueForKey:@"devices"]) {
      NSUUID *uuid = [candidate valueForKey:@"UDID"];
      if (uuid != nil && [[uuid UUIDString] caseInsensitiveCompare:udid] == NSOrderedSame) {
        device = candidate;
        break;
      }
    }
    if (device == nil) {
      fprintf(stderr, "그 UDID 의 기기가 없음: %s\n", udid.UTF8String);
      return 3;
    }
    if ([[device valueForKey:@"state"] unsignedLongLongValue] != 3) {
      fprintf(stderr, "기기가 켜져 있지 않음 (상태 %llu)\n", [[device valueForKey:@"state"] unsignedLongLongValue]);
      return 3;
    }

    // 2) 시뮬레이터의 HID 창구에 붙는다
    mach_port_t port = ((mach_port_t (*)(id, SEL, NSString *, NSError **))objc_msgSend)(
      device, NSSelectorFromString(@"lookup:error:"), @SERVICE, &error);
    if (port == MACH_PORT_NULL) {
      fprintf(stderr, "HID 창구를 못 찾음 (%s): %s\n", SERVICE, error.description.UTF8String);
      return 4;
    }
    EndpointFn makeEndpoint = (EndpointFn)dlsym(RTLD_DEFAULT, "xpc_endpoint_create_mach_port_4sim");
    ConnectionFn makeConnection = (ConnectionFn)dlsym(RTLD_DEFAULT, "xpc_connection_create_from_endpoint");
    EnableFn enableSimToHost = (EnableFn)dlsym(RTLD_DEFAULT, "xpc_connection_enable_sim2host_4sim");
    if (makeEndpoint == NULL || makeConnection == NULL || enableSimToHost == NULL) {
      fprintf(stderr, "연결에 쓸 함수를 못 찾음 (endpoint %d, connection %d, enable %d)\n",
              makeEndpoint != NULL, makeConnection != NULL, enableSimToHost != NULL);
      return 4;
    }
    xpc_object_t endpoint = makeEndpoint(port);
    if (endpoint == nil) {
      fprintf(stderr, "끝점을 못 만듦\n");
      return 4;
    }
    xpc_connection_t connection = makeConnection(endpoint);
    if (connection == nil) {
      fprintf(stderr, "연결을 못 만듦\n");
      return 4;
    }
    enableSimToHost(connection);
    xpc_connection_set_event_handler(connection, ^(xpc_object_t event) {
      if (xpc_get_type(event) == XPC_TYPE_ERROR && event != XPC_ERROR_CONNECTION_INVALID) {
        const char *text = xpc_dictionary_get_string(event, XPC_ERROR_KEY_DESCRIPTION);
        fprintf(stderr, "연결 오류: %s\n", text != NULL ? text : "?");
      }
    });
    xpc_connection_resume(connection);
    // 연결하면 시뮬레이터 쪽에 HID 서비스가 새로 생긴다. 받는 쪽이 그것을 열 틈을 준다.
    usleep(700000);

    // 3) 각도를 보낸다
    if (isSet) {
      sendHinge(connection, atof(argv[3]));
    } else {
      double from = atof(argv[3]);
      double to = atof(argv[4]);
      double seconds = atof(argv[5]);
      int steps = (int)(seconds * 60.0);
      if (steps < 1) steps = 1;
      for (int i = 0; i <= steps; i++) {
        double t = (double)i / (double)steps;
        double eased = t * t * (3.0 - 2.0 * t);
        sendHinge(connection, from + (to - from) * eased);
        usleep(16667);
      }
    }

    // 4) 다 전해질 때까지 기다린다
    xpc_object_t barrier = xpc_dictionary_create(NULL, NULL, 0);
    xpc_dictionary_set_bool(barrier, "isBarrier", true);
    // 답이 안 올 수도 있으니 5초만 기다린다 (답이 없어도 보낸 것은 보낸 것이라 그대로 간다)
    dispatch_semaphore_t answered = dispatch_semaphore_create(0);
    __block BOOL confirmFailed = NO;
    xpc_connection_send_message_with_reply(
      connection, barrier, dispatch_get_global_queue(DISPATCH_QUEUE_PRIORITY_DEFAULT, 0), ^(xpc_object_t reply) {
        if (xpc_get_type(reply) == XPC_TYPE_ERROR) {
          const char *text = xpc_dictionary_get_string(reply, XPC_ERROR_KEY_DESCRIPTION);
          fprintf(stderr, "전달 확인 실패: %s\n", text != NULL ? text : "?");
          confirmFailed = YES;
        }
        dispatch_semaphore_signal(answered);
      });
    BOOL timedOut = dispatch_semaphore_wait(answered, dispatch_time(DISPATCH_TIME_NOW, 5LL * NSEC_PER_SEC)) != 0;
    if (timedOut) fprintf(stderr, "전달 확인이 5초 안에 오지 않음\n");
    // 연결을 끊으면 시뮬레이터 쪽 서비스도 없어지므로, 받는 쪽이 읽을 틈을 주고 끝낸다
    usleep(1200000);
    printf("보냄 (%s%s%s%s)\n", argv[2], oneProvider ? " · 이름 하나" : "", useWholeDegrees ? " · 정수 각도" : "",
           (confirmFailed || timedOut) ? " · 전달 확인 없음" : "");
    return 0;
  }
}
