//! What a live radio plays, as its stream says it (Lucas, 21 Nov.: « j'aimerais vraiment connaître le titre
//! et l'artiste joué en direct »). An Icecast or Shoutcast server sends a title inside the stream to a player
//! that asks for it (`Icy-MetaData: 1`): every `icy-metaint` bytes of sound, a block `StreamTitle='…';`. The
//! stream is opened, its first block read, and closed: a few dozen kilobytes, nothing kept, nothing played.
//! live-now.js asks for it (`radio_icy`) for the stations that publish no song elsewhere.

use std::time::Duration;

/// Never more than this read for one title (a server whose metaint is huge sends no title in time).
const MOST: usize = 256 * 1024;

/// The StreamTitle of a metadata block, unescaped, or "".
pub(crate) fn stream_title(block: &[u8]) -> String {
    let s = String::from_utf8_lossy(block);
    let s = s.trim_end_matches('\0');
    let Some(at) = s.find("StreamTitle='") else { return String::new() };
    let rest = &s[at + "StreamTitle='".len()..];
    // The title ends at « '; » (a quote inside it is not followed by « ; »).
    let end = rest.find("';").unwrap_or(rest.len());
    rest[..end].trim().chars().take(300).collect()
}

/// The first block after `metaint` bytes of sound in `buf`, when it is all there.
pub(crate) fn first_block(buf: &[u8], metaint: usize) -> Option<&[u8]> {
    let len = *buf.get(metaint)? as usize * 16;
    buf.get(metaint + 1..metaint + 1 + len)
}

#[tauri::command]
pub async fn radio_icy(url: String) -> Result<String, String> {
    let u = tauri::Url::parse(&url).map_err(|_| "adresse illisible".to_string())?;
    if u.scheme() != "https" && u.scheme() != "http" {
        return Err("seules les adresses http(s) passent".into());
    }
    // Never a link-local address, by number, name or redirection (net_guard.rs).
    if !crate::net_guard::may_fetch(&u) {
        return Err("adresse refusée par Kaolu Player (lien local)".into());
    }
    let client = crate::net_guard::builder()
        .user_agent("Kaona")
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;
    let mut resp = client.get(u).header("Icy-MetaData", "1").send().await.map_err(|e| format!("radio injoignable : {e}"))?;
    let metaint: usize = resp
        .headers()
        .get("icy-metaint")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(0);
    if metaint == 0 || metaint > MOST {
        return Ok(String::new());
    }
    let mut buf: Vec<u8> = Vec::with_capacity(metaint + 4096);
    while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
        buf.extend_from_slice(&chunk);
        if let Some(block) = first_block(&buf, metaint) {
            return Ok(stream_title(block));
        }
        if buf.len() > MOST {
            break;
        }
    }
    Ok(String::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_title_of_a_block() {
        assert_eq!(stream_title(b"StreamTitle='Vince Staples - Go Go Gorilla';\0\0\0"), "Vince Staples - Go Go Gorilla");
        assert_eq!(stream_title(b"StreamTitle='';json='{}';"), "");
        assert_eq!(stream_title(b"StreamTitle='Rock'n'Roll - It's Me';StreamUrl='';"), "Rock'n'Roll - It's Me");
        assert_eq!(stream_title(b"adw_ad='true';"), "");
    }

    #[test]
    fn finds_the_first_block_after_the_sound() {
        let mut buf = vec![0u8; 8];
        buf.push(1); // one block of 16 bytes
        buf.extend_from_slice(b"StreamTitle='a';");
        assert_eq!(first_block(&buf, 8), Some(&b"StreamTitle='a';"[..]));
        assert_eq!(first_block(&buf[..12], 8), None, "not all there yet");
        assert_eq!(first_block(&buf[..5], 8), None);
    }
}
