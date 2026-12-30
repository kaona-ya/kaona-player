// Kaolu Player (iOS) : pont natif unifié (barre d'onglets Liquid Glass UITabBar partagée
// entre Musique et Vidéo, rotation paysage réservée aux films, retour haptique et activités en direct).
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <AVFoundation/AVFoundation.h>
#import <MediaPlayer/MediaPlayer.h>
#import <objc/runtime.h>
#import <objc/message.h>

void KaonaLogLine(NSString *msg);
void KaonaSetAutoPip(BOOL on); // KaonaPip.m

@interface NSObject (KaonaActivitiesInstall)
+ (void)install;
@end

@interface KaonaBridge : NSObject <WKScriptMessageHandler, UITabBarDelegate>
@property (nonatomic, weak) WKWebView *webView;
@property (nonatomic, strong) UITabBar *tabBar;
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSArray<NSDictionary *> *> *tabsByMode;
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSString *> *activeByMode;
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSNumber *> *visibleByMode;
// A sheet or a dialog is open over the mode's page: the bar hides, its room is kept (the page does not move).
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSNumber *> *coveredByMode;
// The bar is hidden that way now (applyTabBar): its height, 0 meanwhile, is not to be told to the page.
@property (nonatomic) BOOL heldUnderSheet;
@property (nonatomic, copy) NSString *displayMode;
@property (nonatomic, copy) NSString *activeOverride;
@property (nonatomic, copy) NSArray<NSDictionary *> *renderedTabs;
@property (nonatomic) CGFloat lastHeight;
// A tab touched while the page is busy (a long piece of work in one frame holds the JavaScript thread
// of all of them): UIKit selects it at once, the page hears it only once free, and a bar update it had
// queued before (its old screen's) put the selection back on the old tab (Lucas, 15 Nov.: « au lieu
// d'aller vers l'onglet que j'ai sélectionné, ça rebascule sur l'accueil »). The tab touched stays
// selected until the page says it is on it, or until KaonaTapGrace after the page has heard the touch;
// then the page's own word stands. The last tab touched wins.
@property (nonatomic, copy) NSString *tappedId;   // nil: no touch waiting for the page
@property (nonatomic, copy) NSString *tappedMode;
@property (nonatomic) NSUInteger tapSeq;
@end

static const NSTimeInterval KaonaTapGrace = 1.5;

static KaonaBridge *gBridge;
static BOOL gVideoPlaying = NO;

// Screen brightness and system volume, set from the film's level bars (Kaona Video, a vertical swipe on
// the left or right half of the picture). The brightness found before the film's first change is kept,
// and put back when the player closes and while the app is not in front.
static CGFloat gBrightnessBefore = -1; // -1: the film changed nothing, nothing to put back
static CGFloat gBrightnessFilm = -1;   // the film's level, kept while the app is away
static CFTimeInterval gBrightnessSetAt = 0;
static CFTimeInterval gVolumeSetAt = 0;
static MPVolumeView *gVolumeView;
static BOOL gVolumeObserved = NO;
static void *kKaonaVolumeContext = &kKaonaVolumeContext;
static void *kKaonaFullscreenContext = &kKaonaFullscreenContext;

static double KaonaClamp01(double v) {
    if (!(v >= 0)) return 0;
    return v > 1 ? 1 : v;
}
static BOOL gOrientationHooked = NO;
static id gDelegateKept;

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

// WebKit's element fullscreen (the page's requestFullscreen(): Kaona Video asks for it while a film is
// open when « Image dans l’image automatique » is on, the only state from which iOS starts a Picture in
// Picture by itself with the page's own player on screen). WebKit then moves the web view into a window
// of its own (WKFullScreenWindowControllerIOS.mm): UIWindow > a plain root view controller > a presented
// WKFullScreenViewController, whose view holds an « animating view » with the web view, WebKit's stack of
// buttons (leave, Picture in Picture) and its banner (« … is in full screen. Swipe down to exit. »).
// KaonaBridgeWindow() follows the web view there; the app's own window (tao's) is kept here.
// Nothing below runs, and nothing changes, as long as the page never enters element fullscreen.
static __weak UIWindow *gMainWindow;
static BOOL gElementFullscreen = NO; // said by the page (« elementFullscreen »)

static BOOL KaonaIsFullscreenController(id obj) {
    return [obj isKindOfClass:[UIViewController class]]
        && [NSStringFromClass([obj class]) isEqualToString:@"WKFullScreenViewController"];
}

static UIViewController *KaonaPresentedFullscreenController(UIWindow *window) {
    UIViewController *vc = window.rootViewController;
    for (int i = 0; vc && i < 6; i++) {
        if (KaonaIsFullscreenController(vc)) return vc;
        vc = vc.presentedViewController;
    }
    return nil;
}

// WebKit's fullscreen view controller, nil out of element fullscreen (or if WebKit is built another way).
static UIViewController *KaonaFullscreenController(void) {
    WKWebView *webView = gBridge.webView;
    if (!webView) return nil;
    UIResponder *responder = webView;
    for (int i = 0; responder && i < 40; i++) {
        responder = responder.nextResponder;
        if (KaonaIsFullscreenController(responder)) return (UIViewController *)responder;
    }
    UIViewController *found = KaonaPresentedFullscreenController(webView.window);
    if (found) return found;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (![scene isKindOfClass:[UIWindowScene class]]) continue;
        for (UIWindow *window in ((UIWindowScene *)scene).windows) {
            found = KaonaPresentedFullscreenController(window);
            if (found) return found;
        }
    }
    return nil;
}

// Rotation. Info.plist lists portrait alone for an iPhone (project.yml): the app starts in portrait,
// as it always did, whatever comes after. What may be shown later is said here, by the app delegate's
// application:supportedInterfaceOrientationsForWindow:, which takes over the Info.plist list once it
// exists: portrait, and landscape too while a film plays (« playing », sent by the shell).
//
// The film's player stays in the page (no WebKit fullscreen: Apple's player replaced Kaona's). Its
// fullscreen button turns the interface instead (« orientation », { set: 'landscape' | 'portrait' |
// 'auto' }): the asked orientation is then the only one allowed, so that the interface holds it while
// the phone is held the other way (and under the rotation lock). The first time the phone itself is held
// the asked way, the lock goes (KaonaDeviceTurned): from there the interface follows the phone again.
// With the system's rotation lock on, the phone reports no turn: the asked orientation stays until the
// button is pressed again or the player closes.
typedef NS_ENUM(NSInteger, KaonaForced) { KaonaForcedNone = 0, KaonaForcedLandscape, KaonaForcedPortrait };
static KaonaForced gForcedOrientation = KaonaForcedNone;

static BOOL KaonaIsPhone(void) {
    return UIDevice.currentDevice.userInterfaceIdiom != UIUserInterfaceIdiomPad;
}

static UIInterfaceOrientationMask KaonaAllowedMask(void) {
    if (!KaonaIsPhone()) return UIInterfaceOrientationMaskAll;
    if (!gVideoPlaying) return UIInterfaceOrientationMaskPortrait;
    if (gForcedOrientation == KaonaForcedLandscape) return UIInterfaceOrientationMaskLandscape;
    if (gForcedOrientation == KaonaForcedPortrait) return UIInterfaceOrientationMaskPortrait;
    return UIInterfaceOrientationMaskAllButUpsideDown;
}

static UIInterfaceOrientationMask KaonaSupportedOrientations(id self, SEL _cmd, UIApplication *app, UIWindow *window) {
    return KaonaAllowedMask();
}

