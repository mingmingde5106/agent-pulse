#import <Cocoa/Cocoa.h>
#import <ServiceManagement/ServiceManagement.h>
#include <fcntl.h>
#include <signal.h>
#include <sys/file.h>
#include <unistd.h>

@interface AgentPulse : NSObject <NSApplicationDelegate, NSMenuDelegate> {
    NSStatusItem *statusItem;
    NSMenuItem *robotItem, *loginItem;
    NSTask *runtime;
    NSFileHandle *commands;
    BOOL running, quitting;
}
@end

@implementation AgentPulse

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    statusItem = [NSStatusBar.systemStatusBar statusItemWithLength:NSSquareStatusItemLength];
    NSString *menuPng = [NSBundle.mainBundle pathForResource:@"AgentPulseMenu" ofType:@"png"];
    NSImage *menuImage = menuPng.length ? [[NSImage alloc] initWithContentsOfFile:menuPng] : nil;
    if (menuImage) {
        menuImage.size = NSMakeSize(18, 18);
        menuImage.template = NO;
        statusItem.button.image = menuImage;
    } else {
        statusItem.button.image = [NSImage imageWithSystemSymbolName:@"waveform.path.ecg"
                                           accessibilityDescription:@"AgentPulse"];
    }
    statusItem.button.toolTip = @"AgentPulse";
    NSMenu *menu = [[NSMenu alloc] init];
    menu.delegate = self;
    menu.autoenablesItems = NO;
    robotItem = [menu addItemWithTitle:@"机器人启动中…" action:@selector(toggleRobot:) keyEquivalent:@""];
    robotItem.target = self;
    robotItem.enabled = NO;
    loginItem = [menu addItemWithTitle:@"登录时启动" action:@selector(toggleLogin:) keyEquivalent:@""];
    loginItem.target = self;
    [menu addItem:NSMenuItem.separatorItem];
    [menu addItemWithTitle:@"退出 AgentPulse" action:@selector(terminate:) keyEquivalent:@"q"].target = NSApp;
    statusItem.menu = menu;

    NSBundle *bundle = NSBundle.mainBundle;
    NSPipe *input = NSPipe.pipe, *output = NSPipe.pipe;
    runtime = [[NSTask alloc] init];
    runtime.executableURL = [bundle.executableURL.URLByDeletingLastPathComponent URLByAppendingPathComponent:@"node"];
    runtime.currentDirectoryURL = bundle.resourceURL;
    runtime.arguments = @[[bundle.resourcePath stringByAppendingPathComponent:@"out/desktop.js"]];
    runtime.standardInput = input;
    runtime.standardOutput = output;
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(runtimeExited:)
                                               name:NSTaskDidTerminateNotification object:runtime];
    NSError *error = nil;
    if (![runtime launchAndReturnError:&error]) {
        [NSApp presentError:error];
        [NSApp terminate:nil];
        return;
    }
    signal(SIGPIPE, SIG_IGN);
    commands = input.fileHandleForWriting;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        int fd = dup(output.fileHandleForReading.fileDescriptor);
        FILE *stream = fdopen(fd, "r");
        if (stream) {
            char *line = NULL;
            size_t capacity = 0;
            while (getline(&line, &capacity, stream) != -1) {
                line[strcspn(line, "\r\n")] = '\0';
                BOOL active = strcmp(line, "running") == 0;
                if (!active && strcmp(line, "paused") && strcmp(line, "stopped")) continue;
                dispatch_async(dispatch_get_main_queue(), ^{
                    self->running = active;
                    self->robotItem.title = active ? @"暂停机器人" : @"恢复机器人";
                    self->robotItem.enabled = YES;
                });
            }
            free(line);
            fclose(stream);
        } else if (fd >= 0) {
            close(fd);
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            if (!self->quitting) [NSApp terminate:nil];
        });
    });
}

- (void)toggleRobot:(id)sender {
    NSString *command = running ? @"pause\n" : @"resume\n";
    if (![commands writeData:[command dataUsingEncoding:NSUTF8StringEncoding] error:nil]) {
        [NSApp terminate:nil];
    }
}

- (void)menuNeedsUpdate:(NSMenu *)menu {
    SMAppServiceStatus status = SMAppService.mainAppService.status;
    BOOL pending = status == SMAppServiceStatusRequiresApproval;
    loginItem.title = pending ? @"登录时启动（前往系统设置批准…）" : @"登录时启动";
    loginItem.state = pending ? NSControlStateValueMixed :
        (status == SMAppServiceStatusEnabled ? NSControlStateValueOn : NSControlStateValueOff);
}

- (void)toggleLogin:(id)sender {
    SMAppService *service = SMAppService.mainAppService;
    NSError *error = nil;
    SMAppServiceStatus status = service.status;
    if (status == SMAppServiceStatusEnabled) {
        [service unregisterAndReturnError:&error];
    } else if (status != SMAppServiceStatusRequiresApproval) {
        [service registerAndReturnError:&error];
    }
    if (service.status == SMAppServiceStatusRequiresApproval) {
        [SMAppService openSystemSettingsLoginItems];
    } else if (error) {
        [NSApp presentError:error];
    }
}

- (void)runtimeExited:(NSNotification *)notification {
    if (!quitting) [NSApp terminate:nil];
}

- (void)applicationWillTerminate:(NSNotification *)notification {
    quitting = YES;
    NSTask *child = runtime;
    if (!child.running) return;
    [commands writeData:[@"quit\n" dataUsingEncoding:NSUTF8StringEncoding] error:nil];
    [commands closeAndReturnError:nil];
    dispatch_queue_t queue = dispatch_get_global_queue(QOS_CLASS_UTILITY, 0);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC), queue, ^{
        if (child.running) [child terminate];
    });
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC), queue, ^{
        if (child.running) kill(child.processIdentifier, SIGKILL);
    });
    [child waitUntilExit];
}
@end

int main(void) {
    @autoreleasepool {
        NSString *directory = NSProcessInfo.processInfo.environment[@"AGENTPULSE_DATA_DIR"];
        if (!directory.length) {
            directory = [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support/AgentPulse"];
        }
        NSError *error = nil;
        if (![NSFileManager.defaultManager createDirectoryAtPath:directory withIntermediateDirectories:YES
                                                      attributes:nil error:&error]) {
            NSLog(@"AgentPulse: %@", error);
            return EXIT_FAILURE;
        }
        NSString *path = [directory stringByAppendingPathComponent:@"launcher.lock"];
        int lock = open(path.fileSystemRepresentation, O_CREAT | O_RDWR | O_CLOEXEC, 0600);
        if (lock < 0 || flock(lock, LOCK_EX | LOCK_NB) != 0) {
            if (lock >= 0 && errno == EWOULDBLOCK) return EXIT_SUCCESS;
            perror("AgentPulse launcher.lock");
            return EXIT_FAILURE;
        }
        NSApplication *app = NSApplication.sharedApplication;
        __attribute__((objc_precise_lifetime)) AgentPulse *delegate = [[AgentPulse alloc] init];
        app.delegate = delegate;
        [app run];
        close(lock);
    }
    return EXIT_SUCCESS;
}
