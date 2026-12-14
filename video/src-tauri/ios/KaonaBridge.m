// Kaona Video (iOS) : pont entre la page (WKWebView) et iOS.
//
// La page envoie des messages par window.webkit.messageHandlers.kaona.postMessage({ type, ... }) :
//   { type: 'haptic', style: 'light' | 'medium' | 'heavy' | 'soft' | 'rigid' | 'selection' | 'success' | 'warning' | 'error' }
//   { type: 'tabbar', visible: bool, active: 'home', tabs: [{ id, label, symbol, badge }] }
//   { type: 'activity', action: 'start' | 'update' | 'end', id, kind: 'download' | 'tv', title, subtitle,
//     progress, detail, playbackStart, playbackEnd (ms), done }   → KaonaActivities.swift (Dynamic Island)
// iOS répond par des événements « kaona-native » sur window :
//   { type: 'ready' }                  le pont est branché (la page renvoie alors l'état des onglets)
//   { type: 'tab', id: 'home' }        un onglet de la barre native a été touché
//   { type: 'tabbar-height', height }  hauteur occupée par la barre native (aussi dans --native-tabbar-h)
//
// La barre d'onglets est une vraie UITabBar : avec le SDK d'iOS 26 et plus, elle prend le verre (Liquid Glass).
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

void KaonaLogLine(NSString *msg);

// KaonaActivities.swift (activités en direct) : retrouvée par son nom, sans en-tête Swift généré.
@interface NSObject (KaonaActivitiesInstall)
+ (void)install;
@end

@interface KaonaBridge : NSObject <WKScriptMessageHandler, UITabBarDelegate>
@property (nonatomic, weak) WKWebView *webView;
@property (nonatomic, strong) UITabBar *tabBar;
@property (nonatomic, copy) NSArray<NSDictionary *> *tabs;
@property (nonatomic) CGFloat lastHeight;
@end

static KaonaBridge *gBridge;

static WKWebView *KaonaBridgeFindWebView(UIView *view) {
    if ([view isKindOfClass:[WKWebView class]]) return (WKWebView *)view;
    for (UIView *sub in view.subviews) {
        WKWebView *found = KaonaBridgeFindWebView(sub);
        if (found) return found;
    }
    return nil;
}

static UIWindow *KaonaBridgeWindow(void) {
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (![scene isKindOfClass:[UIWindowScene class]]) continue;
        for (UIWindow *window in ((UIWindowScene *)scene).windows) {
            if (KaonaBridgeFindWebView(window)) return window;
        }
    }
    return nil;
}

@implementation KaonaBridge