static void KaonaInstallOrientationHook(void) {
    if (gOrientationHooked) return;
    UIApplication *app = UIApplication.sharedApplication;
    id<UIApplicationDelegate> delegate = app.delegate;
    if (!delegate) return;
    Class cls = [delegate class];
    SEL sel = @selector(application:supportedInterfaceOrientationsForWindow:);
    IMP imp = (IMP)KaonaSupportedOrientations;
    Method existing = class_getInstanceMethod(cls, sel);
    if (existing) {
        method_setImplementation(existing, imp);
    } else {
        class_addMethod(cls, sel, imp, "Q@:@@");
        // The method came after the delegate was given to the app: UIKit notes what a delegate answers
        // to when it is set. Given again (the same object, kept here: the app's property does not
        // hold it), it is looked at again.
        gDelegateKept = delegate;
        app.delegate = nil;
        app.delegate = delegate;
    }
    gOrientationHooked = YES;
}

// The system's bars while a film is on screen: no status bar in landscape, and a home indicator that
// fades by itself. The root view controller is tao's (TaoUIViewController): it answers
// prefersStatusBarHidden and prefersHomeIndicatorAutoHidden from two values of its own, and has their
// setters (which tell UIKit to ask again). Those setters are called if they are there; nothing is
// replaced in tao's class. Without them (another tao), the bars stay as they are.
static void KaonaSetControllerFlag(UIViewController *vc, NSString *setter, BOOL value) {
    SEL sel = NSSelectorFromString(setter);
    if (!vc || ![vc respondsToSelector:sel]) return;
    ((void (*)(id, SEL, BOOL))objc_msgSend)(vc, sel, value);
}

static BOOL KaonaWantsStatusBarHidden(void) {
    UIWindow *window = KaonaBridgeWindow();
    BOOL landscape = window.bounds.size.width > window.bounds.size.height;
    return gVideoPlaying && landscape && KaonaIsPhone();
}

static void KaonaUpdateSystemBars(void) {
    // tao's controller is the root of the app's own window, wherever WebKit put the web view meanwhile.
    UIWindow *window = gMainWindow ?: KaonaBridgeWindow();
    UIViewController *vc = window.rootViewController;
    if (vc) {
        KaonaSetControllerFlag(vc, @"setPrefersStatusBarHidden:", KaonaWantsStatusBarHidden());
        KaonaSetControllerFlag(vc, @"setPrefersHomeIndicatorAutoHidden:", gVideoPlaying);
    }
    // In element fullscreen the bars are WebKit's controller's: it is asked again (its answers are
    // Kaona's there, KaonaHookFullscreenClass).
    UIViewController *fullscreen = KaonaFullscreenController();
    if (fullscreen) {
        [fullscreen setNeedsStatusBarAppearanceUpdate];
        [fullscreen setNeedsUpdateOfHomeIndicatorAutoHidden];
    }
}

// The allowed orientations changed: said to the controllers of the window the web view is in, and, in
// element fullscreen, to the app's own window and to WebKit's controller too.
static void KaonaOrientationsChanged(void) API_AVAILABLE(ios(16.0)) {
    UIWindow *window = KaonaBridgeWindow();
    [window.rootViewController setNeedsUpdateOfSupportedInterfaceOrientations];
    UIWindow *mainWindow = gMainWindow;
    if (mainWindow && mainWindow != window) [mainWindow.rootViewController setNeedsUpdateOfSupportedInterfaceOrientations];
    [KaonaFullscreenController() setNeedsUpdateOfSupportedInterfaceOrientations];
}

// The interface is asked to turn at once (iOS 16 and later: before, there is no call for it, and the
// interface follows the phone as it always did).
static void KaonaTurnInterface(UIInterfaceOrientationMask mask) {
    UIWindow *window = KaonaBridgeWindow();
    if (@available(iOS 16.0, *)) {
        KaonaOrientationsChanged();
        if (![window.windowScene isKindOfClass:[UIWindowScene class]]) return;
        UIWindowSceneGeometryPreferencesIOS *prefs =
            [[UIWindowSceneGeometryPreferencesIOS alloc] initWithInterfaceOrientations:mask];
        [(UIWindowScene *)window.windowScene requestGeometryUpdateWithPreferences:prefs errorHandler:^(NSError *error) {
            if (error) KaonaLogLine([NSString stringWithFormat:@"orientation : %@", error.localizedDescription]);
        }];
    } else {
        [UIViewController attemptRotationToDeviceOrientation];
    }
}

static void KaonaAllowedMaskChanged(void) {
    if (@available(iOS 16.0, *)) {
        KaonaOrientationsChanged();
    } else {
        [UIViewController attemptRotationToDeviceOrientation];
    }
}

static NSString *KaonaForcedName(void) {
    if (gForcedOrientation == KaonaForcedLandscape) return @"landscape";
    return gForcedOrientation == KaonaForcedPortrait ? @"portrait" : @"auto";
}

// The phone is held the way that was asked: the interface may follow the phone again.
// Returns YES when a forced orientation was let go.
static BOOL KaonaDeviceTurned(void) {
    if (gForcedOrientation == KaonaForcedNone) return NO;
    UIDeviceOrientation held = UIDevice.currentDevice.orientation;
    BOOL same = gForcedOrientation == KaonaForcedLandscape
        ? UIDeviceOrientationIsLandscape(held)
        : held == UIDeviceOrientationPortrait;
    if (!same) return NO;
    gForcedOrientation = KaonaForcedNone;
    KaonaAllowedMaskChanged();
    return YES;
}

// « orientation » from the film's player. Only while a film plays, on an iPhone, from iOS 16.
static void KaonaForceOrientation(NSString *set) {
    KaonaForced want = KaonaForcedNone;
    if (gVideoPlaying && KaonaIsPhone()) {
        if (@available(iOS 16.0, *)) {
            if ([set isEqualToString:@"landscape"]) want = KaonaForcedLandscape;
            else if ([set isEqualToString:@"portrait"]) want = KaonaForcedPortrait;
        }
    }
    KaonaInstallOrientationHook();
    gForcedOrientation = want;
    if (want == KaonaForcedNone) {
        KaonaAllowedMaskChanged();
        return;
    }
    KaonaTurnInterface(KaonaAllowedMask());
    // Already held that way (the interface had been turned the other way by the button): nothing to hold.
    KaonaDeviceTurned();
}

static void KaonaSetVideoPlaying(BOOL playing) {
    if (gVideoPlaying == playing) return;
    gVideoPlaying = playing;
    gForcedOrientation = KaonaForcedNone;
    KaonaInstallOrientationHook();
    if (@available(iOS 16.0, *)) {
        // The film is over: back to portrait at once on an iPhone (an iPad keeps the way it is held).
        if (!playing && KaonaIsPhone()) KaonaTurnInterface(UIInterfaceOrientationMaskPortrait);
        else KaonaAllowedMaskChanged();
    } else {
        [UIViewController attemptRotationToDeviceOrientation];
    }
    KaonaUpdateSystemBars();
}

// What WebKit adds in element fullscreen, and what is done about each (WKFullScreenViewController.mm,
// WKFullScreenWindowControllerIOS.mm). No setting of WKWebView removes any of it.
//  - Three gesture recognizers on the controller's view: a zero-duration long press (each touch shows
//    the buttons again, and feeds the « you are typing in full screen » alert that counts quick taps), a
//    swipe down and a pan (both leave fullscreen). All three disabled: a disabled recognizer gets no
//    touch, and its delegate (which shows the buttons too) is not asked.
//  - The stack of buttons and the banner, siblings of the web view in the « animating view ». WebKit
//    shows them again by itself (entering, a pause of the film, each return to the front) with
//    setHidden:NO and setAlpha:1: an empty mask keeps them unseen whatever those say, and they take no
//    touch (shown, they would swallow the taps of the corner they sit in).
//  - The controller's own answers for the status bar and the home indicator (shown at each pause) and
//    an 8 pt bottom inset added to the safe area: three getters of its class answer Kaona's values for
//    the controllers taken here, WebKit's for any other.
// Everything is looked up by what it is, never assumed: a WebKit built another way leaves a line in the
// journal (« habillage WebKit introuvable ») and its fullscreen as it comes.
#if TARGET_OS_SIMULATOR
static NSString *KaonaFsTestMode(void); // the simulator's trial, below
#endif
static char kKaonaChromeTakenKey;
static const NSInteger kKaonaMaskTag = 0x4B414F4E;
static BOOL gChromeSearching = NO;
static BOOL gChromeClassHooked = NO;
static int gChromeHookCount = 0;
static IMP gOrigStatusBarHidden, gOrigHomeIndicatorHidden, gOrigAdditionalInsets;
static BOOL gAutoPipOn = NO; // « Image dans l’image automatique », as the page last said it (« autoPip »)

