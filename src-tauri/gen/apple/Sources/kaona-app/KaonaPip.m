// Kaolu Player (iOS) : image dans l'image automatique, marges sûres (safe-area) et journal partagé.
// Cherche la vidéo en lecture aussi bien dans la page racine que dans le cadre #frame-video (/video/).
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <AVFoundation/AVFoundation.h>
#include <stdio.h>

void KaonaLogLine(NSString *msg) {
    // Each address cut to its scheme, host and path (as kaonaShort, KaonaShared.swift).
    msg = [msg stringByReplacingOccurrencesOfString:@"://(?:[^\\s\"<>/?#\\\\]*@)?([^\\s\"<>?#]*)(?:[?#][^\\s\"<>]*)?"
                                         withString:@"://$1" options:NSRegularExpressionSearch range:NSMakeRange(0, msg.length)];
    NSLog(@"[KaonaPlayer] %@", msg);
    static NSDateFormatter *fmt;
    if (!fmt) {
        fmt = [NSDateFormatter new];
        fmt.dateFormat = @"HH:mm:ss.SSS";
    }
    NSString *line = [NSString stringWithFormat:@"%@ %@\n", [fmt stringFromDate:NSDate.date], msg];
    NSData *data = [line dataUsingEncoding:NSUTF8StringEncoding];
    if (!data) return;

    // 1. App Group partagé (Library/Kaona/debug.log) : même journal que KaonaShared.swift.
    NSURL *group = [NSFileManager.defaultManager containerURLForSecurityApplicationGroupIdentifier:@"group.fr.lucasmoreau.kaonaplayer"];
    if (group) {
        NSURL *dir = [group URLByAppendingPathComponent:@"Library/Kaona" isDirectory:YES];
        [NSFileManager.defaultManager createDirectoryAtURL:dir withIntermediateDirectories:YES attributes:nil error:nil];
        NSString *gPath = [dir URLByAppendingPathComponent:@"debug.log"].path;
        NSFileHandle *gh = [NSFileHandle fileHandleForWritingAtPath:gPath];
        if (!gh) {
            [line writeToFile:gPath atomically:NO encoding:NSUTF8StringEncoding error:nil];
        } else {
            [gh seekToEndOfFile];
            [gh writeData:data];
            [gh closeFile];
        }
    }

    // 2. Documents/kaona-pip.log (accessible via devicectl copy from --domain-type appDataContainer).
    NSString *docs = NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES).firstObject;
    if (docs) {
        NSString *path = [docs stringByAppendingPathComponent:@"kaona-pip.log"];
        NSFileHandle *h = [NSFileHandle fileHandleForWritingAtPath:path];
        if (!h) {
            [line writeToFile:path atomically:NO encoding:NSUTF8StringEncoding error:nil];
        } else {
            [h seekToEndOfFile];
            [h writeData:data];
            [h closeFile];
        }
    }
}
#define KLOG(fmt, ...) KaonaLogLine([NSString stringWithFormat:fmt, ##__VA_ARGS__])

static WKWebView *KaonaFindWebView(UIView *view) {
    if ([view isKindOfClass:[WKWebView class]]) return (WKWebView *)view;
    for (UIView *sub in view.subviews) {
        WKWebView *found = KaonaFindWebView(sub);
        if (found) return found;
    }
    return nil;
}

static WKWebView *KaonaMainWebView(void) {
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (![scene isKindOfClass:[UIWindowScene class]]) continue;
        for (UIWindow *window in ((UIWindowScene *)scene).windows) {
            WKWebView *found = KaonaFindWebView(window);
            if (found) return found;
        }
    }
    return nil;
}

// Catégorie Playback en mode Default (sans setActive ni MoviePlayback forcé, pour laisser la haute résolution à KaonaAudio).
static void KaonaPreparePlaybackCategory(void) {
    AVAudioSession *session = [AVAudioSession sharedInstance];
    if ([session.category isEqualToString:AVAudioSessionCategoryPlayback]) return;
    NSError *error = nil;
    [session setCategory:AVAudioSessionCategoryPlayback mode:AVAudioSessionModeDefault options:0 error:&error];
    if (error) KLOG(@"categorie audio : %@", error);
}

