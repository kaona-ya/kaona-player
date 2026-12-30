//! Kaolu Player's name on the Rust side, written here and nowhere else (the page's: player/brand.js;
//! scripts/check-brand.mjs compares the two, and the names Tauri's, Xcode's and Android's files need as text).
//! The former names are what an installed copy may have left behind: its program, its folder, its shortcuts, its
//! startup entries, its desktop entry, its links.

/// The name a person reads.
pub const PLAYER: &str = "Kaolu Player";
/// The program (mainBinaryName in tauri.player.*.conf.json), without its extension.
pub const PROGRAM: &str = "kaolu-player";
/// The desktop entry of the .deb: Tauri names it after productName.
pub const DESKTOP_ID: &str = "Kaolu Player.desktop";
/// The name and the program of each former name, the latest first.
pub const FORMER: [(&str, &str); 2] = [("Kao Player", "kao-player"), ("Kaona Player", "kaona-player")];
/// The schemes of the app's links on a computer: its own, then the older ones, which links already sent still use.
pub const SCHEMES: [&str; 3] = ["kaoluplayer://", "kaoplayer://", "kaona://"];

/// Kaolu Player's program, by its name in lower case without its extension: today's or a former one.
pub fn is_player_program(stem: &str) -> bool {
    stem == PROGRAM || FORMER.iter().any(|(_, program)| *program == stem)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_program_under_each_name() {
        for stem in ["kaolu-player", "kao-player", "kaona-player"] {
            assert!(is_player_program(stem), "{stem}");
        }
        for stem in ["kaona-app", "kaona-video", "kaolu", "kaolu-voice"] {
            assert!(!is_player_program(stem), "{stem}");
        }
    }

    #[test]
    fn one_name() {
        assert_eq!(DESKTOP_ID, format!("{PLAYER}.desktop"));
        assert_eq!(PROGRAM, PLAYER.to_lowercase().replace(' ', "-"));
        for (name, program) in FORMER {
            assert_eq!(program, name.to_lowercase().replace(' ', "-"));
        }
    }
}