// Only the fullscreen Kaona Video asks for itself is stripped: the setting on and a film playing. Any
// other (a YouTube trailer, Music's YouTube fallback, put there by the embed's own button) keeps WebKit's
// button and its swipe down, the only ways out of it.
static BOOL KaonaChromeIsOurs(void) {
#if TARGET_OS_SIMULATOR
    // The simulator's trial plays no film: its fullscreen is stripped as a film's would be.
    if (KaonaFsTestMode()) return YES;
#endif
    return gAutoPipOn && gVideoPlaying;
}

static BOOL KaonaChromeTaken(id controller) {
    return objc_getAssociatedObject(controller, &kKaonaChromeTakenKey) != nil;
}

static BOOL KaonaFullscreenStatusBarHidden(id self, SEL _cmd) {
    if (KaonaChromeTaken(self)) return KaonaWantsStatusBarHidden();
    return gOrigStatusBarHidden ? ((BOOL (*)(id, SEL))gOrigStatusBarHidden)(self, _cmd) : NO;
}

static BOOL KaonaFullscreenHomeIndicatorHidden(id self, SEL _cmd) {
    if (KaonaChromeTaken(self)) return gVideoPlaying;
    return gOrigHomeIndicatorHidden ? ((BOOL (*)(id, SEL))gOrigHomeIndicatorHidden)(self, _cmd) : NO;
}

static UIEdgeInsets KaonaFullscreenAdditionalInsets(id self, SEL _cmd) {
    if (KaonaChromeTaken(self)) return UIEdgeInsetsZero;
    return gOrigAdditionalInsets ? ((UIEdgeInsets (*)(id, SEL))gOrigAdditionalInsets)(self, _cmd) : UIEdgeInsetsZero;
}

// A method the class defines itself (not one it inherits: replacing that one would change every view
// controller of the app), with the expected kind of answer.
static Method KaonaOwnMethod(Class cls, SEL sel, char kind) {
    Method found = NULL;
    unsigned int count = 0;
    Method *list = class_copyMethodList(cls, &count);
    for (unsigned int i = 0; list && i < count; i++) {
        if (method_getName(list[i]) == sel) { found = list[i]; break; }
    }
    if (list) free(list);
    if (!found || method_getNumberOfArguments(found) != 2) return NULL;
    char type[8] = { 0 };
    method_getReturnType(found, type, sizeof(type));
    BOOL fits = kind == 'B' ? (type[0] == 'B' || type[0] == 'c') : type[0] == '{';
    return fits ? found : NULL;
}

// Once, on the class of the first fullscreen controller met. Returns how many of the three were taken.
static int KaonaHookFullscreenClass(Class cls) {
    if (gChromeClassHooked || !cls) return gChromeHookCount;
    gChromeClassHooked = YES;
    Method m = KaonaOwnMethod(cls, @selector(prefersStatusBarHidden), 'B');
    if (m) { gOrigStatusBarHidden = method_setImplementation(m, (IMP)KaonaFullscreenStatusBarHidden); gChromeHookCount++; }
    m = KaonaOwnMethod(cls, @selector(prefersHomeIndicatorAutoHidden), 'B');
    if (m) { gOrigHomeIndicatorHidden = method_setImplementation(m, (IMP)KaonaFullscreenHomeIndicatorHidden); gChromeHookCount++; }
    m = KaonaOwnMethod(cls, @selector(additionalSafeAreaInsets), '{');
    if (m) { gOrigAdditionalInsets = method_setImplementation(m, (IMP)KaonaFullscreenAdditionalInsets); gChromeHookCount++; }
    return gChromeHookCount;
}

static BOOL KaonaInElementFullscreen(void) {
    if (@available(iOS 16.0, *)) {
        WKFullscreenState state = gBridge.webView.fullscreenState;
        return state == WKFullscreenStateEnteringFullscreen || state == WKFullscreenStateInFullscreen;
    }
    return gElementFullscreen;
}

// Unseen and untouchable, whatever its owner sets on it later. Returns YES if something was changed.
static BOOL KaonaBlankView(UIView *view) {
    BOOL changed = NO;
    if (!view.maskView || view.maskView.tag != kKaonaMaskTag) {
        UIView *mask = [[UIView alloc] initWithFrame:CGRectZero];
        mask.tag = kKaonaMaskTag;
        view.maskView = mask;
        changed = YES;
    }
    if (view.userInteractionEnabled) {
        view.userInteractionEnabled = NO;
        changed = YES;
    }
    view.accessibilityElementsHidden = YES;
    return changed;
}

static NSString *KaonaClassName(id obj) {
    return obj ? NSStringFromClass([obj class]) : @"aucun";
}

// `attempt`: the controller's view comes into the window a moment after the page (or WebKit) says
// « fullscreen »; it is looked for every 50 ms, 3 s at most.
static void KaonaNeutraliseChrome(NSString *why, int attempt) {
#if TARGET_OS_SIMULATOR
    if ([KaonaFsTestMode() isEqualToString:@"brut"]) return;
#endif
    if (attempt == 0) {
        if (gChromeSearching) return;
        gChromeSearching = YES;
    }
    WKWebView *webView = gBridge.webView;
    if (!webView || !KaonaInElementFullscreen() || !KaonaChromeIsOurs()) {
        gChromeSearching = NO;
        return;
    }
    UIViewController *controller = KaonaFullscreenController();
    UIView *root = controller.isViewLoaded ? controller.view : nil;
    UIView *holder = webView.superview;
    if (!root || !holder || ![holder isDescendantOfView:root]) {
        if (attempt < 60) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.05 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                KaonaNeutraliseChrome(why, attempt + 1);
            });
            return;
        }
        gChromeSearching = NO;
        UIWindow *window = webView.window;
        KaonaLogLine([NSString stringWithFormat:
            @"habillage WebKit introuvable (%@) : fenêtre %@, racine %@, présenté %@, contrôleur %@, vue chargée %d, parent de la page %@",
            why, KaonaClassName(window), KaonaClassName(window.rootViewController),
            KaonaClassName(window.rootViewController.presentedViewController), KaonaClassName(controller),
            controller.isViewLoaded, KaonaClassName(holder)]);
        return;
    }
    gChromeSearching = NO;
    @try {
        NSMutableArray<NSString *> *gestureNames = [NSMutableArray array];
        for (UIGestureRecognizer *gesture in [root.gestureRecognizers copy]) {
            if (!gesture.enabled) continue;
            gesture.enabled = NO;
            [gestureNames addObject:KaonaClassName(gesture)];
        }
        NSMutableArray<NSString *> *viewNames = [NSMutableArray array];
        for (UIView *sibling in [holder.subviews copy]) {
            // Not the page, and nothing of Kaona's that would have followed it there.
            if (sibling == webView || sibling == gVolumeView || sibling == gBridge.tabBar) continue;
            if ([sibling isKindOfClass:[WKWebView class]] || [sibling isKindOfClass:[MPVolumeView class]]) continue;
            if (KaonaBlankView(sibling)) [viewNames addObject:KaonaClassName(sibling)];
        }
        BOOL first = !KaonaChromeTaken(controller);
        int hooks = KaonaHookFullscreenClass([controller class]);
        if (first) {
            objc_setAssociatedObject(controller, &kKaonaChromeTakenKey, @YES, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            // The getters answer for this controller from now on: UIKit is told to ask again. For the
            // insets it only does so when the value it keeps itself changes (zero all along: WebKit
            // answers by its getter alone), hence a value in between. Seen on the simulator: without it
            // the 8 pt stayed in env(safe-area-inset-bottom) until the next turn of the screen.
            controller.additionalSafeAreaInsets = UIEdgeInsetsMake(0, 0, 1, 0);
            controller.additionalSafeAreaInsets = UIEdgeInsetsZero;
            [controller setNeedsStatusBarAppearanceUpdate];
            [controller setNeedsUpdateOfHomeIndicatorAutoHidden];
            [root setNeedsLayout];
        }
        if (first || gestureNames.count || viewNames.count) {
            KaonaLogLine([NSString stringWithFormat:
                @"habillage WebKit neutralisé (%@, essai %d) : %lu geste(s) coupé(s) [%@], %lu vue(s) masquée(s) [%@], barres et marges reprises %d/3, fenêtre %@ %.0f×%.0f",
                why, attempt, (unsigned long)gestureNames.count, [gestureNames componentsJoinedByString:@", "],
                (unsigned long)viewNames.count, [viewNames componentsJoinedByString:@", "], hooks,
                KaonaClassName(root.window), root.window.bounds.size.width, root.window.bounds.size.height]);
        }
    } @catch (NSException *e) {
        KaonaLogLine([NSString stringWithFormat:@"habillage WebKit : %@", e.reason]);
    }
}

