// AfmWeakLink.m — makes FoundationModels a WEAK dependency of the app binary.
//
// The app is signed against the iOS 26 SDK (Euterpe has Xcode 26 beta) while
// devices may run newer/older runtimes whose FoundationModels exports differ
// (e.g. iOS 27.2 removed `LanguageModelSession.Guardrails.default`). A strong
// dependency makes dyld refuse LAUNCH (SIGABRT "Symbol missing") — a weak one
// lets the app boot, and LocalBrain.swift probes symbols via dlsym before
// touching any API, degrading to a clean availability reason instead.
#import <Foundation/Foundation.h>

#if defined(__APPLE__) && defined(__MACH__)
__asm__(".linker_option \"-weak_framework\",\"FoundationModels\"");
#endif

// Log the probe verdict at every launch (visible through
// `devicectl device process launch --console`) so drift is diagnosable
// without tapping anything.
__attribute__((constructor)) static void LooiAfmProbeAtLaunch(void) {
    extern int looi_afm_is_available(void);
    extern char *looi_afm_availability_reason(void);
    int available = looi_afm_is_available();
    char *reason = looi_afm_availability_reason();
    NSLog(@"Nyxie AFM bridge: available=%d reason=%s", available, reason ? reason : "nil");
    if (reason != NULL) {
        extern void looi_afm_free_string(char *);
        looi_afm_free_string(reason);
    }
}
