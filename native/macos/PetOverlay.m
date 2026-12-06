#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

static void petLog(NSString *text) {
    fprintf(stderr, "[agent-pulse-pet] %s\n", text.UTF8String);
    fflush(stderr);
}

static NSArray *anyRows(id value) {
    if ([value isKindOfClass:[NSArray class]]) return value;
    return @[];
}

@interface PetPanel : NSPanel
@end

@implementation PetPanel
- (BOOL)canBecomeKeyWindow { return YES; }
- (BOOL)canBecomeMainWindow { return NO; }
@end

@interface PetApp : NSObject <NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate>
@property (strong) NSPanel *panel;
@property (strong) WKWebView *web;
@property (strong) NSMutableArray<NSValue *> *hitRects;
@property (assign) BOOL capture;
@property (copy) NSString *loadedURL;
@property (strong) NSURL *directory;
@property (assign) NSRect desktopFrame;
@property (strong) NSDate *started;
@property (assign) NSInteger ticks;
@property (assign) NSInteger revealToken;
@property (strong) NSTimer *timer;
@end

@implementation PetApp

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    self.hitRects = [NSMutableArray array];
    self.started = [NSDate date];
    self.loadedURL = @"";
    NSString *pid = [NSString stringWithFormat:@"%d", getpid()];
    NSURL *pidURL = [self.directory URLByAppendingPathComponent:@"helper.pid"];
    [pid writeToURL:pidURL atomically:YES encoding:NSUTF8StringEncoding error:nil];
    [self rebuild];
    self.timer = [NSTimer scheduledTimerWithTimeInterval:1.0 / 30.0 target:self selector:@selector(tick) userInfo:nil repeats:YES];
    [NSEvent addGlobalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown | NSEventMaskRightMouseDown handler:^(NSEvent *event) {
        if (!self.capture || !self.panel || !self.web) return;
        if (NSPointInRect([NSEvent mouseLocation], self.panel.frame)) return;
        [self.web evaluateJavaScript:@"window.petOutside&&window.petOutside()" completionHandler:nil];
    }];
}

- (void)tick {
    [self trackMouse:[NSEvent mouseLocation]];
    self.ticks += 1;
    if (self.ticks % 30 == 0) {
        [self checkHeartbeat];
        [self rebuild];
    }
}

- (void)checkHeartbeat {
    NSURL *folder = [self.directory URLByAppendingPathComponent:@"heartbeats" isDirectory:YES];
    NSArray<NSURL *> *files = [[NSFileManager defaultManager] contentsOfDirectoryAtURL:folder includingPropertiesForKeys:nil options:0 error:nil];
    NSTimeInterval newest = 0;
    for (NSURL *file in files) {
        NSString *text = [NSString stringWithContentsOfURL:file encoding:NSUTF8StringEncoding error:nil];
        NSTimeInterval value = text.doubleValue;
        if (value > newest) newest = value;
    }
    NSTimeInterval beat = newest > 0 ? newest : self.started.timeIntervalSince1970 * 1000.0;
    NSTimeInterval now = [NSDate date].timeIntervalSince1970 * 1000.0;
    if (now - beat > 12000) {
        petLog(@"heartbeat lost");
        [NSApp terminate:nil];
    }
}