@implementation KaonaBridge

- (instancetype)init {
    self = [super init];
    if (self) {
        _tabsByMode = [NSMutableDictionary dictionary];
        _activeByMode = [NSMutableDictionary dictionary];
        _visibleByMode = [NSMutableDictionary dictionaryWithDictionary:@{
            @"music": @YES,
            @"video": @YES,
        }];
        _coveredByMode = [NSMutableDictionary dictionary];
        _displayMode = @"music";
        _lastHeight = -1;
    }
    return self;
}

- (void)emit:(NSDictionary *)detail {
    [self emit:detail heard:nil];
}

// `heard`: once the page has run the event (WebKit answers after the script ran, so late when the
// page is busy), on the main thread; at once when there is no page to send it to.
- (void)emit:(NSDictionary *)detail heard:(void (^)(void))heard {
    NSData *json = [NSJSONSerialization dataWithJSONObject:detail options:0 error:nil];
    if (!json || !self.webView) {
        if (heard) heard();
        return;
    }
    NSString *s = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    NSString *js = [NSString stringWithFormat:
        @"window.dispatchEvent(new CustomEvent('kaona-native',{detail:%@}));", s];
    [self.webView evaluateJavaScript:js completionHandler:heard ? ^(id result, NSError *error) { heard(); } : nil];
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

#pragma mark Sens de l'écran et marges sûres

- (void)emitOrientation {
    [self emit:@{ @"type": @"orientation", @"forced": KaonaForcedName() }];
}

// The true safe areas of the screen, for the film's player: in the page, env(safe-area-inset-*) was seen
// keeping the portrait's values after a turn to landscape (62 pt at the top, nothing on the sides).
- (void)emitInsets {
    UIWindow *window = KaonaBridgeWindow();
    if (!window) return;
    UIEdgeInsets inset = window.safeAreaInsets;
    [self emit:@{
        @"type": @"insets",
        @"top": @(inset.top),
        @"right": @(inset.right),
        @"bottom": @(inset.bottom),
        @"left": @(inset.left),
        @"landscape": @(window.bounds.size.width > window.bounds.size.height),
    }];
}

- (void)handleOrientation:(NSDictionary *)msg {
    NSString *set = [msg[@"set"] isKindOfClass:[NSString class]] ? msg[@"set"] : @"auto";
    KaonaForceOrientation(set);
    KaonaLogLine([NSString stringWithFormat:@"orientation : demandé %@, tenu %@", set, KaonaForcedName()]);
    [self emitOrientation];
    // Once the turn is done (a third of a second): the bars of the system for that orientation.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.45 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        KaonaUpdateSystemBars();
    });
}

#pragma mark Luminosité de l'écran et volume du téléphone

- (void)emitLevel:(NSString *)type value:(double)value {
    [self emit:@{ @"type": type, @"value": @(KaonaClamp01(value)) }];
}

- (void)restoreBrightness {
    if (gBrightnessBefore >= 0) {
        gBrightnessSetAt = CACurrentMediaTime();
        UIScreen.mainScreen.brightness = gBrightnessBefore;
    }
    gBrightnessBefore = -1;
    gBrightnessFilm = -1;
}

- (void)handleBrightness:(NSDictionary *)msg {
    UIScreen *screen = UIScreen.mainScreen;
    if ([msg[@"restore"] isKindOfClass:[NSNumber class]] && [msg[@"restore"] boolValue]) {
        [self restoreBrightness];
        return;
    }
    if ([msg[@"set"] isKindOfClass:[NSNumber class]]) {
        if (gBrightnessBefore < 0) gBrightnessBefore = screen.brightness;
        gBrightnessSetAt = CACurrentMediaTime();
        screen.brightness = (CGFloat)KaonaClamp01([msg[@"set"] doubleValue]);
        return;
    }
    [self emitLevel:@"brightness" value:screen.brightness];
}

// The system gives no call to set the output volume: the slider of an MPVolumeView does it. The view is
// kept out of sight, in the hierarchy while a film plays (it also keeps the system's own volume overlay
// away: the film's bar shows the level instead), and taken out when the film ends.
- (UISlider *)volumeSlider {
    if (!gVolumeView) {
        UIView *host = self.webView.superview ?: KaonaBridgeWindow();
        if (!host) return nil;
        gVolumeView = [[MPVolumeView alloc] initWithFrame:CGRectMake(-2000, -2000, 120, 40)];
        gVolumeView.alpha = 0.01;
        gVolumeView.userInteractionEnabled = NO;
        gVolumeView.accessibilityElementsHidden = YES;
        [host addSubview:gVolumeView];
    }
    [self rehostVolumeView];
    for (UIView *sub in gVolumeView.subviews) {
        if ([sub isKindOfClass:[UISlider class]]) return (UISlider *)sub;
    }
    return nil;
}

// The web view changed window (WebKit's element fullscreen, and back): the volume view follows it. Left
// in a window that is not on screen, its slider sets nothing and the system's overlay comes back.
- (void)rehostVolumeView {
    UIView *host = self.webView.superview;
    if (!gVolumeView || !host || gVolumeView.superview == host) return;
    if (gVolumeView.window && gVolumeView.window == self.webView.window) return;
    [host addSubview:gVolumeView];
}

- (void)removeVolumeView {
    [gVolumeView removeFromSuperview];
    gVolumeView = nil;
}

- (void)observeVolume {
    if (gVolumeObserved) return;
    gVolumeObserved = YES;
    [AVAudioSession.sharedInstance addObserver:self forKeyPath:@"outputVolume"
                                       options:NSKeyValueObservingOptionNew context:kKaonaVolumeContext];
}

