#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <CoreImage/CoreImage.h>
#include <signal.h>
#import "Tracking.h"
#import "Bridge.h"

@interface Studio : NSObject<NSApplicationDelegate,WKScriptMessageHandler,WKNavigationDelegate> {
    Output output;
    Input midiInput;
    OscQueryServer oscQueryServer;
    NSUInteger generation;
    NSUInteger oscInGeneration;
    NSUInteger midiInGeneration;
    dispatch_source_t udp;
    dispatch_source_t oscUdp;
}
@property(strong) NSWindow *window;
@property(strong) WKWebView *web;
@property(strong) Tracker *capture;
@property(strong) CIContext *previewContext;
@property(strong) NSURL *lastExport;
@property(assign) BOOL fallbackMode;
@end
@implementation Studio
- (void)applicationDidFinishLaunching:(NSNotification *)info {
    NSString *title = @"Motion Sequence 2.0";

    auto menu = [NSMenu new];
    auto item = [NSMenuItem new];
    [menu addItem:item];
    item.submenu = [NSMenu new];
    [item.submenu addItemWithTitle:[@"結束 " stringByAppendingString:title] action:@selector(terminate:) keyEquivalent:@"q"];
    auto edit = [NSMenuItem new];
    edit.title = @"編輯";
    [menu addItem:edit];
    edit.submenu = [NSMenu new];
    for (NSString *op in @[@"undo",@"cut",@"copy",@"paste",@"selectAll"]) {
        [edit.submenu addItemWithTitle:op action:NSSelectorFromString([op stringByAppendingString:@":"])
         keyEquivalent:@{@"undo":@"z",@"cut":@"x",@"copy":@"c",@"paste":@"v",@"selectAll":@"a"}[op]];
    }
    NSApp.mainMenu = menu;

    auto config = [WKWebViewConfiguration new];
    [config.userContentController addScriptMessageHandler:self name:@"motion"];
    self.web = [[WKWebView alloc] initWithFrame:NSMakeRect(0,0,1220,825) configuration:config];
    self.web.navigationDelegate = self;
    self.window = [[NSWindow alloc] initWithContentRect:self.web.frame styleMask:NSWindowStyleMaskTitled|
        NSWindowStyleMaskClosable|NSWindowStyleMaskMiniaturizable|NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    self.window.contentView = self.web;
    self.window.title = title;
    self.window.minSize = NSMakeSize(850,610);
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];

    NSURL *res = NSBundle.mainBundle.resourceURL;
    NSURL *webDir = [res URLByAppendingPathComponent:@"web"];
    NSURL *indexUrl = [webDir URLByAppendingPathComponent:@"index.html"];
    if ([NSFileManager.defaultManager fileExistsAtPath:indexUrl.path]) {
        self.fallbackMode = NO;
        [self.web loadFileURL:indexUrl allowingReadAccessToURL:res];
    } else {
        self.fallbackMode = YES;
        NSLog(@"Motion Sequence 2.0 notice: web/index.html not found in bundle Resources (%@).", indexUrl.path);
        NSString *html = @"<!doctype html><html lang='en'><meta charset='utf-8'>"
            "<body style='font-family:-apple-system,sans-serif;background:#151820;color:#ece7de;padding:48px;line-height:1.7'>"
            "<h1 style='font-weight:500;letter-spacing:.04em'>Motion Sequence 2.0</h1>"
            "<p>Missing <code>web/index.html</code> bundle resources. Rebuild with <code>python3 -B build.py</code>.</p>"
            "</body></html>";
        [self.web loadHTMLString:html baseURL:nil];
    }
    [NSApp activateIgnoringOtherApps:YES];
}
- (void)webView:(WKWebView*)view didFinishNavigation:(WKNavigation*)navigation {
    if ([NSProcessInfo.processInfo.arguments containsObject:@"--udp"]) [self deliver:@{@"listen":@YES}];
}
- (void)webView:(WKWebView*)view decidePolicyForNavigationAction:(WKNavigationAction*)action
 decisionHandler:(void (^)(WKNavigationActionPolicy))decision {
    NSURL *url = action.request.URL;
    BOOL allow = (url.isFileURL && [url.lastPathComponent isEqual:@"index.html"]) ||
                 (self.fallbackMode && [url.absoluteString isEqual:@"about:blank"]);
    decision(allow ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)deliver:(NSDictionary *)data {
    if (!self.web) return;
    [self.web callAsyncJavaScript:@"if(window.receive)window.receive(data)" arguments:@{@"data":data}
        inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}
- (void)stopStreamInput {
    ++generation;
    [self.capture stop];
    self.capture = nil;
    if (udp) { dispatch_source_cancel(udp); udp = nil; }
}
- (void)stopOscIn {
    ++oscInGeneration;
    if (oscUdp) { dispatch_source_cancel(oscUdp); oscUdp = nil; }
}
- (void)stopMidiIn {
    ++midiInGeneration;
    midiInput.stop();
}
- (void)stopInput {
    [self stopStreamInput];
    [self stopOscIn];
    [self stopMidiIn];
    oscQueryServer.stop();
    output.releaseNotes();
}
- (void)setPreviewID:(NSNumber *)token {
    Tracker *tracker = self.capture;
    if (!tracker || !token.unsignedIntegerValue) { tracker.preview = nil; return; }
    if (!self.previewContext) self.previewContext = [CIContext contextWithOptions:nil];
    CIContext *context = self.previewContext;
    __weak Tracker *source = tracker;
    __weak Studio *weakSelf = self;
    // A slow or hidden web view may drop previews, never queue up capture buffers.
    dispatch_semaphore_t ready = dispatch_semaphore_create(1);
    dispatch_queue_t queue = dispatch_queue_create("motion.preview", DISPATCH_QUEUE_SERIAL);
    tracker.preview = ^(CVPixelBufferRef buffer, NSDictionary *frame) {
        if (dispatch_semaphore_wait(ready, DISPATCH_TIME_NOW)) return;
        CVPixelBufferRetain(buffer);
        dispatch_async(queue, ^{@autoreleasepool {
            CIImage *image = [CIImage imageWithCVPixelBuffer:buffer];
            CVPixelBufferRelease(buffer);
            double scale = std::min(1., 960. / std::max(image.extent.size.width, image.extent.size.height));
            image = [image imageByApplyingTransform:CGAffineTransformMakeScale(scale, scale)];
            CGColorSpaceRef rgb = CGColorSpaceCreateDeviceRGB();
            NSData *jpeg = [context JPEGRepresentationOfImage:image colorSpace:rgb options:@{}];
            CGColorSpaceRelease(rgb);
            NSString *encoded = [jpeg base64EncodedStringWithOptions:0];
            dispatch_async(dispatch_get_main_queue(), ^{
                Studio *owner = weakSelf;
                if (!encoded || !owner.capture || owner.capture != source) { dispatch_semaphore_signal(ready); return; }
                [owner.web callAsyncJavaScript:@"return presentCamera(jpeg,token,sample)"
                    arguments:@{@"jpeg":encoded,@"token":token,@"sample":frame} inFrame:nil inContentWorld:WKContentWorld.pageWorld
                    completionHandler:^(id result, NSError *error) { dispatch_semaphore_signal(ready); }];
            });
        }});
    };
}
- (void)listen {
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    auto a = localPort(19198);
    if (fd < 0 || bind(fd, (sockaddr *)&a, sizeof(a)) || fcntl(fd, F_SETFL, O_NONBLOCK) < 0) {
        if (fd >= 0) close(fd);
        [self deliver:@{@"error":@"無法在 127.0.0.1 開啟 UDP 19198"}];
        return;
    }
    udp = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, fd, 0, dispatch_get_main_queue());
    NSUInteger epoch = generation;
    __weak Studio *weakSelf = self;
    dispatch_source_set_event_handler(udp, ^{
        Studio *owner = weakSelf;
        if (!owner || epoch != owner->generation) return;
        char b[32769];
        for (int count = 0; count < 64; ++count) {
            ssize_t n = recv(fd, b, sizeof(b), 0);
            if (n <= 0 || n >= ssize_t(sizeof(b))) break;
            if (b[0] == '/' || b[0] == '#') {
                NSArray<NSDictionary *> *msgs = oscDecodePacket(reinterpret_cast<const uint8_t *>(b), size_t(n), motionNowMs());
                if (msgs) {
                    for (NSDictionary *msg in msgs) [owner deliver:@{@"oscIn":msg}];
                }
                continue;
            }
            id frame = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:b length:n] options:0 error:nil];
            if ([frame isKindOfClass:NSDictionary.class]) [owner deliver:@{@"frame":frame}];
        }
    });
    dispatch_source_set_cancel_handler(udp, ^{ close(fd); });
    dispatch_resume(udp);
}
- (void)listenOsc:(int)port {
    [self stopOscIn];
    if (port < 1 || port > 65535) {
        [self deliver:@{@"oscInConnected":@NO,@"error":@"OSC 接收埠號無效"}];
        return;
    }
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    auto a = localPort(port);
    if (fd < 0 || bind(fd, (sockaddr *)&a, sizeof(a)) || fcntl(fd, F_SETFL, O_NONBLOCK) < 0) {
        if (fd >= 0) close(fd);
        [self deliver:@{@"oscInConnected":@NO,@"error":[NSString stringWithFormat:@"無法在 127.0.0.1 開啟 OSC UDP %d", port]}];
        return;
    }
    oscUdp = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, fd, 0, dispatch_get_main_queue());
    NSUInteger epoch = oscInGeneration;
    __weak Studio *weakSelf = self;
    dispatch_source_set_event_handler(oscUdp, ^{
        Studio *owner = weakSelf;
        if (!owner || epoch != owner->oscInGeneration) return;
        char b[32769];
        for (int count = 0; count < 64; ++count) {
            ssize_t n = recv(fd, b, sizeof(b), 0);
            if (n <= 0 || n >= ssize_t(sizeof(b))) break;
            NSArray<NSDictionary *> *msgs = oscDecodePacket(reinterpret_cast<const uint8_t *>(b), size_t(n), motionNowMs());
            if (!msgs) continue;
            for (NSDictionary *msg in msgs) {
                [owner deliver:@{@"oscIn":msg}];
            }
        }
    });
    dispatch_source_set_cancel_handler(oscUdp, ^{ close(fd); });
    dispatch_resume(oscUdp);
    [self deliver:@{@"oscInConnected":@YES,@"port":@(port)}];
}
- (void)userContentController:(WKUserContentController*)controller didReceiveScriptMessage:(WKScriptMessage*)msg {
    if (!msg.frameInfo.isMainFrame || ![msg.body isKindOfClass:NSDictionary.class]) return;
    NSDictionary *m = msg.body;
    NSString *op = m[@"op"];
    if ([op isEqual:@"input"]) {
        NSString *mode = m[@"mode"];
        if ([mode isEqual:@"off"]) {
            [self stopInput];
            [self deliver:@{@"midiInConnected":@NO,@"oscInConnected":@NO}];
            return;
        }
        [self stopStreamInput];
        if ([mode isEqual:@"udp"]) { [self listen]; return; }
        if (![@[@"hands",@"face",@"body",@"all"] containsObject:mode]) return;
        NSUInteger epoch = generation;
        self.capture = [Tracker new];
        self.capture.mode = mode;
        __weak Studio *weakSelf = self;
        self.capture.send = ^(NSDictionary *f) {
            dispatch_async(dispatch_get_main_queue(), ^{
                Studio *owner = weakSelf;
                if (owner && epoch == owner->generation) {
                    [owner deliver:f[@"error"] ? @{@"error":f[@"error"],@"cameraError":@YES} : @{@"frame":f}];
                }
            });
        };
        [self setPreviewID:m[@"preview"]];
        [self.capture start];
    } else if ([op isEqual:@"stop"]) {
        [self stopInput];
        [self deliver:@{@"midiInConnected":@NO,@"oscInConnected":@NO}];
    } else if ([op isEqual:@"preview"]) {
        [self setPreviewID:m[@"id"]];
    } else if ([op isEqual:@"midiOn"]) {
        [self deliver:@{@"connected":@(output.start())}];
    } else if ([op isEqual:@"midi"]) {
        if (!output.midi(m[@"data"])) [self deliver:@{@"connected":@NO}];
    } else if ([op isEqual:@"midi2On"]) {
        [self deliver:@{@"midi2Connected":@(output.startMidi2())}];
    } else if ([op isEqual:@"midi2"]) {
        if (!output.midi2(m[@"data"])) [self deliver:@{@"midi2Connected":@NO}];
    } else if ([op isEqual:@"oscQuery"]) {
        NSNumber *en = [m[@"enabled"] isKindOfClass:NSNumber.class] ? m[@"enabled"] : nil;
        if (en && !en.boolValue) {
            oscQueryServer.stop();
            [self deliver:@{@"oscQueryConnected":@NO}];
            return;
        }
        int port = [m[@"port"] isKindOfClass:NSNumber.class] ? [m[@"port"] intValue] : 19200;
        if (m[@"tree"] || m[@"hostInfo"]) {
            oscQueryServer.update(m[@"tree"], m[@"hostInfo"]);
        }
        bool ok = oscQueryServer.start(port);
        [self deliver:@{@"oscQueryConnected":@(ok),@"port":@(oscQueryServer.actualPort())}];
    } else if ([op isEqual:@"oscQueryTree"]) {
        oscQueryServer.update(m[@"tree"], m[@"hostInfo"]);
    } else if ([op isEqual:@"midiInOn"]) {
        NSNumber *en = [m[@"enabled"] isKindOfClass:NSNumber.class] ? m[@"enabled"] :
                       ([m[@"on"] isKindOfClass:NSNumber.class] ? m[@"on"] : nil);
        if (en && !en.boolValue) {
            [self stopMidiIn];
            [self deliver:@{@"midiInConnected":@NO}];
            return;
        }
        [self stopMidiIn];
        NSUInteger epoch = midiInGeneration;
        __weak Studio *weakSelf = self;
        bool ok = midiInput.start(^(NSDictionary *midiMsg) {
            dispatch_async(dispatch_get_main_queue(), ^{
                Studio *owner = weakSelf;
                if (owner && epoch == owner->midiInGeneration) {
                    [owner deliver:@{@"midiIn":midiMsg}];
                }
            });
        }, output.endpoint(), true, output.endpoint2());
        [self deliver:@{@"midiInConnected":@(ok),@"sources":@(midiInput.sourceCount())}];
    } else if ([op isEqual:@"midiInOff"]) {
        [self stopMidiIn];
        [self deliver:@{@"midiInConnected":@NO}];
    } else if ([op isEqual:@"oscIn"]) {
        NSNumber *en = [m[@"enabled"] isKindOfClass:NSNumber.class] ? m[@"enabled"] :
                       ([m[@"on"] isKindOfClass:NSNumber.class] ? m[@"on"] : nil);
        BOOL off = (en && !en.boolValue) || [m[@"mode"] isEqual:@"off"];
        if (off) {
            [self stopOscIn];
            [self deliver:@{@"oscInConnected":@NO}];
            return;
        }
        int port = [m[@"port"] isKindOfClass:NSNumber.class] ? [m[@"port"] intValue] : 19197;
        [self listenOsc:port];
    } else if ([op isEqual:@"osc"]) {
        NSString *path = [m[@"path"] isKindOfClass:NSString.class] ? m[@"path"] : m[@"address"];
        int port = [m[@"port"] isKindOfClass:NSNumber.class] ? [m[@"port"] intValue] : 19199;
        if (m[@"args"] != nil) {
            osc(output.fd, path, m[@"args"], port);
        } else if (m[@"data"] != nil) {
            if ([m[@"data"] isKindOfClass:NSArray.class]) {
                NSArray *floats = oscFloatValues(m[@"data"]);
                if (floats) osc(output.fd, path, floats, port);
            }
        } else {
            osc(output.fd, path, @[], port);
        }
    } else if ([op isEqual:@"reveal"]) {
        if (self.lastExport) [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[self.lastExport]];
    } else if ([op isEqual:@"import"]) {
        NSOpenPanel *panel = [NSOpenPanel openPanel];
        panel.allowsMultipleSelection = NO;
        panel.canChooseDirectories = NO;
        panel.allowedFileTypes = @[@"json"];
        panel.prompt = @"預覽設定";
        [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse answer) {
            if (answer != NSModalResponseOK) return;
            NSNumber *size = nil;
            if (![panel.URL getResourceValue:&size forKey:NSURLFileSizeKey error:nil] || size.unsignedLongLongValue > 1048576) {
                [self deliver:@{@"fileError":@"請選擇可讀取且小於 1 MB 的配方。"}];
                return;
            }
            NSString *text = [NSString stringWithContentsOfURL:panel.URL encoding:NSUTF8StringEncoding error:nil];
            if (!text) { [self deliver:@{@"fileError":@"無法讀取 UTF-8 JSON 檔。"}]; return; }
            [self deliver:@{@"imported":text,@"filename":panel.URL.lastPathComponent}];
        }];
    } else if ([op isEqual:@"save"] && [m[@"json"] isKindOfClass:NSString.class]) {
        NSSavePanel *panel = [NSSavePanel savePanel];
        panel.allowedFileTypes = @[@"json"];
        panel.nameFieldStringValue = [m[@"filename"] isKindOfClass:NSString.class] ? [m[@"filename"] lastPathComponent] : @"Motion.json";
        [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse answer) {
            if (answer != NSModalResponseOK) return;
            NSError *error = nil;
            if (![m[@"json"] writeToURL:panel.URL atomically:YES encoding:NSUTF8StringEncoding error:&error]) {
                [self deliver:@{@"fileError":error.localizedDescription}];
            } else {
                self.lastExport = panel.URL;
                [self deliver:@{@"exported":panel.URL.path}];
            }
        }];
    }
}
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication*)sender { return YES; }
- (void)applicationWillTerminate:(NSNotification*)n { [self stopInput]; }
@end
int main() {
    signal(SIGPIPE, SIG_IGN);
    @autoreleasepool {
        NSApplication *app = NSApplication.sharedApplication;
        Studio *s = [Studio new];
        app.delegate = s;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        [app run];
    }
}
