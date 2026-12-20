# Nyxie v1.0.0 (branch notes)

Fork of Super LOOI rebranded and extended as **Nyxie** — Legion's embodied iPhone assistant
(dock robot + phone runtime, on-device voice brain).

This branch (`nyxie-v1.0.0`, based on upstream `4c8abf4`) adds:

1. **English-only sweep** — tree-wide localisation of prompts, tool schemas, personas,
   error strings and BLE copy; bilingual ternaries collapsed; functional CJK matchers
   and the inert Chinese voice parser quarantined by design.
2. **Exercise coach** (`runtime/nyxie-workout.ts`, `start_workout` tool) — five timed
   routines with spoken countdown cues, dock demos (head pitch/sweep, fill-light pulses),
   haptic transitions, JSONL workout ledger and pedometer-backed weekly summaries.
3. **iPhone senses** — new native bridges:
   - `LocationHost` (CoreLocation): permission flow, one-shot + continuous fixes, cached last-fix.
   - `WellnessHost` (CoreMotion + UIKit haptics): pedometer since/range/days, eight haptic patterns.
   - Exposed to the voice runtime via the `nyxie_senses` tool (where_am_i / steps / vibrate).
4. **Modes & games** (`runtime/nyxie-modes.ts`, `set_nyxie_mode` / `play_nyxie_game`) —
   embodied/cognitive mode switching with ambient-context injection.
5. **Siri door** — `nyxie://` URL scheme declared in nsh.json `schemes`.

All bridges follow the existing `CalendarHost` pattern (Rust `#[class]` host + `cc`-built
ObjC exports + `callSync/callAsync` adapters). Android/desktop report `unavailable` fallbacks.