- (void)observeValueForKeyPath:(NSString *)keyPath ofObject:(id)object
                        change:(NSDictionary<NSKeyValueChangeKey, id> *)change context:(void *)context {
    if (context == kKaonaFullscreenContext) {
        dispatch_async(dispatch_get_main_queue(), ^{ [self fullscreenStateChanged]; });
        return;
    }
    if (context != kKaonaVolumeContext) {
        [super observeValueForKeyPath:keyPath ofObject:object change:change context:context];
        return;
    }
    dispatch_async(dispatch_get_main_queue(), ^{
        // The phone's buttons, Control Centre: said to the film. Not the echo of the page's own swipe.
        if (!gVideoPlaying || CACurrentMediaTime() - gVolumeSetAt < 0.3) return;
        [self emitLevel:@"volume" value:AVAudioSession.sharedInstance.outputVolume];
    });
}

- (void)setVolume:(float)value attempt:(int)attempt {
    UISlider *slider = [self volumeSlider];
    if (!slider) {
        // The slider comes with the view's first layout.
        if (attempt < 6) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.05 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                [self setVolume:value attempt:attempt + 1];
            });
        } else {
            KaonaLogLine(@"volume : pas de curseur MPVolumeView");
        }
        return;
    }
    gVolumeSetAt = CACurrentMediaTime();
    [slider setValue:value animated:NO];
}

- (void)handleVolume:(NSDictionary *)msg {
    [self observeVolume];
    if ([msg[@"set"] isKindOfClass:[NSNumber class]]) {
        [self setVolume:(float)KaonaClamp01([msg[@"set"] doubleValue]) attempt:0];
        return;
    }
    [self volumeSlider];
    [self emitLevel:@"volume" value:AVAudioSession.sharedInstance.outputVolume];
}

#pragma mark Plein écran d'élément de WebKit

// WebKit's own word on its element fullscreen (WKWebView.fullscreenState, iOS 16): it also says the
// returns WebKit makes by itself (back from a Picture in Picture), each with a new controller to strip.
- (void)observeFullscreenState {
    if (@available(iOS 16.0, *)) {
        [self.webView addObserver:self forKeyPath:@"fullscreenState" options:NSKeyValueObservingOptionNew
                          context:kKaonaFullscreenContext];
    }
}

- (void)fullscreenStateChanged {
    static NSInteger last = 0;
    NSInteger state = 0;
    if (@available(iOS 16.0, *)) state = self.webView.fullscreenState;
    if (state == last) return;
    last = state;
    NSArray<NSString *> *names = @[ @"hors plein écran", @"entrée", @"en plein écran", @"sortie" ];
    NSString *name = (state >= 0 && state < (NSInteger)names.count) ? names[state] : @"?";
    KaonaLogLine([NSString stringWithFormat:@"plein écran WebKit : %@", name]);
    [self elementFullscreenMoved:name];
}

// The web view is on its way into WebKit's window, there, or back in the app's: WebKit's dressing is
// taken off, and what depends on the window the web view is in is said again.
- (void)elementFullscreenMoved:(NSString *)why {
    if (KaonaInElementFullscreen()) KaonaNeutraliseChrome(why, 0);
    [self rehostVolumeView];
    KaonaUpdateSystemBars();
    if (@available(iOS 16.0, *)) KaonaOrientationsChanged();
    if (gVideoPlaying) [self emitInsets];
}

- (void)handleElementFullscreen:(NSDictionary *)msg {
    gElementFullscreen = [msg[@"on"] boolValue];
    NSString *why = [msg[@"why"] isKindOfClass:[NSString class]] ? msg[@"why"] : @"";
    KaonaLogLine([NSString stringWithFormat:@"plein écran d’élément : %@ (%@)", gElementFullscreen ? @"entré" : @"quitté", why]);
    [self elementFullscreenMoved:gElementFullscreen ? @"page" : @"page, sortie"];
}

// The app leaves the front (lock, another app, Control Centre): the phone gets its own brightness back.
- (void)appWillResignActive {
    if (gBrightnessBefore < 0) return;
    gBrightnessFilm = UIScreen.mainScreen.brightness;
    gBrightnessSetAt = CACurrentMediaTime();
    UIScreen.mainScreen.brightness = gBrightnessBefore;
}

// Back in front, the film still on: its level again, unless the brightness was changed meanwhile
// (Control Centre): then that choice stays, and the film's bar shows it.
- (void)appDidBecomeActive {
    // WebKit shows its banner again at each return to the front: looked at again (nothing to do when the
    // controller was already stripped; a new one, back from a Picture in Picture, is).
    if (KaonaInElementFullscreen()) KaonaNeutraliseChrome(@"retour au premier plan", 0);
    if (gBrightnessBefore < 0 || gBrightnessFilm < 0) return;
    UIScreen *screen = UIScreen.mainScreen;
    if (fabs(screen.brightness - gBrightnessBefore) < 0.02) {
        gBrightnessSetAt = CACurrentMediaTime();
        screen.brightness = gBrightnessFilm;
    } else {
        gBrightnessBefore = -1;
    }
    gBrightnessFilm = -1;
    [self emitLevel:@"brightness" value:screen.brightness];
    [self emitLevel:@"volume" value:AVAudioSession.sharedInstance.outputVolume];
}

- (void)screenBrightnessDidChange {
    if (!gVideoPlaying || gBrightnessFilm >= 0 || CACurrentMediaTime() - gBrightnessSetAt < 0.3) return;
    [self emitLevel:@"brightness" value:UIScreen.mainScreen.brightness];
}

#pragma mark Barre d'onglets unifiée

- (void)installTabBarIfNeeded {
    if (self.tabBar || !self.webView) return;
    UIView *host = self.webView.superview ?: self.webView;
    UITabBar *bar = [UITabBar new];
    bar.delegate = self;
    bar.translatesAutoresizingMaskIntoConstraints = NO;
    bar.hidden = YES;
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
    if (height < 0) height = 0;
    if (fabs(height - self.lastHeight) < 0.5) return;
    self.lastHeight = height;
    NSString *js = [NSString stringWithFormat:
        @"document.documentElement.style.setProperty('--native-tabbar-h','%.0fpx');", height];
    [self.webView evaluateJavaScript:js completionHandler:nil];
    [self emit:@{ @"type": @"tabbar-height", @"height": @(height) }];
}

