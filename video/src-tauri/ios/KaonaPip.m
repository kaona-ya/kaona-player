// Kaona Video (iOS) : image dans l'image automatique, comme Twitch.
// - session audio en « lecture » (le son et la vidéo continuent hors de l'appli) ;
// - quand on quitte l'appli pendant un film, la vidéo passe seule en image dans l'image.
// - la page reçoit les vraies marges de l'écran (heure, Dynamic Island) dans env(safe-area-inset-*).
// Source : src-tauri/ios/, recopié dans gen/apple par src-tauri/ios/apply-ios.py avant chaque build.
// Note : WebKit ne fait pas l'image dans l'image automatique depuis une vidéo dans la page ; elle vient
// du plein écran natif d'iOS (webkitEnterFullscreen, côté app.js).
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <AVFoundation/AVFoundation.h>
#include <stdio.h>

// Journal : console système, et fichier Documents/kaona-pip.log de l'appli
// (lisible depuis le Mac : devicectl device copy from --domain-type appDataContainer).
void KaonaLogLine(NSString *msg) {
    // Each address cut to its scheme, host and path (as kaonaShort, KaonaShared.swift).
    msg = [msg stringByReplacingOccurrencesOfString:@"://(?:[^\\s\"<>/?#\\\\]*@)?([^\\s\"<>?#]*)(?:[?#][^\\s\"<>]*)?"
                                         withString:@"://$1" options:NSRegularExpressionSearch range:NSMakeRange(0, msg.length)];
    NSLog(@"[KaonaPip] %@", msg);
    static NSDateFormatter *fmt;
    if (!fmt) { fmt = [NSDateFormatter new]; fmt.dateFormat = @"HH:mm:ss.SSS"; }
    NSString *line = [NSString stringWithFormat:@"%@ %@\n", [fmt stringFromDate:NSDate.date], msg];
    NSString *dir = NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES).firstObject;
    NSString *path = [dir stringByAppendingPathComponent:@"kaona-pip.log"];
    NSFileHandle *h = [NSFileHandle fileHandleForWritingAtPath:path];
    if (!h) { [line writeToFile:path atomically:NO encoding:NSUTF8StringEncoding error:nil]; return; }
    [h seekToEndOfFile];
    [h writeData:[line dataUsingEncoding:NSUTF8StringEncoding]];
    [h closeFile];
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

static void KaonaActivateAudio(void) {
    NSError *error = nil;
    AVAudioSession *session = [AVAudioSession sharedInstance];
    [session setCategory:AVAudioSessionCategoryPlayback mode:AVAudioSessionModeMoviePlayback options:0 error:&error];
    if (error) KLOG(@"categorie audio : %@", error);
    // Pas de setActive ici : WebKit active la session en lançant la vidéo, sans couper la musique d'une autre appli avant.
    KLOG(@"session audio : %@ / %@", session.category, session.mode);
}

// Décrit la vidéo puis, si elle joue, la passe en image dans l'image. Renvoie un texte pour le journal.
static NSString *const KaonaPipScript =
    @"(function(){"
     "var all=document.querySelectorAll('video');"
     "var v=Array.prototype.find.call(all,function(e){return !e.paused&&!e.ended&&e.videoWidth>0;});"
     "if(!v)return 'aucune video en lecture ('+all.length+' video)';"
     "var info='rs='+v.readyState+' mode='+v.webkitPresentationMode+' auto='+v.hasAttribute('autopictureinpicture')"
       "+' supporte='+(v.webkitSupportsPresentationMode?v.webkitSupportsPresentationMode('picture-in-picture'):'?');"
     "if(v.webkitPresentationMode==='picture-in-picture')return 'deja en PiP '+info;"
     // Plein écran natif : iOS passe seul en image dans l'image, ne pas s'en mêler.
     "if(v.webkitPresentationMode==='fullscreen')return 'plein ecran natif, PiP par iOS '+info;"
     "try{v.webkitSetPresentationMode('picture-in-picture');}catch(e){return 'erreur '+e+' '+info;}"
     "return 'demande PiP '+info;"
    "})()";