- (void)emit:(NSDictionary *)detail {
    NSData *json = [NSJSONSerialization dataWithJSONObject:detail options:0 error:nil];
    if (!json || !self.webView) return;
    NSString *s = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    NSString *js = [NSString stringWithFormat:
        @"window.dispatchEvent(new CustomEvent('kaona-native',{detail:%@}));", s];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

#pragma mark Retour haptique

- (void)haptic:(NSString *)style {
    if ([style isEqualToString:@"selection"]) {
        UISelectionFeedbackGenerator *g = [UISelectionFeedbackGenerator new];
        [g selectionChanged];
        return;
    }
    NSDictionary<NSString *, NSNumber *> *notif = @{
        @"success": @(UINotificationFeedbackTypeSuccess),
        @"warning": @(UINotificationFeedbackTypeWarning),
        @"error": @(UINotificationFeedbackTypeError),
    };
    if (notif[style]) {
        UINotificationFeedbackGenerator *g = [UINotificationFeedbackGenerator new];
        [g notificationOccurred:(UINotificationFeedbackType)notif[style].integerValue];
        return;
    }
    NSDictionary<NSString *, NSNumber *> *impact = @{
        @"light": @(UIImpactFeedbackStyleLight),
        @"medium": @(UIImpactFeedbackStyleMedium),
        @"heavy": @(UIImpactFeedbackStyleHeavy),
        @"soft": @(UIImpactFeedbackStyleSoft),
        @"rigid": @(UIImpactFeedbackStyleRigid),
    };
    UIImpactFeedbackGenerator *g = [[UIImpactFeedbackGenerator alloc]
        initWithStyle:(UIImpactFeedbackStyle)(impact[style] ?: @(UIImpactFeedbackStyleLight)).integerValue];
    [g impactOccurred];
}

#pragma mark Barre d'onglets

- (void)installTabBarIfNeeded {
    if (self.tabBar || !self.webView) return;
    UIView *host = self.webView.superview ?: self.webView;
    UITabBar *bar = [UITabBar new];
    bar.delegate = self;
    bar.translatesAutoresizingMaskIntoConstraints = NO;
    bar.hidden = YES;
    // Kaona est toujours sombre : la barre aussi, avec la teinte bleu-violet de l'orbe.
    bar.overrideUserInterfaceStyle = UIUserInterfaceStyleDark;
    bar.tintColor = [UIColor colorWithRed:0.77 green:0.66 blue:1.0 alpha:1.0];
    [host addSubview:bar];
    [NSLayoutConstraint activateConstraints:@[
        [bar.leadingAnchor constraintEqualToAnchor:host.leadingAnchor],
        [bar.trailingAnchor constraintEqualToAnchor:host.trailingAnchor],
        [bar.bottomAnchor constraintEqualToAnchor:host.bottomAnchor],
    ]];
    self.tabBar = bar;
}

- (void)reportHeight {
    if (!self.tabBar || !self.webView) return;
    [self.tabBar.superview layoutIfNeeded];
    CGFloat height = self.tabBar.hidden ? 0 : self.tabBar.superview.bounds.size.height - CGRectGetMinY(self.tabBar.frame);
    if (fabs(height - self.lastHeight) < 0.5) return;
    self.lastHeight = height;
    NSString *js = [NSString stringWithFormat:
        @"document.documentElement.style.setProperty('--native-tabbar-h','%.0fpx');", height];
    [self.webView evaluateJavaScript:js completionHandler:nil];
    [self emit:@{ @"type": @"tabbar-height", @"height": @(height) }];
}

- (void)updateTabBar:(NSDictionary *)msg {
    [self installTabBarIfNeeded];
    UITabBar *bar = self.tabBar;
    NSArray *tabs = [msg[@"tabs"] isKindOfClass:[NSArray class]] ? msg[@"tabs"] : self.tabs;
    if (tabs && ![tabs isEqualToArray:self.tabs ?: @[]]) {
        // Mêmes onglets, autre pastille : on met à jour sans recréer (pas de saut d'animation).
        BOOL sameShape = self.tabs.count == tabs.count;
        for (NSUInteger i = 0; sameShape && i < tabs.count; i++) {
            sameShape = [self.tabs[i][@"id"] isEqual:tabs[i][@"id"]] && [self.tabs[i][@"label"] isEqual:tabs[i][@"label"]];
        }
        if (sameShape) {
            for (NSUInteger i = 0; i < tabs.count; i++) {
                id badge = tabs[i][@"badge"];
                bar.items[i].badgeValue = (badge && badge != [NSNull null]) ? [NSString stringWithFormat:@"%@", badge] : nil;
            }
        } else {
            NSMutableArray<UITabBarItem *> *items = [NSMutableArray array];
            NSInteger tag = 0;
            for (NSDictionary *t in tabs) {
                UIImage *image = [UIImage systemImageNamed:t[@"symbol"] ?: @"circle"];
                UITabBarItem *item = [[UITabBarItem alloc] initWithTitle:t[@"label"] image:image tag:tag++];
                id badge = t[@"badge"];
                item.badgeValue = (badge && badge != [NSNull null]) ? [NSString stringWithFormat:@"%@", badge] : nil;
                [items addObject:item];
            }
            [bar setItems:items animated:NO];
        }
        self.tabs = tabs;
    }
    NSString *active = msg[@"active"];
    if ([active isKindOfClass:[NSString class]]) {
        for (NSUInteger i = 0; i < self.tabs.count; i++) {
            if ([self.tabs[i][@"id"] isEqualToString:active]) { bar.selectedItem = bar.items[i]; break; }
        }
    }
    if (msg[@"visible"]) {
        BOOL visible = [msg[@"visible"] boolValue];
        if (bar.hidden == visible) {
            bar.hidden = !visible;
        }
    }
    [self reportHeight];
}

- (void)tabBar:(UITabBar *)tabBar didSelectItem:(UITabBarItem *)item {
    if (item.tag < 0 || item.tag >= (NSInteger)self.tabs.count) return;
    [[UISelectionFeedbackGenerator new] selectionChanged];
    [self emit:@{ @"type": @"tab", @"id": self.tabs[item.tag][@"id"] ?: @"" }];
}

#pragma mark Messages de la page

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    NSDictionary *msg = [message.body isKindOfClass:[NSDictionary class]] ? message.body : nil;
    NSString *type = msg[@"type"];
    if ([type isEqualToString:@"haptic"]) {
        [self haptic:[msg[@"style"] isKindOfClass:[NSString class]] ? msg[@"style"] : @"light"];
    } else if ([type isEqualToString:@"tabbar"]) {
        [self updateTabBar:msg];
    } else if ([type isEqualToString:@"activity"]) {
        [NSNotificationCenter.defaultCenter postNotificationName:@"KaonaActivityMessage" object:nil userInfo:msg];
    } else if ([type isEqualToString:@"log"]) {
        KaonaLogLine([NSString stringWithFormat:@"page : %@", msg[@"text"]]);
    }
}

@end

static void KaonaBridgeTryInstall(int attempt) {
    UIWindow *window = KaonaBridgeWindow();
    WKWebView *webView = window ? KaonaBridgeFindWebView(window) : nil;
    if (!webView) {
        if (attempt < 50) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                KaonaBridgeTryInstall(attempt + 1);
            });
        } else {
            KaonaLogLine(@"pont : pas de WKWebView");
        }
        return;
    }
    gBridge = [KaonaBridge new];
    gBridge.webView = webView;
    [webView.configuration.userContentController addScriptMessageHandler:gBridge name:@"kaona"];
    KaonaLogLine([NSString stringWithFormat:@"pont : branché (essai %d)", attempt]);
    [gBridge emit:@{ @"type": @"ready" }];
}

__attribute__((constructor))
static void KaonaBridgeInstall(void) {
    [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationDidFinishLaunchingNotification object:nil
                                                     queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        dispatch_async(dispatch_get_main_queue(), ^{ KaonaBridgeTryInstall(0); });
        Class activities = NSClassFromString(@"KaonaActivities");
        if ([activities respondsToSelector:@selector(install)]) [activities install];
        else KaonaLogLine(@"activités en direct : classe absente");
    }];
    [NSNotificationCenter.defaultCenter addObserverForName:@"KaonaLog" object:nil queue:NSOperationQueue.mainQueue
                                                usingBlock:^(NSNotification *note) {
        KaonaLogLine([NSString stringWithFormat:@"%@", note.userInfo[@"text"] ?: @""]);
    }];
    // Rotation, retour au premier plan : la hauteur de la barre peut changer.
    [NSNotificationCenter.defaultCenter addObserverForName:UIDeviceOrientationDidChangeNotification object:nil
                                                     queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.4 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            [gBridge reportHeight];
        });
    }];
}