- (void)applyTabBar {
    [self installTabBarIfNeeded];
    UITabBar *bar = self.tabBar;
    if (!bar) return;

    NSString *m = [self.displayMode isEqualToString:@"video"] ? @"video" : @"music";
    NSArray<NSDictionary *> *tabs = self.tabsByMode[m];
    if (!tabs.count) {
        bar.hidden = YES;
        [self reportHeight];
        return;
    }

    if (![tabs isEqualToArray:self.renderedTabs ?: @[]]) {
        BOOL sameShape = self.renderedTabs.count == tabs.count;
        for (NSUInteger i = 0; sameShape && i < tabs.count; i++) {
            sameShape = [self.renderedTabs[i][@"id"] isEqual:tabs[i][@"id"]]
                && [self.renderedTabs[i][@"label"] isEqual:tabs[i][@"label"]]
                && [(self.renderedTabs[i][@"symbol"] ?: @"") isEqual:(tabs[i][@"symbol"] ?: @"")];
        }
        if (sameShape && bar.items.count == tabs.count) {
            for (NSUInteger i = 0; i < tabs.count; i++) {
                id badge = tabs[i][@"badge"];
                bar.items[i].badgeValue = (badge && badge != [NSNull null]) ? [NSString stringWithFormat:@"%@", badge] : nil;
            }
        } else {
            NSMutableArray<UITabBarItem *> *items = [NSMutableArray arrayWithCapacity:tabs.count];
            NSInteger tag = 0;
            for (NSDictionary *t in tabs) {
                NSString *sym = [t[@"symbol"] isKindOfClass:[NSString class]] ? t[@"symbol"] : @"circle";
                UIImage *image = [UIImage systemImageNamed:sym] ?: [UIImage systemImageNamed:@"circle"];
                NSString *label = [t[@"label"] isKindOfClass:[NSString class]] ? t[@"label"] : @"";
                UITabBarItem *item = [[UITabBarItem alloc] initWithTitle:label image:image tag:tag++];
                id badge = t[@"badge"];
                item.badgeValue = (badge && badge != [NSNull null]) ? [NSString stringWithFormat:@"%@", badge] : nil;
                [items addObject:item];
            }
            [bar setItems:items animated:NO];
        }
        self.renderedTabs = tabs;
    }

    NSString *active = self.activeOverride ?: self.activeByMode[m];
    // A tab touched that the page has not taken yet stays selected (tappedId, above).
    if (!self.activeOverride && self.tappedId && [self.tappedMode isEqualToString:m]) active = self.tappedId;
    if ([active isKindOfClass:[NSString class]] && bar.items.count == tabs.count) {
        for (NSUInteger i = 0; i < tabs.count; i++) {
            if ([tabs[i][@"id"] isEqualToString:active]) {
                bar.selectedItem = bar.items[i];
                break;
            }
        }
    }

    BOOL visible = self.activeOverride ? YES : (self.visibleByMode[m] ? self.visibleByMode[m].boolValue : YES);
    // A film hides the bar, Réglages or not: one opened from Réglages › Hors ligne kept it over its
    // controls (Lucas, 16 Nov.).
    if (gVideoPlaying && [m isEqualToString:@"video"]) visible = NO;
    // Under a sheet of the page (Music's « … », a dialog): hidden, and the height is not told again,
    // so the page keeps the bar's room and nothing jumps behind the sheet.
    // Réglages opened from Video (activeOverride): the page on screen is Music's, with Video's bar.
    BOOL covered = visible && (self.coveredByMode[m].boolValue
        || (self.activeOverride && self.coveredByMode[@"music"].boolValue));
    if (covered) visible = NO;
    self.heldUnderSheet = covered;
    if (bar.hidden == visible) {
        bar.hidden = !visible;
    }
    if (!covered) [self reportHeight];
}

- (void)updateTabBar:(NSDictionary *)msg fromMode:(NSString *)m {
    if ([msg[@"tabs"] isKindOfClass:[NSArray class]]) {
        self.tabsByMode[m] = msg[@"tabs"];
    }
    if ([msg[@"active"] isKindOfClass:[NSString class]]) {
        self.activeByMode[m] = msg[@"active"];
        // The page is on the tab touched: nothing held any more.
        if (self.tappedId && [self.tappedMode isEqualToString:m] && [msg[@"active"] isEqualToString:self.tappedId]) self.tappedId = nil;
    }
    if (msg[@"visible"] != nil && msg[@"visible"] != [NSNull null]) {
        self.visibleByMode[m] = @([msg[@"visible"] boolValue]);
    }
    if (msg[@"covered"] != nil && msg[@"covered"] != [NSNull null]) {
        self.coveredByMode[m] = @([msg[@"covered"] boolValue]);
    }
    // Music's word counts too while its Réglages are shown under another mode's bar (its sheets).
    if ([m isEqualToString:self.displayMode] || (self.activeOverride && [m isEqualToString:@"music"])) {
        [self applyTabBar];
    }
}

- (void)updateDisplayMode:(NSDictionary *)msg {
    NSString *m = [msg[@"mode"] isKindOfClass:[NSString class]] && [msg[@"mode"] isEqualToString:@"video"] ? @"video" : @"music";
    NSString *ovr = [msg[@"activeOverride"] isKindOfClass:[NSString class]] && [msg[@"activeOverride"] length] > 0 ? msg[@"activeOverride"] : nil;
    self.displayMode = m;
    self.activeOverride = ovr;
    [self applyTabBar];
}

- (void)tabBar:(UITabBar *)tabBar didSelectItem:(UITabBarItem *)item {
    if (item.tag < 0 || item.tag >= (NSInteger)self.renderedTabs.count) return;
    [[UISelectionFeedbackGenerator new] selectionChanged];
    NSString *tabId = self.renderedTabs[item.tag][@"id"] ?: @"";
    NSString *barMode = [self.displayMode isEqualToString:@"video"] ? @"video" : @"music";
    NSUInteger seq = ++self.tapSeq;
    self.tappedId = tabId;
    self.tappedMode = barMode;
    __weak KaonaBridge *weakSelf = self;
    [self emit:@{
        @"type": @"tab",
        @"mode": self.displayMode ?: @"music",
        @"id": tabId,
    } heard:^{
        // The page has the touch: KaonaTapGrace for it to move to that tab, then its own word stands.
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(KaonaTapGrace * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            KaonaBridge *me = weakSelf;
            if (!me || me.tapSeq != seq || !me.tappedId) return;
            me.tappedId = nil;
            [me applyTabBar];
        });
    }];
}

#pragma mark Messages de la page et des cadres

- (NSString *)modeForMessage:(WKScriptMessage *)message body:(NSDictionary *)msg {
    if ([msg[@"mode"] isKindOfClass:[NSString class]]) {
        return [msg[@"mode"] isEqualToString:@"video"] ? @"video" : @"music";
    }
    NSString *path = message.frameInfo.request.URL.path ?: @"";
    return [path hasPrefix:@"/video/"] ? @"video" : @"music";
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    NSDictionary *msg = [message.body isKindOfClass:[NSDictionary class]] ? message.body : nil;
    if (!msg) return;
    NSString *type = [msg[@"type"] isKindOfClass:[NSString class]] ? msg[@"type"] : @"";
    if ([type isEqualToString:@"haptic"]) {
        [self haptic:[msg[@"style"] isKindOfClass:[NSString class]] ? msg[@"style"] : @"light"];
    } else if ([type isEqualToString:@"tabbar"]) {
        [self updateTabBar:msg fromMode:[self modeForMessage:message body:msg]];
    } else if ([type isEqualToString:@"mode"]) {
        [self updateDisplayMode:msg];
    } else if ([type isEqualToString:@"playing"]) {
        KaonaSetVideoPlaying([msg[@"on"] boolValue]);
        [self applyTabBar];
        if (![msg[@"on"] boolValue]) {
            [self restoreBrightness];
            [self removeVolumeView];
        } else {
            // Said after WebKit's « fullscreen » (the film's own, asked as it opens): stripped from now.
            KaonaNeutraliseChrome(@"film", 0);
        }
    } else if ([type isEqualToString:@"orientation"]) {
        [self handleOrientation:msg];
    } else if ([type isEqualToString:@"insets"]) {
        // Asked by the player when it opens and each time its page changes size (a turn, forced or not).
        KaonaUpdateSystemBars();
        [self emitInsets];
    } else if ([type isEqualToString:@"autoPip"]) {
        // Kaona Video's « Image dans l’image automatique », at its start and at each change (KaonaPip.m).
        BOOL on = [msg[@"on"] boolValue];
        KaonaSetAutoPip(on);
        gAutoPipOn = on;
        KaonaLogLine([NSString stringWithFormat:@"image dans l’image automatique : %@", on ? @"activée" : @"désactivée"]);
        // The answer is what tells the page that this app knows the setting (and strips WebKit's
        // fullscreen): without it, the page neither shows the setting nor asks for fullscreen.
        [self emit:@{ @"type": @"autoPip", @"on": @(on) }];
    } else if ([type isEqualToString:@"elementFullscreen"]) {
        [self handleElementFullscreen:msg];
    } else if ([type isEqualToString:@"brightness"]) {
        [self handleBrightness:msg];
    } else if ([type isEqualToString:@"volume"]) {
        [self handleVolume:msg];
    } else if ([type isEqualToString:@"activity"]) {
        [NSNotificationCenter.defaultCenter postNotificationName:@"KaonaActivityMessage" object:nil userInfo:msg];
    } else if ([type isEqualToString:@"log"]) {
        KaonaLogLine([NSString stringWithFormat:@"page : %@", msg[@"text"] ?: @""]);
    }
}