// « Image dans l’image automatique », Kaona Video's setting (Réglages › Lecteur vidéo, and the player's
// menu). Off until the page says otherwise (« autoPip », KaonaBridge.m): nothing is asked when the app
// leaves the front. On, the film's page is in WebKit's element fullscreen while a film is open, and iOS
// starts the Picture in Picture by itself from there, as it does from its own player.
static BOOL gAutoPip = NO;

void KaonaSetAutoPip(BOOL on) {
    gAutoPip = on;
}

// The videos of the page and of the film's frame, whether one of the two documents is in element
// fullscreen, and the state of the video that matters (the one playing, else the first with a picture).
static NSString *const KaonaPipStateScript =
     @"var list=Array.prototype.slice.call(document.querySelectorAll('video:not(.pair-scan__video)'));"
     "var fd=null;try{var fv=document.getElementById('frame-video');fd=fv&&fv.contentDocument;}catch(e){}"
     "if(fd)list=list.concat(Array.prototype.slice.call(fd.querySelectorAll('video:not(.pair-scan__video)')));"
     "var fs=!!(document.fullscreenElement||document.webkitFullscreenElement||(fd&&(fd.fullscreenElement||fd.webkitFullscreenElement)));"
     "var v=list.find(function(e){return !e.paused&&!e.ended&&e.videoWidth>0;});"
     "var any=v||list.find(function(e){return e.videoWidth>0;})||list[0];"
     "var state='plein écran d’élément='+(fs?'oui':'non')+' vidéos='+list.length;"
     "if(any)state+=' pause='+any.paused+' muet='+any.muted+' rs='+any.readyState+' mode='+any.webkitPresentationMode;";

// The answer starts with « 1| » when the state is worth reading again a moment later, « 0| » otherwise.
// %d: the setting (1 on, 0 off).
static NSString *const KaonaPipScript =
    @"(function(on){%@"
     "var again=(any?'1|':'0|');"
     "if(!on)return again+'image dans l’image automatique : désactivée ; '+state;"
     "if(!v)return again+'aucune vidéo en lecture ; '+state;"
     "if(v.webkitPresentationMode==='picture-in-picture')return '0|déjà en image dans l’image ; '+state;"
     "if(v.webkitPresentationMode==='fullscreen')return '1|plein écran natif, PiP par iOS ; '+state;"
     // In element fullscreen, WebKit holds the video ready (« fullscreen standby ») and AVKit starts the
     // Picture in Picture when the app enters the background: asking here too would only get in its way.
     "if(fs)return '1|plein écran d’élément : PiP laissé à iOS ; '+state;"
     // Not in element fullscreen (refused, left by a gesture, not entered yet): the request from the page,
     // as before the setting. iOS may refuse it while the app is leaving the front (see the result below).
     "if(!v.hasAttribute('autopictureinpicture'))v.setAttribute('autopictureinpicture','');"
     "try{v.webkitSetPresentationMode('picture-in-picture');}catch(e){return '1|erreur '+e+' ; '+state;}"
     "return '1|hors plein écran d’élément : demande PiP depuis la page (au mieux) ; '+state;"
    "})(%d)";

// What became of it, a moment later: the line above only says what was asked, or left to iOS.
static NSString *const KaonaPipResultScript =
    @"(function(){%@"
     "if(!any)return 'aucune vidéo';"
     "return state;"
    "})()";