static void KaonaRequestPip(NSString *why) {
    WKWebView *webView = KaonaMainWebView();
    if (!webView) { KLOG(@"%@ : pas de WKWebView", why); return; }
    // Garder l'appli éveillée quelques secondes : sinon iOS la suspend avant que WebKit ait ouvert la fenêtre.
    UIApplication *app = UIApplication.sharedApplication;
    __block UIBackgroundTaskIdentifier task = [app beginBackgroundTaskWithName:@"KaonaPip" expirationHandler:^{
        [app endBackgroundTask:task];
        task = UIBackgroundTaskInvalid;
    }];
    [webView evaluateJavaScript:KaonaPipScript completionHandler:^(id result, NSError *error) {
        KLOG(@"%@ : %@%@", why, result ?: @"", error ? [NSString stringWithFormat:@" erreur %@", error] : @"");
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(3 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            if (task != UIBackgroundTaskInvalid) { [app endBackgroundTask:task]; task = UIBackgroundTaskInvalid; }
        });
    }];
}

__attribute__((constructor))
static void KaonaPipInstall(void) {
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;

    [center addObserverForName:UIApplicationDidFinishLaunchingNotification object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification *note) {
        KaonaActivateAudio();
        // Rendre la page inspectable depuis Safari sur le Mac (Développement > iPhone), pour le diagnostic.
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            WKWebView *webView = KaonaMainWebView();
            if (@available(iOS 16.4, *)) { webView.inspectable = YES; }
            KLOG(@"WKWebView %@, PiP permis=%d, inline=%d", webView ? @"trouvée" : @"absente",
                 webView.configuration.allowsPictureInPictureMediaPlayback,
                 webView.configuration.allowsInlineMediaPlayback);
            if (!webView) return;
            // Zone sûre : sans ajustement automatique du scrollView, WebKit passe les vraies marges
            // (heure, Dynamic Island, barre d'accueil) à env(safe-area-inset-*) de la page.
            KLOG(@"inset auto avant=%ld, marges sures haut=%.0f bas=%.0f",
                 (long)webView.scrollView.contentInsetAdjustmentBehavior,
                 webView.safeAreaInsets.top, webView.safeAreaInsets.bottom);
            webView.scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
            // iOS 26 : flou automatique sous l'heure et la Dynamic Island (« scroll edge effect »). Il débordait
            // sur le haut des titres ; la page dessine elle-même un fondu limité à cette zone (theme.css).
            @try {
                id edge = [webView.scrollView valueForKey:@"topEdgeEffect"];
                if (edge) {
                    [edge setValue:@YES forKey:@"hidden"];
                    KLOG(@"flou du haut d'iOS retiré");
                }
            } @catch (NSException *e) {
                KLOG(@"flou du haut : %@", e.reason);
            }
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
                [webView evaluateJavaScript:
                    @"(function(){var d=document.createElement('div');"
                     "d.style.cssText='position:fixed;top:0;left:0;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);visibility:hidden';"
                     "document.body.appendChild(d);var s=getComputedStyle(d);var r='env haut='+s.paddingTop+' bas='+s.paddingBottom"
                     "+' --safe-top='+getComputedStyle(document.documentElement).getPropertyValue('--safe-top');d.remove();return r;})()"
                          completionHandler:^(id result, NSError *error) {
                    KLOG(@"%@%@", result ?: @"", error ? @" (erreur)" : @"");
                }];
            });
        });
    }];

    // Balayage vers le haut, autre appli : l'appli devient inactive juste avant de passer en arrière-plan.
    // evaluateJavaScript compte comme un geste de l'utilisateur, ce que demande WebKit pour l'image dans l'image.
    [center addObserverForName:UIApplicationWillResignActiveNotification object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification *note) {
        KaonaRequestPip(@"inactive");
    }];
    [center addObserverForName:UIApplicationDidEnterBackgroundNotification object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification *note) {
        KLOG(@"arriere-plan");
        [KaonaMainWebView() evaluateJavaScript:
            @"(function(){var v=document.querySelector('video');return v?('pause='+v.paused+' mode='+v.webkitPresentationMode):'pas de video';})()"
                             completionHandler:^(id result, NSError *error) {
            KLOG(@"etat en arriere-plan : %@%@", result ?: @"", error ? @" (erreur)" : @"");
        }];
    }];
    [center addObserverForName:UIApplicationDidBecomeActiveNotification object:nil queue:NSOperationQueue.mainQueue
                    usingBlock:^(NSNotification *note) {
        AVAudioSession *session = [AVAudioSession sharedInstance];
        KLOG(@"active, session audio %@", session.category);
    }];
}
