//! What the app's own logs (audio.log, update.log, the Linux terminal) show of an address: its scheme, host and
//! path, nothing else.

/// `text` with each address cut to scheme, host and path: no query, no fragment, no `user:password@`.
/// An address ends at a blank, a double quote or an angle bracket.
pub(crate) fn short(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("://") {
        let (before, from) = rest.split_at(at + 3);
        out.push_str(before);
        let end = from.find(|c: char| c.is_whitespace() || matches!(c, '"' | '<' | '>')).unwrap_or(from.len());
        let (address, after) = from.split_at(end);
        let shown = address.split(['?', '#']).next().unwrap_or("");
        let host_end = shown.find(['/', '\\']).unwrap_or(shown.len());
        let host = shown[..host_end].rsplit('@').next().unwrap_or("");
        out.push_str(host);
        out.push_str(&shown[host_end..]);
        rest = after;
    }
    out.push_str(rest);
    out
}

/// The logs already in `dir` with their addresses cut too; every line stays, and a log with nothing to cut is not
/// written. At launch, before anything writes there.
pub(crate) fn shorten_files(dir: &std::path::Path) {
    for name in ["audio.log", "update.log"] {
        let path = dir.join(name);
        let Ok(bytes) = std::fs::read(&path) else { continue };
        let text = String::from_utf8_lossy(&bytes);
        let cut = short(&text);
        if cut != text {
            let _ = std::fs::write(&path, cut);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{short, shorten_files};

    #[test]
    fn the_logs_already_there_keep_their_lines_with_the_addresses_cut() {
        let dir = std::env::temp_dir().join(format!("kaona-logs-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("audio.log"), "1 sortie rouverte\n2 source https://music.example.com/Audio/12/stream?api_key=invented\n3 fin\n").unwrap();
        std::fs::write(dir.join("other.log"), "https://music.example.com/?k=v\n").unwrap();
        shorten_files(&dir);
        shorten_files(&dir);
        assert_eq!(std::fs::read_to_string(dir.join("audio.log")).unwrap(), "1 sortie rouverte\n2 source https://music.example.com/Audio/12/stream\n3 fin\n");
        assert_eq!(std::fs::read_to_string(dir.join("other.log")).unwrap(), "https://music.example.com/?k=v\n");
        assert!(!dir.join("update.log").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_address_keeps_its_host_and_path_only() {
        assert_eq!(short("https://music.example.com/Audio/12/stream?static=true&api_key=invented"), "https://music.example.com/Audio/12/stream");
        assert_eq!(short("http://alice:invented@music.example.com:4533/rest/stream.view?u=alice&t=aa&s=bb"), "http://music.example.com:4533/rest/stream.view");
        assert_eq!(short("https://music.example.com?token=invented"), "https://music.example.com");
        assert_eq!(short("https://music.example.com/a#access_token=invented"), "https://music.example.com/a");
    }

    #[test]
    fn every_address_of_a_line_is_cut_and_the_words_stay() {
        assert_eq!(
            short("échec https://a.example.com/1?k=v : \"https://b.example.com/2?k=v\" puis fin"),
            "échec https://a.example.com/1 : \"https://b.example.com/2\" puis fin"
        );
        assert_eq!(short("sortie rouverte ? oui @ 48000"), "sortie rouverte ? oui @ 48000");
        assert_eq!(short(r"E:\Musique\Où ?.flac"), r"E:\Musique\Où ?.flac");
        assert_eq!(short("://"), "://");
        assert_eq!(short(""), "");
    }
}