static void KaonaRequestPip(NSString *why) {
    WKWebView *webView = KaonaMainWebView();
    if (!webView) { KLOG(@"%@ : pas de WKWebView", why); return; }
    UIApplication *app = UIApplication.sharedApplication;
    __block UIBackgroundTaskIdentifier task = [app beginBackgroundTaskWithName:@"KaonaPip" expirationHandler:^{
        [app endBackgroundTask:task];
        task = UIBackgroundTaskInvalid;
    }];
    NSString *script = [NSString stringWithFormat:KaonaPipScript, KaonaPipStateScript, gAutoPip ? 1 : 0];
    [webView evaluateJavaScript:script completionHandler:^(id result, NSError *error) {
        NSString *text = [result isKindOfClass:[NSString class]] ? (NSString *)result : @"0|";
        BOOL again = [text hasPrefix:@"1|"];
        if (text.length >= 2) text = [text substringFromIndex:2];
        KLOG(@"%@ : %@%@", why, text, error ? [NSString stringWithFormat:@" erreur %@", error] : @"");
        if (again) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                NSString *resultScript = [NSString stringWithFormat:KaonaPipResultScript, KaonaPipStateScript];
                [webView evaluateJavaScript:resultScript completionHandler:^(id after, NSError *afterError) {
                    KLOG(@"%@ : 1,2 s après, %@%@", why, after ?: @"",
                         afterError ? [NSString stringWithFormat:@" erreur %@", afterError] : @"");
                }];
            });
        }
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(3 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            if (task != UIBackgroundTaskInvalid) { [app endBackgroundTask:task]; task = UIBackgroundTaskInvalid; }
        });
    }];
}

__attribute__((constructor))
// Le moteur web arrêté par iOS (Lucas, 24 nov. : « l'application crashe et redémarre », la page repartait au
// retour au premier plan sans rapport de plantage). wry tient le délégué de navigation de la vue web : celui-ci
// se met devant, note l'arrêt au journal avec la mémoire qui restait à l'app, puis rend la main à wry.
#include <os/proc.h>
@interface KaonaNavWatch : NSObject <WKNavigationDelegate>
@property (nonatomic, weak) id<WKNavigationDelegate> inner;
@end
@implementation KaonaNavWatch
- (BOOL)respondsToSelector:(SEL)sel { return [super respondsToSelector:sel] || [self.inner respondsToSelector:sel]; }
- (id)forwardingTargetForSelector:(SEL)sel { return [self.inner respondsToSelector:sel] ? self.inner : nil; }
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
    UIApplicationState st = UIApplication.sharedApplication.applicationState;
    KLOG(@"moteur web arrêté par iOS (app %@, mémoire restante %zu Mo) : la page repart",
         st == UIApplicationStateActive ? @"au premier plan" : st == UIApplicationStateBackground ? @"en arrière-plan" : @"inactive",
         os_proc_available_memory() / (1024 * 1024));
    if ([self.inner respondsToSelector:_cmd]) [self.inner webViewWebContentProcessDidTerminate:webView];
    else [webView reload];
}
@end
static KaonaNavWatch *kaonaNavWatch;

static void KaonaPipInstall(void) {
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;

    [center addObserverForName:UIApplicationDidFinishLaunchingNotification object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification *note) {
        KaonaPreparePlaybackCategory();
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            WKWebView *webView = KaonaMainWebView();
            if (@available(iOS 16.4, *)) { webView.inspectable = YES; }
            KLOG(@"WKWebView %@, PiP permis=%d, inline=%d", webView ? @"trouvée" : @"absente",
                 webView.configuration.allowsPictureInPictureMediaPlayback,
                 webView.configuration.allowsInlineMediaPlayback);
            if (!webView) return;
            if (![webView.navigationDelegate isKindOfClass:[KaonaNavWatch class]]) {
                kaonaNavWatch = [KaonaNavWatch new];
                kaonaNavWatch.inner = webView.navigationDelegate;
                webView.navigationDelegate = kaonaNavWatch;
            }
            webView.scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
            @try {
                id edge = [webView.scrollView valueForKey:@"topEdgeEffect"];
                if (edge) {
                    [edge setValue:@YES forKey:@"hidden"];
                    KLOG(@"flou du haut d'iOS retiré");
                }
            } @catch (NSException *e) {
                KLOG(@"flou du haut : %@", e.reason);
            }
        });
    }];

    [center addObserverForName:UIApplicationWillResignActiveNotification object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification *note) {
        KaonaRequestPip(@"inactive");
    }];
}
