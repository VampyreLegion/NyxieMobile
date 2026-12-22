use std::{env, fs, path::PathBuf};

fn main() {
    println!("cargo:rerun-if-env-changed=LOOI_BUNDLED_PLUGIN_SOURCE");
    let bundled_source = match env::var_os("LOOI_BUNDLED_PLUGIN_SOURCE") {
        Some(path) => {
            let path = PathBuf::from(path);
            println!("cargo:rerun-if-changed={}", path.display());
            fs::read_to_string(path).expect("Read bundled development plugins")
        }
        None => String::from(
            "fn bundled_development_catalog() -> Option<&'static str> { None }
             fn bundled_development_file(_: &str) -> Option<&'static [u8]> { None }",
        ),
    };
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("development-plugins.rs"),
        bundled_source,
    )
    .expect("Generate development plugin bindings");

    println!("cargo:rerun-if-env-changed=LOOI_RUNTIME_WORKER_BUNDLE");
    println!("cargo:rerun-if-env-changed=LOOI_RUNTIME_WORKER_PATH");
    println!("cargo:rerun-if-changed=generated/looi-runtime-worker.js");
    println!("cargo:rerun-if-changed=generated/looi-runtime-worker.dev.js");
    let worker_bundle_path = env::var_os("LOOI_RUNTIME_WORKER_BUNDLE")
        .map(PathBuf::from)
        .filter(|p| p.is_file())
        .or_else(|| {
            let prod = PathBuf::from("generated/looi-runtime-worker.js");
            prod.is_file().then_some(prod)
        });
    let dev_worker_path_rs = match env::var_os("LOOI_RUNTIME_WORKER_PATH") {
        Some(path) if !path.is_empty() => {
            let p = PathBuf::from(path);
            let canonical = fs::canonicalize(&p).unwrap_or(p);
            let escaped = canonical
                .to_string_lossy()
                .replace('\\', "\\\\")
                .replace('"', "\\\"");
            format!(
                "pub(crate) fn bundled_dev_worker_path() -> Option<&'static str> {{ Some(\"{escaped}\") }}\n"
            )
        }
        _ => String::from(
            "pub(crate) fn bundled_dev_worker_path() -> Option<&'static str> { None }\n",
        ),
    };
    let mut worker_rs = match worker_bundle_path {
        Some(path) => {
            let canonical = fs::canonicalize(&path).unwrap_or(path);
            let escaped = canonical
                .to_string_lossy()
                .replace('\\', "\\\\")
                .replace('"', "\\\"");
            format!(
                "pub(crate) fn bundled_runtime_worker_source() -> Option<&'static str> {{ Some(include_str!(\"{escaped}\")) }}\n"
            )
        }
        None => String::from(
            "pub(crate) fn bundled_runtime_worker_source() -> Option<&'static str> { None }\n",
        ),
    };
    worker_rs.push_str(&dev_worker_path_rs);
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("runtime-worker-bundle.rs"),
        worker_rs,
    )
    .expect("Generate runtime worker bundle binding");

    println!("cargo:rerun-if-changed=assets/fastpath/model.slfp");
    let fastpath_model_path = PathBuf::from("assets/fastpath/model.slfp");
    let fastpath_rs = if fastpath_model_path.is_file() {
        let canonical = fs::canonicalize(&fastpath_model_path).unwrap_or(fastpath_model_path);
        let escaped = canonical
            .to_string_lossy()
            .replace('\\', "\\\\")
            .replace('"', "\\\"");
        format!(
            "pub(crate) fn bundled_fastpath_model() -> Option<&'static [u8]> {{ Some(include_bytes!(\"{escaped}\")) }}\n"
        )
    } else {
        String::from("pub(crate) fn bundled_fastpath_model() -> Option<&'static [u8]> { None }\n")
    };
    fs::write(
        PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("fastpath-model-bundle.rs"),
        fastpath_rs,
    )
    .expect("Generate fastpath model bundle binding");

    println!("cargo:rerun-if-env-changed=LOOI_SHERPA_CACHE_DIR");
    let target = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target != "ios" && target != "android" {
        return;
    }
    let cache = PathBuf::from(
        env::var("LOOI_SHERPA_CACHE_DIR").expect("Prepare sherpa-onnx before mobile build"),
    );
    let model = cache.join("model/sherpa-onnx-kws-zipformer-zh-en-3M-2025-12-20");
    for name in [
        "encoder-epoch-13-avg-2-chunk-16-left-64.int8.onnx",
        "decoder-epoch-13-avg-2-chunk-16-left-64.onnx",
        "joiner-epoch-13-avg-2-chunk-16-left-64.int8.onnx",
        "tokens.txt",
    ] {
        let path = model.join(name);
        assert!(path.is_file(), "Missing KWS model: {}", path.display());
        println!("cargo:rerun-if-changed={}", path.display());
    }
    println!("cargo:rustc-env=LOOI_KWS_MODEL_DIR={}", model.display());
    let gate = cache.join("gate");
    let silero_vad = gate.join("silero_vad.onnx");
    let smart_turn = gate.join("smart-turn-v3.2-cpu.onnx");
    assert!(
        silero_vad.is_file(),
        "Missing Silero VAD model: {}",
        silero_vad.display()
    );
    assert!(
        smart_turn.is_file(),
        "Missing Smart-Turn model: {}",
        smart_turn.display()
    );
    println!("cargo:rerun-if-changed={}", silero_vad.display());
    println!("cargo:rerun-if-changed={}", smart_turn.display());
    println!(
        "cargo:rustc-env=LOOI_SILERO_VAD_PATH={}",
        silero_vad.display()
    );
    println!(
        "cargo:rustc-env=LOOI_SMART_TURN_PATH={}",
        smart_turn.display()
    );
    if target == "ios" {
        // iOS 26 beta SDKs resolve <UIUtilities/UIDefines.h> from UIKitDefines.h via the
        // SDK's SubFrameworks directory; Xcode adds it implicitly, raw clang does not.
        let ui_utilities_flags: Vec<String> = std::process::Command::new("xcrun")
            .args(["--sdk", "iphoneos", "--show-sdk-path"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned())
            .filter(|sdk| {
                std::path::Path::new(sdk)
                    .join("System/Library/SubFrameworks/UIUtilities.framework")
                    .exists()
            })
            .map(|sdk| {
                vec![
                    "-iframework".to_owned(),
                    format!("{sdk}/System/Library/SubFrameworks"),
                ]
            })
            .unwrap_or_default();
        println!("cargo:rerun-if-changed=native/ios/CameraMedia.m");
        println!("cargo:rerun-if-changed=native/ios/DeviceCamera.m");
        println!("cargo:rerun-if-changed=native/ios/WebImageView.m");
        println!("cargo:rerun-if-changed=native/ios/DeviceMotion.m");
        println!("cargo:rerun-if-changed=native/ios/ScheduleNative.m");
        println!("cargo:rerun-if-changed=native/ios/CalendarNative.m");
        println!("cargo:rerun-if-changed=native/ios/LaunchNative.m");
        println!("cargo:rerun-if-changed=native/ios/LocationNative.m");
        println!("cargo:rerun-if-changed=native/ios/WellnessNative.m");
        println!("cargo:rerun-if-changed=native/ios/VisionSenseNative.m");
        println!("cargo:rerun-if-changed=native/ios/SystemTts.m");
        println!("cargo:rerun-if-changed=native/ios/AppUpdateNative.m");
        println!("cargo:rerun-if-changed=native/ios/WakeAudioIos.m");
        cc::Build::new()
            .file("native/ios/CameraMedia.m")
            .file("native/ios/DeviceCamera.m")
            .file("native/ios/WebImageView.m")
            .file("native/ios/DeviceMotion.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .flags(ui_utilities_flags.iter().map(String::as_str))
            .compile("looi_camera_media");
        cc::Build::new()
            .file("native/ios/ScheduleNative.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .flags(ui_utilities_flags.iter().map(String::as_str))
            .compile("looi_schedule_native");
        cc::Build::new()
            .file("native/ios/CalendarNative.m")
            .file("native/ios/LaunchNative.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .flags(ui_utilities_flags.iter().map(String::as_str))
            .file("native/ios/AfmWeakLink.m")
            .compile("looi_calendar_native");
        // Apple Foundation Models bridge: build the Swift shim as a static
        // library (plain C entrypoints, see native/swift/LocalBrain.swift) and
        // link it with the ABI-stable Swift runtime shipped by iOS.
        println!("cargo:rerun-if-changed=native/swift/LocalBrain.swift");
        let afm_sdk_path = String::from_utf8_lossy(
            &std::process::Command::new("xcrun")
                .args(["--sdk", "iphoneos", "--show-sdk-path"])
                .output()
                .expect("xcrun --sdk iphoneos --show-sdk-path")
                .stdout,
        )
        .trim()
        .to_owned();
        let afm_out_dir = std::env::var("OUT_DIR").expect("OUT_DIR");
        let afm_status = std::process::Command::new("xcrun")
            .args([
                "--sdk",
                "iphoneos",
                "swiftc",
                "-target",
                "arm64-apple-ios26.0",
                "-O",
                "-parse-as-library",
                "-emit-library",
                "-static",
                "-o",
                &format!("{afm_out_dir}/libafm_bridge.a"),
                "native/swift/LocalBrain.swift",
            ])
            .status()
            .expect("swiftc native/swift/LocalBrain.swift");
        assert!(
            afm_status.success(),
            "swiftc failed to build libafm_bridge.a"
        );
        println!("cargo:rustc-link-search=native={afm_out_dir}");
        println!("cargo:rustc-link-lib=static=afm_bridge");
        // Qwen3 GGUF engine (Stage 1): llama.cpp framework prebuilt on Euterpe;
        // C bridge compiles here. Override path with LLAMA_XCFRAMEWORK env.
        println!("cargo:rerun-if-changed=native/ios/LlamaBridge.c");
        // llama.cpp STATIC libs from the iphoneos-arm64 cmake build (Euterpe).
        // Override root with LLAMA_STATIC_DIR. Static link = no dylib embedding.
        let llama_root = std::env::var("LLAMA_STATIC_DIR")
            .unwrap_or_else(|_| "/Users/stevepetry/llama.cpp".to_string());
        let llama_lib_dirs: &[&str] = &[
            &format!("{llama_root}/build-ios-device/src/Release-iphoneos"),
            &format!("{llama_root}/build-ios-device/tools/mtmd/Release-iphoneos"),
            &format!("{llama_root}/build-ios-device/ggml/src/Release-iphoneos"),
            &format!("{llama_root}/build-ios-device/ggml/src/ggml-metal/Release-iphoneos"),
            &format!("{llama_root}/build-ios-device/ggml/src/ggml-blas/Release-iphoneos"),
            &format!("{llama_root}/build-ios-device/vendor/hash/Release-iphoneos"),
            &format!("{llama_root}/build-ios-device/vendor/wuffs/Release-iphoneos"),
        ];
        cc::Build::new()
            .file("native/ios/LlamaBridge.c")
            .include(format!("{llama_root}/include"))
            .include(format!("{llama_root}/ggml/include"))
            .compile("looi_llama_bridge");
        for dir in llama_lib_dirs {
            println!("cargo:rustc-link-search=native={dir}");
        }
        // order: consumers before providers
        for lib in [
            "llama",
            "mtmd",
            "ggml",
            "ggml-blas",
            "ggml-metal",
            "ggml-cpu",
            "ggml-base",
            "vendor-hash",
            "vendor-wuffs",
        ] {
            println!("cargo:rustc-link-lib=static={lib}");
        }
        println!("cargo:rustc-link-lib=c++");
        println!("cargo:rustc-link-lib=framework=Metal");
        println!("cargo:rustc-link-lib=framework=MetalKit");
        println!("cargo:rustc-link-lib=framework=Accelerate");
        println!("cargo:rustc-link-lib=framework=CoreGraphics");
        println!("cargo:rustc-link-lib=framework=CoreVideo");
        println!("cargo:rustc-link-lib=framework=CoreMedia");
        // FoundationModels itself is auto-linked (weakly) by the Swift object's
        // linker pragmas — do NOT force -framework here or iOS < 26 cannot launch.
        // The shim targets iOS 26 natively: Xcode 26's SDK ships no
        // swiftCompatibility56 back-deployment dylibs, and the only deployment
        // target that matters (Legion's phone) runs iOS 27.2.
        // Swift 6 toolchains emit back-deployment force-loads against versioned
        // compatibility dylibs living in $(SDK)/usr/lib/swift-5.x subdirectories.
        if !afm_sdk_path.is_empty() {
            println!("cargo:rustc-link-search=native={afm_sdk_path}/usr/lib/swift");
            for compat in [
                "swift-5.1",
                "swift-5.2",
                "swift-5.3",
                "swift-5.4",
                "swift-5.5",
                "swift-5.6",
                "swift-5.7",
                "swift-5.8",
                "swift-5.9",
                "swift-6.0",
            ] {
                let dir = format!("{afm_sdk_path}/usr/lib/{compat}");
                if std::path::Path::new(&dir).exists() {
                    println!("cargo:rustc-link-search=native={dir}");
                }
            }
        }
        cc::Build::new()
            .file("native/ios/LocationNative.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .flags(ui_utilities_flags.iter().map(String::as_str))
            .compile("looi_location_native");
        cc::Build::new()
            .file("native/ios/WellnessNative.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .flags(ui_utilities_flags.iter().map(String::as_str))
            .compile("looi_wellness_native");
        cc::Build::new()
            .file("native/ios/VisionSenseNative.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .flags(ui_utilities_flags.iter().map(String::as_str))
            .compile("looi_vision_sense_native");
        cc::Build::new()
            .file("native/ios/SystemTts.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .flags(ui_utilities_flags.iter().map(String::as_str))
            .compile("looi_system_tts");
        cc::Build::new()
            .file("native/ios/WakeAudioIos.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .flags(ui_utilities_flags.iter().map(String::as_str))
            .compile("looi_wake_audio");
        cc::Build::new()
            .file("native/ios/AppUpdateNative.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .flags(ui_utilities_flags.iter().map(String::as_str))
            .compile("looi_app_update_native");
        for framework in [
            "Vision",
            "UIKit",
            "AVFoundation",
            "VideoToolbox",
            "CoreMedia",
            "CoreVideo",
            "CoreGraphics",
            "CoreMotion",
            "CoreLocation",
            "QuartzCore",
            "ImageIO",
            "UserNotifications",
            "EventKit",
        ] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
        let triple = env::var("TARGET").unwrap_or_default();
        let simulator = env::var("CARGO_CFG_TARGET_ABI").unwrap_or_default() == "sim"
            || triple.contains("-sim")
            || triple == "x86_64-apple-ios";
        if env::var("CARGO_CFG_TARGET_ARCH").unwrap_or_default() == "aarch64" {
            let linux = PathBuf::from(
                env::var("LOOI_LINUX_CACHE_DIR").expect("Prepare Linux Shell before mobile build"),
            );
            let ish = linux.join("openminis/deps/ish");
            let build = ish.join(if simulator {
                "build-ios-sim"
            } else {
                "build-ios"
            });
            println!("cargo:rerun-if-env-changed=LOOI_LINUX_CACHE_DIR");
            println!("cargo:rerun-if-changed=native/linux/ish_host.m");
            for library in ["ish", "ish_emu", "fakefs"] {
                println!(
                    "cargo:rerun-if-changed={}",
                    build.join(format!("lib{library}.a")).display()
                );
                println!("cargo:rustc-link-search=native={}", build.display());
                println!("cargo:rustc-link-lib=static={library}");
            }
            cc::Build::new()
                .file("native/linux/ish_host.m")
                .include(&ish)
                .include(&build)
                .define("ISH_INTERNAL", "1")
                .define("GUEST_ARM64", "1")
                .define("ENGINE_ASBESTOS", "1")
                .define("ISH_JIT", "1")
                .define("ISH_JIT_NO_EMIT", "1")
                .flag("-fblocks")
                .flag("-fobjc-arc")
                .compile("looi_ish_host");
        }
        // ONNX's device archive references compiler-rt's stack probe.
        let clang = std::process::Command::new("xcrun")
            .args([
                "--sdk",
                if simulator {
                    "iphonesimulator"
                } else {
                    "iphoneos"
                },
                "clang",
                "--print-resource-dir",
            ])
            .output()
            .expect("Xcode clang resource directory");
        let resources = PathBuf::from(String::from_utf8(clang.stdout).unwrap().trim());
        let runtime = if simulator {
            "clang_rt.iossim"
        } else {
            "clang_rt.ios"
        };
        let output = PathBuf::from(env::var("OUT_DIR").unwrap());
        let arch = env::var("CARGO_CFG_TARGET_ARCH").unwrap();
        let arch = if arch == "aarch64" { "arm64" } else { &arch };
        let status = std::process::Command::new("xcrun")
            .args(["lipo", "-thin", arch])
            .arg(resources.join(format!("lib/darwin/lib{runtime}.a")))
            .arg("-output")
            .arg(output.join(format!("lib{runtime}.a")))
            .status()
            .unwrap();
        assert!(status.success(), "Cannot thin Clang builtins");
        println!("cargo:rustc-link-search=native={}", output.display());
        println!("cargo:rustc-link-lib=static={runtime}");
        let arch = env::var("CARGO_CFG_TARGET_ARCH").unwrap_or_default();
        let derived = cache.join("ios/derived").join(if simulator {
            format!("{}-sim", if arch == "x86_64" { "x86_64" } else { "arm64" })
        } else {
            "arm64-device-thin".to_string()
        });
        println!("cargo:rustc-link-search=native={}", derived.display());
        println!("cargo:rustc-link-lib=static=sherpa-onnx");
        println!("cargo:rustc-link-lib=static=onnxruntime");
        println!("cargo:rustc-link-lib=c++");
        println!("cargo:rustc-link-lib=framework=Foundation");
        println!("cargo:rustc-link-lib=framework=Accelerate");
        println!("cargo:rustc-link-lib=framework=CoreML");
    } else {
        let abi = match env::var("CARGO_CFG_TARGET_ARCH")
            .unwrap_or_default()
            .as_str()
        {
            "aarch64" => "arm64-v8a",
            "arm" => "armeabi-v7a",
            "x86_64" => "x86_64",
            _ => panic!("Unsupported Android architecture"),
        };
        println!(
            "cargo:rustc-link-search=native={}",
            cache.join("android/jniLibs").join(abi).display()
        );
        println!("cargo:rustc-link-lib=dylib=sherpa-onnx-c-api");
        println!("cargo:rustc-link-lib=dylib=onnxruntime");

        // Qwen3 GGUF engine on Android: llama.cpp STATIC libs from the NDK
        // (arm64-v8a + Vulkan) cmake build. Override root with LLAMA_STATIC_DIR.
        println!("cargo:rerun-if-env-changed=NSH_ANDROID_NO_LLAMA");
        println!("cargo:rerun-if-env-changed=NSH_ANDROID_NO_SHADERC");
        println!("cargo:rerun-if-env-changed=NSH_ANDROID_NO_OMP");
        println!("cargo:rerun-if-env-changed=NSH_ANDROID_NO_CXXRT");
        let no_llama = env::var("NSH_ANDROID_NO_LLAMA").is_ok();
        if !no_llama {
        println!("cargo:rerun-if-changed=native/ios/LlamaBridge.c");
        let llama_root = env::var("LLAMA_STATIC_DIR")
            .unwrap_or_else(|_| format!("{}/llama.cpp", env::var("HOME").unwrap_or_default()));
        let abuild = format!("{llama_root}/build-android-arm64");
        cc::Build::new()
            .file("native/ios/LlamaBridge.c")
            .include(format!("{llama_root}/include"))
            .include(format!("{llama_root}/ggml/include"))
            .compile("looi_llama_bridge");
        for dir in [
            format!("{abuild}/src"),
            format!("{abuild}/tools/mtmd"),
            format!("{abuild}/ggml/src"),
            format!("{abuild}/ggml/src/ggml-vulkan"),
            format!("{abuild}/vendor/hash"),
            format!("{abuild}/vendor/wuffs"),
        ] {
            println!("cargo:rustc-link-search=native={dir}");
        }
        if env::var("NSH_ANDROID_NO_SHADERC").is_err() {
            // ggml-vulkan runtime GLSL->SPIRV compiler (vk-shaderc superbuild)
            println!(
                "cargo:rustc-link-search=native={abuild}/vk-shaderc/lib/Release"
            );
        }
        // order: consumers before providers
        let mut libs: Vec<&str> = vec![
            "llama",
            "mtmd",
            "ggml",
            "ggml-vulkan",
            "ggml-cpu",
            "ggml-base",
            "vendor-hash",
            "vendor-wuffs",
        ];
        if env::var("NSH_ANDROID_NO_SHADERC").is_err() {
            // Runtime GLSL->SPIRV compiler required by ggml-vulkan at load.
            libs.push("shaderc_combined");
        }
        for lib in libs {
            println!("cargo:rustc-link-lib=static={lib}");
        }
        }
        // The llama.cpp archives are C++; Rust's C linker pass does not add a
        // C++ runtime on its own (iOS got `c++` above, Android had none) —
        // without these, libnsh.so dlopens with `cannot locate symbol
        // _ZTISt9exception` on device. NDK pairs libc++_static with c++abi.
        // The archives live in the NDK sysroot lib dir, which the C driver
        // does not search by default — publish it explicitly.
        if let Ok(ndk) = env::var("ANDROID_NDK_HOME") {
            let sysroot_lib = format!(
                "{ndk}/toolchains/llvm/prebuilt/linux-x86_64/sysroot/usr/lib/aarch64-linux-android"
            );
            let omp_dir = format!("{ndk}/toolchains/llvm/prebuilt/linux-x86_64/lib/clang/18/lib/linux/aarch64");
            // Stage ONLY the archives we need in a private dir. Adding the
            // sysroot lib dir directly makes the linker pull bionic's static
            // libc.a: its getauxval gets embedded, and compiler-builtins'
            // init_have_lse_atomics constructor then NULL-derefs the (absent)
            // static __get_thread() TLS — SIGSEGV at dlopen on device.
            let out_dir = env::var("OUT_DIR").unwrap_or_default();
            let staged = format!("{out_dir}/ndk-static");
            let _ = std::fs::remove_dir_all(&staged);
            let _ = std::fs::create_dir_all(&staged);
            for (dir, name) in [
                (&sysroot_lib, "libc++_static.a"),
                (&sysroot_lib, "libc++abi.a"),
                (&omp_dir, "libomp.a"),
            ] {
                if std::path::Path::new(&format!("{dir}/{name}")).exists() {
                    let _ = std::fs::copy(
                        format!("{dir}/{name}"),
                        format!("{staged}/{name}"),
                    );
                }
            }
            println!("cargo:rustc-link-search=native={staged}");
            if std::path::Path::new(&format!("{sysroot_lib}/libc++_static.a")).exists() {
                if env::var("NSH_ANDROID_NO_CXXRT").is_err() {
                    println!("cargo:rustc-link-lib=static=c++_static");
                    println!("cargo:rustc-link-lib=static=c++abi");
                }
            }
            // ggml-cpu on Android is OpenMP-knitted: provide clang's static libomp,
            // else dlopen fails on `__kmpc_global_thread_num`.
            if std::path::Path::new(&format!("{omp_dir}/libomp.a")).exists() {
                if env::var("NSH_ANDROID_NO_OMP").is_err() {
                    println!("cargo:rustc-link-lib=static=omp");
                }
            }
        }
        println!("cargo:rustc-link-lib=dylib=vulkan");
        println!("cargo:rustc-link-lib=dylib=log");
    }
}