@end

#if TARGET_OS_SIMULATOR
// Simulator only, and only when the environment asks for it:
//   SIMCTL_CHILD_KAONA_FS_TEST=1 xcrun simctl launch <device> <bundle id>
// (« brut » instead of 1: WebKit's dressing is left as it comes, to compare the screenshots. « 2 »: the
// setting on and the page kept longer in fullscreen, for a script that sends the app away and back.)
// No tap can be made from a script there, and no film is played (no sound): the film's frame is put in
// element fullscreen from here (a script run by the app counts as a user's gesture), WebKit is made to
// show its buttons and its banner again as a touch and a return to the front do, the interface is turned
// as the film's button turns it, and the page leaves fullscreen. Each step is written in the journal
// (« essai plein écran »); the screenshots are taken from outside (xcrun simctl io <device> screenshot).
static NSString *KaonaFsTestMode(void) {
    const char *value = getenv("KAONA_FS_TEST");
    return value && value[0] ? [NSString stringWithUTF8String:value] : nil;
}

static NSString *KaonaFsTestDump(void) {
    WKWebView *webView = gBridge.webView;
    UIViewController *controller = KaonaFullscreenController();
    UIWindow *window = webView.window;
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    [parts addObject:[NSString stringWithFormat:@"fenêtre %@ %.0f×%.0f (celle de l'app : %d) marges %@, contrôleur %@",
        KaonaClassName(window), window.bounds.size.width, window.bounds.size.height, window == gMainWindow,
        NSStringFromUIEdgeInsets(window.safeAreaInsets), KaonaClassName(controller)]];
    if (controller) {
        for (UIGestureRecognizer *gesture in controller.view.gestureRecognizers) {
            [parts addObject:[NSString stringWithFormat:@"geste %@ actif=%d", KaonaClassName(gesture), gesture.enabled]];
        }
        for (UIView *sibling in webView.superview.subviews) {
            if (sibling == webView) continue;
            [parts addObject:[NSString stringWithFormat:@"vue %@ cachée=%d alpha=%.1f masque=%d touches=%d %@",
                KaonaClassName(sibling), sibling.hidden, sibling.alpha, sibling.maskView != nil,
                sibling.userInteractionEnabled, NSStringFromCGRect(sibling.frame)]];
        }
        [parts addObject:[NSString stringWithFormat:@"barre d'état cachée voulue=%d réelle=%d, indicateur caché=%d, marges ajoutées %@, marges de la vue %@",
            controller.prefersStatusBarHidden, window.windowScene.statusBarManager.statusBarHidden,
            controller.prefersHomeIndicatorAutoHidden, NSStringFromUIEdgeInsets(controller.additionalSafeAreaInsets),
            NSStringFromUIEdgeInsets(controller.view.safeAreaInsets)]];
    }
    [parts addObject:[NSString stringWithFormat:@"volume : vue dans la fenêtre de la page=%d", gVolumeView && gVolumeView.window == window]];
    return [parts componentsJoinedByString:@" | "];
}

static void KaonaFsTestScript(NSString *label, NSString *script) {
    [gBridge.webView evaluateJavaScript:script completionHandler:^(id result, NSError *error) {
        KaonaLogLine([NSString stringWithFormat:@"essai plein écran, %@ : %@%@", label, result ?: @"",
            error ? [NSString stringWithFormat:@" erreur %@", error.localizedDescription] : @""]);
    }];
}

// The size of the film's frame and the safe areas it reads (env()), as the film's player would see them.
static NSString *const KaonaFsTestMeasure =
    @"(function(){var fv=document.getElementById('frame-video');var w=fv&&fv.contentWindow;var d=w&&w.document;"
     "if(!d){w=window;d=document;}"
     "var el=d.createElement('div');"
     "el.style.cssText='position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;"
       "padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';"
     "d.documentElement.appendChild(el);var cs=w.getComputedStyle(el);"
     "var s='cadre '+w.innerWidth+'x'+w.innerHeight+', page '+window.innerWidth+'x'+window.innerHeight"
       "+', env() '+cs.paddingTop+' '+cs.paddingRight+' '+cs.paddingBottom+' '+cs.paddingLeft"
       "+', plein écran='+!!(document.fullscreenElement||document.webkitFullscreenElement);"
     "el.remove();return s;})()";

static NSString *const KaonaFsTestEnter =
    @"(function(){var el=document.getElementById('frame-video')||document.documentElement;"
     "var say=function(t){window.webkit.messageHandlers.kaona.postMessage({type:'log',text:'essai plein écran : '+t});};"
     "try{(el.requestFullscreen||el.webkitRequestFullscreen).call(el).then(function(){say('entré');},"
       "function(e){say('refusé : '+((e&&e.message)||e));});}catch(e){return 'erreur '+e;}"
     "return 'demandé sur '+(el.id||'la page entière');})()";

static void KaonaFsTestAfter(double seconds, void (^step)(void)) {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(seconds * NSEC_PER_SEC)), dispatch_get_main_queue(), step);
}

