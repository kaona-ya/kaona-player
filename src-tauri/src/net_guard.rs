//! Where Rust's own requests for the page may go.
//!
//! The relays (proxy.rs, the Linux server's `r?u=` in local_media.rs, the radios' relay in live_relay.rs) and the
//! radios' titles (radio_icy.rs) fetch an address the page gives them. Whoever holds a relay's token could make
//! this computer fetch anything: the cloud's metadata service (169.254.169.254), a link-local device. So:
//!
//! - refused: link-local (169.254.0.0/16, fe80::/10, and their IPv4-mapped form), multicast, broadcast, and AWS's
//!   IPv6 metadata address (fd00:ec2::254). No music server lives there;
//! - kept: loopback (a Navidrome or a Jellyfin on this very computer), the private networks (192.168/16, 10/8,
//!   172.16/12, fc00::/7: a home server) and the shared address space 100.64/10 (a VPN's), as before;
//! - an address written as an IP is checked as given (reqwest never asks a resolver for it), a name after it is
//!   resolved (`Guarded`: a name made to point at 169.254.169.254 is refused too, rebinding included), and every
//!   redirection again, five at most.
//!
//! The page's own requests (tauri-plugin-http, `http:default`) do not pass here: they were never the relay's.

use std::net::{IpAddr, Ipv6Addr, SocketAddr, ToSocketAddrs};
use std::sync::Arc;
use std::time::Duration;

use tauri_plugin_http::reqwest;

/// Redirections followed at most (reqwest's default was 10, none of them checked).
pub(crate) const MAX_REDIRECTS: usize = 5;

/// A server that does not take the connection in that time is given up.
pub(crate) const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Nothing received for that long, headers or body: the request fails and lets its thread go. Each read
/// starts the count again, so a radio or a long film plays on; never a total timeout, which would cut them.
#[cfg(not(test))]
pub(crate) const READ_TIMEOUT: Duration = Duration::from_secs(30);
#[cfg(test)]
pub(crate) const READ_TIMEOUT: Duration = Duration::from_secs(2);

/// AWS's metadata service over IPv6 (in fc00::/7, a private range kept otherwise).
const AWS_V6_METADATA: Ipv6Addr = Ipv6Addr::new(0xfd00, 0x0ec2, 0, 0, 0, 0, 0, 0x0254);

/// An address no relay joins. Loopback, private ranges and 100.64/10 stay reachable.
pub(crate) fn refused_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_link_local() || v4.is_multicast() || v4.is_broadcast(),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return refused_ip(IpAddr::V4(v4));
            }
            (v6.segments()[0] & 0xffc0) == 0xfe80 || v6.is_multicast() || v6 == AWS_V6_METADATA
        }
    }
}

/// An http(s) address whose host is written as a refused IP ("169.254.169.254", "[fe80::1]"). A name is not
/// judged here: `Guarded` judges what it resolves to.
pub(crate) fn literal_refused(u: &tauri::Url) -> bool {
    let Some(host) = u.host_str() else { return true };
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    bare.parse::<IpAddr>().is_ok_and(refused_ip)
}

/// An address a relay may fetch: http(s), and not written as a refused IP.
pub(crate) fn may_fetch(u: &tauri::Url) -> bool {
    matches!(u.scheme(), "http" | "https") && !literal_refused(u)
}

/// What a name resolves to, without the refused addresses; an error when nothing is left.
pub(crate) fn keep_allowed(addrs: Vec<SocketAddr>) -> Result<Vec<SocketAddr>, &'static str> {
    let kept: Vec<SocketAddr> = addrs.into_iter().filter(|a| !refused_ip(a.ip())).collect();
    if kept.is_empty() {
        Err("adresse refusée par Kaolu Player (lien local)")
    } else {
        Ok(kept)
    }
}

/// The system's resolver (getaddrinfo, as reqwest's own), then `keep_allowed`.
struct Guarded;