- (void)rebuild {
    NSArray<NSScreen *> *screens = [NSScreen screens];
    if (screens.count == 0) return;
    CGFloat minX = CGFLOAT_MAX, minY = CGFLOAT_MAX, maxX = -CGFLOAT_MAX, maxY = -CGFLOAT_MAX;
    for (NSScreen *screen in screens) {
        NSRect frame = screen.frame;
        minX = MIN(minX, NSMinX(frame));
        minY = MIN(minY, NSMinY(frame));
        maxX = MAX(maxX, NSMaxX(frame));
        maxY = MAX(maxY, NSMaxY(frame));
    }
    NSRect frame = NSMakeRect(minX, minY, maxX - minX, maxY - minY);
    BOOL topologyChanged = !NSEqualRects(self.desktopFrame, frame);
    self.desktopFrame = frame;
    if (!self.panel) {
        [self makePanel:[self defaultFrameOn:screens[0]]];
    }
    if (topologyChanged) self.loadedURL = @"";
    NSURL *base = [self readBaseURL];
    if (!base) return;
    NSURLComponents *parts = [NSURLComponents componentsWithURL:base resolvingAgainstBaseURL:NO];
    NSMutableArray<NSURLQueryItem *> *items = [NSMutableArray array];
    for (NSURLQueryItem *item in parts.queryItems) {
        if ([@[@"px", @"py", @"pw", @"ph", @"screens"] containsObject:item.name]) continue;
        [items addObject:item];
    }
    NSRect primary = [self cssBoxFor:screens[0] window:frame];
    [items addObject:[NSURLQueryItem queryItemWithName:@"px" value:[NSString stringWithFormat:@"%d", (int)primary.origin.x]]];
    [items addObject:[NSURLQueryItem queryItemWithName:@"py" value:[NSString stringWithFormat:@"%d", (int)primary.origin.y]]];
    [items addObject:[NSURLQueryItem queryItemWithName:@"pw" value:[NSString stringWithFormat:@"%d", (int)primary.size.width]]];
    [items addObject:[NSURLQueryItem queryItemWithName:@"ph" value:[NSString stringWithFormat:@"%d", (int)primary.size.height]]];
    NSMutableArray<NSString *> *encoded = [NSMutableArray array];
    for (NSScreen *screen in screens) {
        NSRect box = [self cssBoxFor:screen window:frame];
        [encoded addObject:[NSString stringWithFormat:@"%d,%d,%d,%d", (int)box.origin.x, (int)box.origin.y, (int)box.size.width, (int)box.size.height]];
    }
    [items addObject:[NSURLQueryItem queryItemWithName:@"screens" value:[encoded componentsJoinedByString:@";"]]];
    parts.queryItems = items;
    if (parts.URL) [self loadURL:parts.URL];
}

- (NSRect)cssBoxFor:(NSScreen *)screen window:(NSRect)window {
    NSRect frame = screen.frame;
    return NSMakeRect(NSMinX(frame) - NSMinX(window), NSMaxY(window) - NSMaxY(frame), frame.size.width, frame.size.height);
}

- (NSURL *)readBaseURL {
    NSURL *file = [self.directory URLByAppendingPathComponent:@"pet.json"];
    NSData *data = [NSData dataWithContentsOfURL:file];
    if (!data) return nil;
    id json = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![json isKindOfClass:[NSDictionary class]]) return nil;
    NSString *text = json[@"url"];
    if (![text isKindOfClass:[NSString class]] || ![text hasPrefix:@"http://127.0.0.1:"]) return nil;
    return [NSURL URLWithString:text];
}

- (void)makePanel:(NSRect)frame {
    self.panel = [[PetPanel alloc] initWithContentRect:frame
                                             styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                                               backing:NSBackingStoreBuffered
                                                 defer:NO];
    self.panel.opaque = NO;
    self.panel.backgroundColor = NSColor.clearColor;
    self.panel.hasShadow = NO;
    self.panel.level = NSStatusWindowLevel;
    self.panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces
        | NSWindowCollectionBehaviorFullScreenAuxiliary
        | NSWindowCollectionBehaviorStationary
        | NSWindowCollectionBehaviorIgnoresCycle
        | NSWindowCollectionBehaviorTransient;
    self.panel.ignoresMouseEvents = YES;
    self.panel.hidesOnDeactivate = NO;
    self.panel.movable = NO;

    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    [config.userContentController addScriptMessageHandler:self name:@"pet"];
    self.web = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, frame.size.width, frame.size.height) configuration:config];
    [self.web setValue:@NO forKey:@"drawsBackground"];
    self.web.allowsMagnification = NO;
    self.web.navigationDelegate = self;
    self.panel.contentView = self.web;
    [self.panel orderFrontRegardless];
}

- (void)loadURL:(NSURL *)url {
    if ([url.absoluteString isEqualToString:self.loadedURL]) return;
    self.loadedURL = url.absoluteString;
    [self.web loadRequest:[NSURLRequest requestWithURL:url]];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    petLog(@"loaded");
}