static void KaonaFsTestRun(void) {
    NSString *mode = KaonaFsTestMode();
    if (!mode) return;
    KaonaLogLine([NSString stringWithFormat:@"essai plein écran : demandé par l'environnement (%@)", mode]);
    // « reglage »: no fullscreen, Kaona Video's settings are opened and the row of the setting is switched
    // on, then off again, as a tap on its menu would (the page tells the bridge each change).
    if ([mode isEqualToString:@"reglage"]) {
        if (@available(iOS 15.0, *)) [gBridge.webView setAllMediaPlaybackSuspended:YES completionHandler:nil];
        NSString *row = @"(function(on){var fv=document.getElementById('frame-video');var w=fv&&fv.contentWindow;"
            "var s=w&&w.document.getElementById('set-auto-pip');if(!s)return 'ligne absente';"
            "s.scrollIntoView({block:'center'});if(on===null)return 'ligne présente, valeur '+s.value;"
            "s.value=on?'yes':'no';s.dispatchEvent(new w.Event('change',{bubbles:true}));return 'valeur '+s.value;})";
        KaonaFsTestAfter(14, ^{ KaonaFsTestScript(@"réglages Vidéo", @"window.kaonaPlayer?(window.kaonaPlayer.openSettings('video'),'ouverts'):'pas de coquille'"); });
        KaonaFsTestAfter(22, ^{ KaonaFsTestScript(@"réglage", [row stringByAppendingString:@"(null)"]); });
        KaonaFsTestAfter(25, ^{ KaonaFsTestScript(@"réglage activé", [row stringByAppendingString:@"(true)"]); });
        KaonaFsTestAfter(30, ^{ KaonaFsTestScript(@"réglage coupé", [row stringByAppendingString:@"(false)"]); });
        KaonaFsTestAfter(33, ^{ KaonaLogLine(@"essai plein écran, après : réglage remis"); });
        return;
    }
    // « cadre »: fullscreen is asked as Kaona Video asks it, on the root element of its own document. With
    // no film open, Kaona Video leaves it at once: its two messages (« elementFullscreen ») are in the journal.
    if ([mode isEqualToString:@"cadre"]) {
        if (@available(iOS 15.0, *)) [gBridge.webView setAllMediaPlaybackSuspended:YES completionHandler:nil];
        KaonaFsTestAfter(14, ^{ KaonaFsTestScript(@"mode Vidéo", @"window.kaonaPlayer?(window.kaonaPlayer.setMode('video'),'ouvert'):'pas de coquille'"); });
        KaonaFsTestAfter(22, ^{
            KaonaFsTestScript(@"entrée",
                @"(function(){var fv=document.getElementById('frame-video');var d=fv&&fv.contentDocument;if(!d)return 'pas de cadre';"
                 "var say=function(t){window.webkit.messageHandlers.kaona.postMessage({type:'log',text:'essai plein écran : '+t});};"
                 "var el=d.documentElement;(el.requestFullscreen||el.webkitRequestFullscreen).call(el).then(function(){say('entré');},"
                   "function(e){say('refusé : '+((e&&e.message)||e));});"
                 "return 'demandé sur la racine du cadre vidéo';})()");
        });
        KaonaFsTestAfter(27, ^{
            KaonaFsTestScript(@"après", KaonaFsTestMeasure);
            KaonaLogLine([NSString stringWithFormat:@"essai plein écran, après : %@", KaonaFsTestDump()]);
        });
        return;
    }
    // « 2 »: the setting on, and no turn of the screen: the script leaves the app and comes back meanwhile
    // (what is asked when the app leaves the front, WebKit's banner at the return).
    BOOL away = [mode isEqualToString:@"2"];
    // The simulator plays through the Mac's speakers: nothing of the page may play during the trial.
    // In « 2 » one thing plays, for KaonaPip.m to find a video: a muted <video> fed by a canvas, a stream
    // that has no audio track at all.
    if (!away) {
        if (@available(iOS 15.0, *)) [gBridge.webView setAllMediaPlaybackSuspended:YES completionHandler:nil];
    } else {
        KaonaFsTestAfter(21, ^{
            // After Kaona Video's own word at its start (the setting, off).
            KaonaSetAutoPip(YES);
            KaonaFsTestScript(@"vidéo muette",
                @"(function(){var c=document.createElement('canvas');c.width=320;c.height=180;var x=c.getContext('2d');"
                 "setInterval(function(){x.fillStyle=(Date.now()>>9)%2?'#335':'#533';x.fillRect(0,0,320,180);},100);"
                 "var v=document.createElement('video');v.muted=true;v.setAttribute('playsinline','');"
                 "v.srcObject=c.captureStream(10);"
                 "v.style.cssText='position:fixed;left:0;bottom:0;width:160px;height:90px';"
                 "document.body.appendChild(v);v.play();"
                 "return 'créée, pistes audio='+v.srcObject.getAudioTracks().length;})()");
        });
    }
    KaonaFsTestAfter(14, ^{ KaonaFsTestScript(@"mode Vidéo", @"window.kaonaPlayer?(window.kaonaPlayer.setMode('video'),'ouvert'):'pas de coquille'"); });
    // The hidden volume view, as the film's volume bar makes it: it has to follow the page.
    KaonaFsTestAfter(20, ^{ [gBridge volumeSlider]; });
    KaonaFsTestAfter(22, ^{
        KaonaFsTestScript(@"avant", KaonaFsTestMeasure);
        KaonaFsTestScript(@"entrée", KaonaFsTestEnter);
    });
    KaonaFsTestAfter(25, ^{
        KaonaFsTestScript(@"pendant", KaonaFsTestMeasure);
        KaonaLogLine([NSString stringWithFormat:@"essai plein écran, pendant : %@", KaonaFsTestDump()]);
    });
    KaonaFsTestAfter(26, ^{
        // What a touch (showUI) and a return to the front (showBanner) make WebKit do.
        UIViewController *controller = KaonaFullscreenController();
        for (NSString *name in @[ @"showUI", @"showBanner" ]) {
            SEL sel = NSSelectorFromString(name);
            if ([controller respondsToSelector:sel]) ((void (*)(id, SEL))objc_msgSend)(controller, sel);
            else KaonaLogLine([NSString stringWithFormat:@"essai plein écran : pas de %@", name]);
        }
    });
    KaonaFsTestAfter(27.5, ^{
        KaonaLogLine([NSString stringWithFormat:@"essai plein écran, après showUI et showBanner : %@", KaonaFsTestDump()]);
    });
    if (!away) {
        KaonaFsTestAfter(30, ^{
            KaonaSetVideoPlaying(YES);
            KaonaForceOrientation(@"landscape");
        });
        KaonaFsTestAfter(33, ^{
            KaonaFsTestScript(@"paysage", KaonaFsTestMeasure);
            KaonaLogLine([NSString stringWithFormat:@"essai plein écran, paysage (tenu %@) : %@", KaonaForcedName(), KaonaFsTestDump()]);
        });
        KaonaFsTestAfter(35, ^{ KaonaSetVideoPlaying(NO); });
    }
    double leave = away ? 46 : 38;
    KaonaFsTestAfter(leave, ^{
        KaonaLogLine([NSString stringWithFormat:@"essai plein écran, avant la sortie : %@", KaonaFsTestDump()]);
        KaonaFsTestScript(@"sortie", @"(document.exitFullscreen||document.webkitExitFullscreen).call(document),'demandée'");
    });
    KaonaFsTestAfter(leave + 3, ^{
        KaonaFsTestScript(@"après", KaonaFsTestMeasure);
        KaonaLogLine([NSString stringWithFormat:@"essai plein écran, après : %@", KaonaFsTestDump()]);
    });
}
#endif

static void KaonaBridgeTryInstall(int attempt) {
    if (gBridge) return; // already there (asked again when the app comes to the front, below)
    KaonaInstallOrientationHook();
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
    gMainWindow = window;
    [gBridge observeFullscreenState];
    [webView.configuration.userContentController addScriptMessageHandler:gBridge name:@"kaona"];
    KaonaLogLine([NSString stringWithFormat:@"pont : branché (essai %d)", attempt]);
    [gBridge emit:@{ @"type": @"ready" }];
#if TARGET_OS_SIMULATOR
    KaonaFsTestRun();
#endif
}

__attribute__((constructor))
static void KaonaBridgeInstall(void) {
    [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationDidFinishLaunchingNotification object:nil
                                                     queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        // The rotation's rule first, as soon as there is a delegate (KaonaBridgeTryInstall asks again).
        KaonaInstallOrientationHook();
        dispatch_async(dispatch_get_main_queue(), ^{ KaonaBridgeTryInstall(0); });
        Class activities = NSClassFromString(@"KaonaActivities");
        if ([activities respondsToSelector:@selector(install)]) [activities install];
        else KaonaLogLine(@"activités en direct : classe absente");
    }];
    [NSNotificationCenter.defaultCenter addObserverForName:@"KaonaLog" object:nil queue:NSOperationQueue.mainQueue
                                                usingBlock:^(NSNotification *note) {
        KaonaLogLine([NSString stringWithFormat:@"%@", note.userInfo[@"text"] ?: @""]);
    }];
    [NSNotificationCenter.defaultCenter addObserverForName:UIScreenBrightnessDidChangeNotification object:nil
                                                     queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        [gBridge screenBrightnessDidChange];
    }];
    [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationWillResignActiveNotification object:nil
                                                     queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        [gBridge appWillResignActive];
    }];
    [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationDidBecomeActiveNotification object:nil
                                                     queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        // An app iOS woke in the background (KaonaNotifications' refresh) may have had no web view in the
        // ten seconds the bridge looks for one: looked for again when it comes to the front.
        if (!gBridge) KaonaBridgeTryInstall(0);
        [gBridge appDidBecomeActive];
    }];
    [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationWillTerminateNotification object:nil
                                                     queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        [gBridge restoreBrightness];
    }];
    [NSNotificationCenter.defaultCenter addObserverForName:UIDeviceOrientationDidChangeNotification object:nil
                                                     queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        if (KaonaDeviceTurned()) [gBridge emitOrientation];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.35 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            // Not under a sheet: the hidden bar would be told as gone, and the page behind would jump.
            if (!gBridge.heldUnderSheet) [gBridge reportHeight];
            if (gVideoPlaying) KaonaUpdateSystemBars();
            if (KaonaInElementFullscreen()) KaonaNeutraliseChrome(@"rotation", 0);
        });
    }];
}
