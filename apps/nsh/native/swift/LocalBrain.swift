// LocalBrain.swift — Apple Foundation Models bridge for the Nyxie runtime.
//
// The app is built by cargo + cc (no Swift in the pipeline), so build.rs
// compiles this file separately (xcrun swiftc -emit-library -static) into
// libafm_bridge.a. It exports plain C entrypoints via @_cdecl which the Rust
// side declares as extern "C" — Swift types never cross the FFI boundary.
//
// Decisions (Legion 2026-12-20): Apple Foundation Models as the reflex brain
// "for now, since it is there already" — zero download, system-managed memory,
// A17 Pro supported on iOS 26+ (device runs iOS 27.2).

import Foundation
import FoundationModels

private func afmDup(_ string: String) -> UnsafeMutablePointer<CChar> {
    return strdup(string)
}

// Session kept as Any? so the global itself needs no availability gate.
private var sharedSession: Any?
private let boxLock = NSLock()

@available(iOS 26.0, *)
private func currentSession(instructions: String) -> LanguageModelSession {
    boxLock.lock()
    defer { boxLock.unlock() }
    if let existing = sharedSession as? LanguageModelSession { return existing }
    let session = LanguageModelSession(instructions: "\(instructions)")
    sharedSession = session
    return session
}

private func afmSystemAvailable() -> Bool {
    guard #available(iOS 26.0, *) else { return false }
    switch SystemLanguageModel.default.availability {
    case .available: return true
    default: return false
    }
}

@_cdecl("looi_afm_is_available")
public func looi_afm_is_available() -> Int32 {
    return afmSystemAvailable() ? 1 : 0
}

@_cdecl("looi_afm_availability_reason")
public func looi_afm_availability_reason() -> UnsafeMutablePointer<CChar>? {
    guard #available(iOS 26.0, *) else {
        return afmDup("ERR_AFM_OS: Foundation Models requires iOS 26 or newer")
    }
    if afmSystemAvailable() { return afmDup("available") }
    return afmDup(String(describing: SystemLanguageModel.default.availability))
}

// Blocking ask: prompt + (first-turn only) instructions, returns reply text.
// error_out receives a strdup'd message on failure (Rust frees via looi_afm_free_string).
@_cdecl("looi_afm_ask")
public func looi_afm_ask(
    _ prompt: UnsafePointer<CChar>,
    _ instructions: UnsafePointer<CChar>,
    _ errorOut: UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>
) -> UnsafeMutablePointer<CChar>? {
    guard #available(iOS 26.0, *) else {
        errorOut.pointee = afmDup("ERR_AFM_OS: Foundation Models requires iOS 26 or newer")
        return nil
    }
    guard afmSystemAvailable() else {
        errorOut.pointee = afmDup("ERR_AFM_UNAVAILABLE: Apple Intelligence model not ready on this device")
        return nil
    }
    let promptText = String(cString: prompt)
    let instructionsText = String(cString: instructions)
    let session = currentSession(instructions: instructionsText)
    let semaphore = DispatchSemaphore(value: 0)
    var replyText: String?
    var errorText: String?
    Task {
        do {
            let response = try await session.respond(to: promptText)
            replyText = String(describing: response.content)
        } catch {
            errorText = "ERR_AFM_RESPOND: \(error.localizedDescription)"
        }
        semaphore.signal()
    }
    if semaphore.wait(timeout: .now() + 120) == .timedOut {
        errorOut.pointee = afmDup("ERR_AFM_TIMEOUT: model did not answer within 120s")
        return nil
    }
    if let errorText {
        errorOut.pointee = afmDup(errorText)
        return nil
    }
    return afmDup(replyText ?? "")
}

// Drop the transcript (new conversation).
@_cdecl("looi_afm_reset")
public func looi_afm_reset() {
    boxLock.lock()
    sharedSession = nil
    boxLock.unlock()
}

@_cdecl("looi_afm_free_string")
public func looi_afm_free_string(_ ptr: UnsafeMutablePointer<CChar>?) {
    free(ptr)
}