- (void)webView:(WKWebView *)webView didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    petLog(error.localizedDescription);
    self.loadedURL = @"";
}

- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    petLog(error.localizedDescription);
    self.loadedURL = @"";
}

- (NSRect)defaultFrameOn:(NSScreen *)screen {
    NSRect visible = screen.visibleFrame;
    return NSMakeRect(NSMaxX(visible) - 168, NSMinY(visible) + 96, 140, 170);
}

- (void)applyCssFrameX:(double)x y:(double)y w:(double)w h:(double)h {
    if (w < 8 || h < 8 || w > 20000 || h > 20000) return;
    if (NSIsEmptyRect(self.desktopFrame)) return;
    NSRect next = NSMakeRect(NSMinX(self.desktopFrame) + x,
                              NSMaxY(self.desktopFrame) - y - h,
                              w,
                              h);
    if (!self.panel) {
        [self makePanel:next];
        return;
    }
    if (fabs(NSMinX(self.panel.frame) - NSMinX(next)) < 0.5
        && fabs(NSMinY(self.panel.frame) - NSMinY(next)) < 0.5
        && fabs(NSWidth(self.panel.frame) - w) < 0.5
        && fabs(NSHeight(self.panel.frame) - h) < 0.5) {
        return;
    }
    NSRect previous = self.panel.frame;
    BOOL jump = fabs(NSWidth(next) - NSWidth(previous)) > 240
        || fabs(NSHeight(next) - NSHeight(previous)) > 240
        || fabs(NSMinX(next) - NSMinX(previous)) > 180
        || fabs(NSMinY(next) - NSMinY(previous)) > 180;
    if (jump) self.web.alphaValue = 0;
    [self.panel setFrame:next display:YES animate:NO];
    self.web.frame = NSMakeRect(0, 0, w, h);
    if (!jump) return;
    NSInteger token = ++self.revealToken;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.05 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        if (token != self.revealToken) return;
        self.web.alphaValue = 1;
    });
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (![message.body isKindOfClass:[NSDictionary class]]) return;
    NSDictionary *body = message.body;
    if ([body[@"type"] isEqualToString:@"frame"]) {
        [self applyCssFrameX:[body[@"x"] doubleValue]
                           y:[body[@"y"] doubleValue]
                           w:[body[@"w"] doubleValue]
                           h:[body[@"h"] doubleValue]];
        return;
    }
    if (![body[@"type"] isEqualToString:@"hit"]) return;
    self.capture = [body[@"capture"] boolValue];
    [self.hitRects removeAllObjects];
    for (id row in anyRows(body[@"rects"])) {
        NSArray *values = anyRows(row);
        if (values.count != 4) continue;
        NSRect rect = NSMakeRect([values[0] doubleValue], [values[1] doubleValue], [values[2] doubleValue], [values[3] doubleValue]);
        [self.hitRects addObject:[NSValue valueWithRect:rect]];
    }
    if (self.capture) [self.panel makeKeyWindow];
}

- (void)trackMouse:(NSPoint)mouse {
    if (!self.panel) return;
    NSRect frame = self.panel.frame;
    NSPoint local = NSMakePoint(mouse.x - NSMinX(frame), NSMaxY(frame) - mouse.y);
    BOOL inside = NO;
    for (NSValue *value in self.hitRects) {
        NSRect rect = NSInsetRect(value.rectValue, -2, -2);
        if (NSPointInRect(local, rect)) {
            inside = YES;
            break;
        }
    }
    BOOL interactive = self.capture || inside;
    if (self.panel.ignoresMouseEvents == interactive) {
        self.panel.ignoresMouseEvents = !interactive;
    }
}

@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        NSString *dir = nil;
        for (int i = 1; i < argc - 1; i++) {
            if (strcmp(argv[i], "--dir") == 0) dir = [NSString stringWithUTF8String:argv[i + 1]];
        }
        if (!dir) {
            fprintf(stderr, "usage: pet-overlay --dir <directory>\n");
            return 2;
        }
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
        PetApp *app = [PetApp new];
        app.directory = [NSURL fileURLWithPath:dir isDirectory:YES];
        NSApp.delegate = app;
        [NSApp run];
    }
    return 0;
}
