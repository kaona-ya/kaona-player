fn main() {
    // The iPhone widget's bridge (src/widget.rs) calls a Swift function of the
    // app target. The app links the static library and resolves it; the cdylib
    // Cargo also builds has no app around it, so that one symbol may stay
    // undefined there.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("ios") {
        println!("cargo:rustc-link-arg-cdylib=-Wl,-U,_kaona_widget_update");
        println!("cargo:rustc-link-arg-cdylib=-Wl,-U,_kaona_audio_command");
    }
    tauri_build::build()
}