impl reqwest::dns::Resolve for Guarded {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        Box::pin(async move {
            let found = tauri::async_runtime::spawn_blocking(move || (host.as_str(), 0u16).to_socket_addrs().map(|a| a.collect::<Vec<_>>()))
                .await
                .map_err(|e| -> Box<dyn std::error::Error + Send + Sync> { e.to_string().into() })??;
            let kept = keep_allowed(found)?;
            Ok(Box::new(kept.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

/// Every redirection checked as the first address (`may_fetch`), MAX_REDIRECTS at most.
pub(crate) fn redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() > MAX_REDIRECTS {
            return attempt.error("trop de redirections");
        }
        if !may_fetch(attempt.url()) {
            return attempt.error("redirection vers une adresse refusée");
        }
        attempt.follow()
    })
}

/// A client builder with the resolver and the redirection policy: what every relay's client starts from. The address
/// left is not told to the one a redirection goes to (`Referer`): it can hold a session's key.
pub(crate) fn builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .dns_resolver(Arc::new(Guarded))
        .redirect(redirect_policy())
        .referer(false)
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::{Ipv4Addr, TcpListener};

    fn url(s: &str) -> tauri::Url {
        tauri::Url::parse(s).unwrap()
    }

    #[test]
    fn link_local_refused_loopback_and_private_kept() {
        for bad in ["169.254.169.254", "169.254.0.1", "fe80::1", "::ffff:169.254.169.254", "224.0.0.1", "255.255.255.255", "ff02::1", "fd00:ec2::254"] {
            assert!(refused_ip(bad.parse().unwrap()), "{bad}");
        }
        // A music server on this computer, on the LAN, behind a VPN (the shared 100.64/10 or a private IPv6 range), on the Internet.
        for ok in ["127.0.0.1", "127.0.1.1", "::1", "0.0.0.0", "10.0.0.5", "172.16.3.4", "100.101.102.103", "fd7a:115c:a1e0::1", "::ffff:10.0.0.5", "93.184.216.34", "2606:4700::1111"] {
            assert!(!refused_ip(ok.parse().unwrap()), "{ok}");
        }
    }

    #[test]
    fn addresses_written_as_ips() {
        for bad in ["http://169.254.169.254/latest/meta-data/", "https://[fe80::1]:8443/x", "http://[::ffff:169.254.169.254]/", "ftp://nas/a.mp3", "file:///etc/passwd"] {
            assert!(!may_fetch(&url(bad)), "{bad}");
        }
        for ok in ["http://127.0.0.1:4533/rest/stream", "http://localhost:4533/rest/stream", "http://[::1]:8096/Audio/1", "http://10.0.0.5:4533/rest/stream", "https://music.example/x", "http://100.64.1.2:8096/", "https://api.soundcloud.com/tracks/1/stream"] {
            assert!(may_fetch(&url(ok)), "{ok}");
        }
    }

    #[test]
    fn resolved_names_filtered() {
        let a = |s: &str| -> SocketAddr { s.parse().unwrap() };
        assert!(keep_allowed(vec![a("169.254.169.254:80")]).is_err());
        assert_eq!(keep_allowed(vec![a("169.254.169.254:80"), a("10.0.0.5:80")]).unwrap(), vec![a("10.0.0.5:80")]);
        assert_eq!(keep_allowed(vec![a("127.0.0.1:4533"), a("[::1]:4533")]).unwrap().len(), 2);
    }

    /// A server that answers `answer(path)` to each request, on 127.0.0.1.
    fn serve(answer: fn(&str, u16) -> String) -> u16 {
        let l = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut c in l.incoming().flatten() {
                let mut buf = [0u8; 4096];
                let n = c.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let path = req.split_whitespace().nth(1).unwrap_or("/").to_string();
                let _ = c.write_all(answer(&path, port).as_bytes());
            }
        });
        port
    }

    #[test]
    fn a_server_by_name_on_this_computer_is_still_reached() {
        // By name (through Guarded) and by number: a Navidrome on localhost keeps playing.
        let port = serve(|_, _| "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok".into());
        let client = builder().build().unwrap();
        tauri::async_runtime::block_on(async {
            for u in [format!("http://localhost:{port}/s"), format!("http://127.0.0.1:{port}/s")] {
                let r = client.get(&u).send().await.unwrap_or_else(|e| panic!("{u}: {e}"));
                assert_eq!(r.text().await.unwrap(), "ok", "{u}");
            }
        });
    }

    #[test]
    fn redirections_rechecked_and_counted() {
        // To the metadata service: refused before any connection.
        let to_metadata = serve(|_, _| "HTTP/1.1 302 Found\r\nLocation: http://169.254.169.254/latest/meta-data/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into());
        // Endless: /n → /n+1.
        let endless = serve(|path, port| {
            let n: u32 = path.trim_start_matches('/').parse().unwrap_or(0);
            format!("HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{port}/{}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", n + 1)
        });
        // Two hops on this computer, then the song: followed.
        let short = serve(|path, port| match path {
            "/0" => format!("HTTP/1.1 302 Found\r\nLocation: http://localhost:{port}/1\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"),
            "/1" => format!("HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{port}/2\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"),
            _ => "HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\nsong".into(),
        });
        let client = builder().build().unwrap();
        tauri::async_runtime::block_on(async {
            let e = client.get(format!("http://127.0.0.1:{to_metadata}/")).send().await.unwrap_err();
            assert!(e.is_redirect(), "{e}");
            let e = client.get(format!("http://127.0.0.1:{endless}/0")).send().await.unwrap_err();
            assert!(e.is_redirect(), "{e}");
            let r = client.get(format!("http://127.0.0.1:{short}/0")).send().await.unwrap();
            assert_eq!(r.text().await.unwrap(), "song");
        });
    }

    #[test]
    fn a_redirection_does_not_tell_where_it_comes_from() {
        // The second page answers with the head of the request it was sent.
        let l = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = l.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut c in l.incoming().flatten() {
                let mut buf = [0u8; 4096];
                let n = c.read(&mut buf).unwrap_or(0);
                let head = String::from_utf8_lossy(&buf[..n]).to_string();
                let _ = c.write_all(if head.starts_with("GET /song") {
                    format!("HTTP/1.1 302 Found\r\nLocation: http://localhost:{port}/elsewhere\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                } else {
                    format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{head}", head.len())
                }.as_bytes());
            }
        });
        let client = builder().build().unwrap();
        tauri::async_runtime::block_on(async {
            let head = client.get(format!("http://127.0.0.1:{port}/song?api_key=made-up")).send().await.unwrap().text().await.unwrap();
            assert!(head.starts_with("GET /elsewhere"), "{head}");
            assert!(!head.to_lowercase().contains("referer") && !head.contains("made-up"), "{head}");
        });
    }
}
