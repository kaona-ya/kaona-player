//! Which file the Linux media server (local_media.rs, `/f/<path>`) may send.
//! Pure, so that it is tested on any desktop
//! (`cargo test`); local_media.rs gives it the asset scope (media_scope.rs).
//!
//! Before, any absolute path with a song or picture extension was served:
//! every photo and video of the home folder, `..` and links included, to
//! whoever had the server's token. Now the same rule as `asset:`: a file the
//! app opened to the page (the library's folders, the covers it writes, a
//! file picked or dropped), or one of its offline files whatever its
//! extension.

use std::path::{Component, Path};

/// `scope_allows` is Tauri's asset scope (it resolves links and `..` itself
/// before comparing); `offline` says whether the path is one of Kaona's
/// offline files.
pub fn may_serve(path: &Path, media: bool, offline: bool, scope_allows: impl Fn(&Path) -> bool) -> bool {
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir)) {
        return false;
    }
    offline || (media && scope_allows(path))
}

#[cfg(test)]
mod tests {
    use super::may_serve;
    use std::path::{Path, PathBuf};

    fn root() -> PathBuf {
        if cfg!(windows) { PathBuf::from(r"C:\music") } else { PathBuf::from("/home/l/music") }
    }

    fn scope(p: &Path) -> bool {
        p.starts_with(root())
    }

    #[test]
    fn library_files_only() {
        let song = root().join("a").join("b.flac");
        assert!(may_serve(&song, true, false, scope));
        let photo = if cfg!(windows) { PathBuf::from(r"C:\Users\l\Pictures\x.jpg") } else { PathBuf::from("/home/l/Pictures/x.jpg") };
        assert!(!may_serve(&photo, true, false, scope), "a picture outside the library");
        assert!(!may_serve(&root().join("notes.txt"), false, false, scope), "not a song nor a picture");
    }

    #[test]
    fn no_way_out() {
        let up = root().join("..").join("..").join("secret.jpg");
        assert!(!may_serve(&up, true, false, scope), "..");
        assert!(!may_serve(Path::new("music/a.flac"), true, false, |_| true), "relative");
    }

    #[test]
    fn offline_files_whatever_their_extension() {
        let f = root().join("offline").join("x.bin");
        assert!(may_serve(&f, false, true, |_| false));
        assert!(!may_serve(&root().join("..").join("x.bin"), false, true, |_| true));
    }
}
