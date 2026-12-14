//! La télé LG (webOS) du salon, pilotée par le réseau local : changer d'entrée HDMI pour
//! « Lire sur la TV » (src/app/app.js). Réservé à l'administrateur, côté appli.
//!
//! webOS écoute en WebSocket chiffré sur le port 3001, avec un certificat auto-signé : on
//! l'accepte, seulement pour cette adresse du réseau local. Le premier échange affiche une
//! demande d'appairage sur la télé ; la clé rendue (`client-key`) est gardée par l'appli et
//! renvoyée à chaque fois. Elle ne s'affiche jamais.
//!
//! La signature publique du manifeste de LG, reprise par toutes les applis libres, est en liste
//! noire depuis fin 2026 (« blacklisted certificate ») : on s'appaire sans manifeste signé, en
//! demandant seulement les permissions utiles.

#[cfg(desktop)]
pub(crate) mod imp {
    use serde_json::{json, Value};
    use std::net::{IpAddr, SocketAddr, TcpStream};
    use std::time::{Duration, Instant};
    use tungstenite::{client_tls_with_config, Connector, Message};

    const PERMISSIONS: &[&str] = &[
        "LAUNCH",
        "CONTROL_INPUT_TV",
        "READ_INPUT_DEVICE_LIST",
        "READ_POWER_STATE",
        "CONTROL_POWER",
        "READ_RUNNING_APPS",
        "READ_APP_STATUS",
        "WRITE_NOTIFICATION_TOAST",
    ];

    /// Une adresse du réseau local seulement (192.168.x, 10.x, 172.16-31.x) : rien d'autre ne
    /// passe avec un certificat non vérifié.
    fn local_addr(ip: &str) -> Result<SocketAddr, String> {
        let addr: IpAddr = ip.trim().parse().map_err(|_| "adresse IP de la télé invalide".to_string())?;
        let ok = match addr {
            IpAddr::V4(v4) => v4.is_private(),
            IpAddr::V6(_) => false,
        };
        if !ok {
            return Err("la télé doit être sur le réseau local (192.168.x.x)".into());
        }
        Ok(SocketAddr::new(addr, 3001))
    }

    type Ws = tungstenite::WebSocket<tungstenite::stream::MaybeTlsStream<TcpStream>>;

    /// Se relie à la télé et s'appaire (avec la clé connue, sinon par la demande à l'écran). Rend la
    /// connexion, une copie du socket (pour régler l'attente en lecture) et la clé.
    fn connect(ip: &str, key: Option<String>) -> Result<(Ws, TcpStream, String), String> {
        let addr = local_addr(ip)?;
        let tcp = TcpStream::connect_timeout(&addr, Duration::from_secs(4))
            .map_err(|_| "la télé ne répond pas (éteinte, ou pas sur le réseau)".to_string())?;
        tcp.set_read_timeout(Some(Duration::from_secs(70))).ok();
        // Le même socket, pour raccourcir l'attente une fois appairé (les options sont partagées).
        let tcp_opts = tcp.try_clone().map_err(|e| e.to_string())?;
        let tls = native_tls::TlsConnector::builder()
            .danger_accept_invalid_certs(true)
            .danger_accept_invalid_hostnames(true)
            .build()
            .map_err(|e| e.to_string())?;
        let url = format!("wss://{}:3001", addr.ip());
        let (mut ws, _) = client_tls_with_config(url.as_str(), tcp, None, Some(Connector::NativeTls(tls)))
            .map_err(|e| format!("connexion à la télé refusée ({e})"))?;

        let mut register = json!({
            "id": "register",
            "type": "register",
            "payload": {
                "forcePairing": false,
                "pairingType": "PROMPT",
                "manifest": { "manifestVersion": 1, "appVersion": "1.1", "permissions": PERMISSIONS },
            },
        });
        if let Some(k) = key.as_deref().filter(|k| !k.is_empty()) {
            register["payload"]["client-key"] = json!(k);
        }
        ws.send(Message::Text(register.to_string().into())).map_err(|e| e.to_string())?;

        // La réponse « registered » : tout de suite avec la clé, sinon quand la demande est acceptée.
        let deadline = Instant::now() + Duration::from_secs(65);
        let client_key = loop {
            if Instant::now() > deadline {
                return Err("la demande d'appairage n'a pas été acceptée sur la télé".into());
            }
            let msg = ws.read().map_err(|_| "la télé a fermé la connexion".to_string())?;
            let Message::Text(text) = msg else { continue };
            let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
            match v["type"].as_str() {
                Some("registered") => break v["payload"]["client-key"].as_str().unwrap_or_default().to_string(),
                Some("error") => {
                    return Err(format!("la télé refuse : {}", v["error"].as_str().unwrap_or("erreur inconnue")))
                }
                _ => {}
            }
        };

        Ok((ws, tcp_opts, client_key))
    }

    /// Envoie chaque requête dans l'ordre. Rend la clé (nouvelle ou non) et les réponses.
    pub fn run(ip: &str, key: Option<String>, requests: Vec<(String, Value)>) -> Result<Value, String> {
        let (mut ws, tcp_opts, client_key) = connect(ip, key)?;
        tcp_opts.set_read_timeout(Some(Duration::from_secs(8))).ok();
        let mut answers = Vec::new();
        for (i, (uri, payload)) in requests.iter().enumerate() {
            let id = format!("r{i}");
            let req = json!({ "id": id, "type": "request", "uri": uri, "payload": payload });
            ws.send(Message::Text(req.to_string().into())).map_err(|e| e.to_string())?;
            let answer = loop {
                let msg = ws.read().map_err(|_| "pas de réponse de la télé".to_string())?;
                let Message::Text(text) = msg else { continue };
                let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                if v["id"].as_str() == Some(id.as_str()) {
                    break v;
                }
            };
            if answer["type"].as_str() == Some("error") {
                return Err(format!("la télé refuse {uri} : {}", answer["error"].as_str().unwrap_or("?")));
            }
            answers.push(answer["payload"].clone());
        }
        let _ = ws.close(None);
        Ok(json!({ "key": client_key, "answers": answers }))
    }

    /// Une seule connexion qui reste ouverte : la télé y annonce elle-même chaque changement d'appli
    /// ou d'entrée (abonnement à getForegroundAppInfo). `on_app` reçoit l'appli au premier plan,
    /// `tick` est appelé environ toutes les 2 s, sans rien demander à la télé. Rend la main quand la
    /// connexion tombe (télé éteinte, réseau coupé) ; à l'appelant d'attendre avant de recommencer.
    /// Se reconnecter toutes les quelques secondes, c'était se faire refuser par la télé (« Try Again
    /// Later »), « Lire sur la TV » compris.
    pub fn watch_foreground(ip: &str, key: &str, mut on_app: impl FnMut(&str), mut tick: impl FnMut()) -> Result<(), String> {
        let (mut ws, tcp_opts, _) = connect(ip, Some(key.to_string()))?;
        let sub = json!({ "id": "fg", "type": "subscribe", "uri": "ssap://com.webos.applicationManager/getForegroundAppInfo", "payload": {} });
        ws.send(Message::Text(sub.to_string().into())).map_err(|e| e.to_string())?;
        tcp_opts.set_read_timeout(Some(Duration::from_secs(2))).ok();
        let mut last_ping = Instant::now();
        loop {
            match ws.read() {
                Ok(Message::Text(text)) => {
                    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
                    if v["id"].as_str() == Some("fg") {
                        if v["type"].as_str() == Some("error") {
                            return Err(format!("la télé refuse l'abonnement : {}", v["error"].as_str().unwrap_or("?")));
                        }
                        if let Some(app) = v["payload"]["appId"].as_str() {
                            on_app(app);
                        }
                    }
                }
                Ok(Message::Close(_)) => return Err("la télé a fermé la connexion".into()),
                Ok(_) => {}
                Err(tungstenite::Error::Io(e)) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {
                    tick();
                    // Un signe de vie de temps en temps, pour que la connexion ne soit pas lâchée.
                    if last_ping.elapsed() > Duration::from_secs(30) {
                        last_ping = Instant::now();
                        ws.send(Message::Ping(Vec::new().into())).map_err(|e| e.to_string())?;
                    }
                }
                Err(e) => return Err(format!("connexion à la télé perdue ({e})")),
            }
        }
    }
}

/// Les télés LG du réseau local : les adresses qui répondent sur le port 3001 (webOS), cherchées
/// dans le /24 de ce PC. Pour « Lire sur la TV » sans rien régler à la main.
#[tauri::command]
pub async fn lgtv_discover() -> Result<Vec<String>, String> {
    #[cfg(desktop)]
    {
        tauri::async_runtime::spawn_blocking(|| {
            use std::net::{IpAddr, SocketAddr, TcpStream, UdpSocket};
            use std::time::Duration;
            // L'adresse locale de ce PC (aucun paquet n'est envoyé : connect sur UDP ne fait que choisir la route),
            // vers la passerelle habituelle d'une box.
            let sock = UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
            sock.connect(SocketAddr::new(IpAddr::from([192u8, 168, 1, 1]), 80)).ok();
            let me = match sock.local_addr().map_err(|e| e.to_string())?.ip() {
                IpAddr::V4(v4) if v4.is_private() => v4,
                _ => return Err("pas de réseau local trouvé".to_string()),
            };
            let [a, b, c, _] = me.octets();
            let handles: Vec<_> = (1u8..=254)
                .map(|d| {
                    std::thread::spawn(move || {
                        let addr = SocketAddr::new(IpAddr::from([a, b, c, d]), 3001);
                        TcpStream::connect_timeout(&addr, Duration::from_millis(400)).ok().map(|_| addr.ip().to_string())
                    })
                })
                .collect();
            Ok(handles.into_iter().filter_map(|h| h.join().ok().flatten()).collect())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(mobile)]
    {
        Ok(Vec::new())
    }
}

/// Requêtes à la télé LG : `requests` est une liste de `[uri, payload]` (ssap://…).
/// Rend `{ key, answers }` : la clé d'appairage à garder, et une réponse par requête.
#[tauri::command]
pub async fn lgtv_request(ip: String, key: Option<String>, requests: Vec<(String, serde_json::Value)>) -> Result<serde_json::Value, String> {
    #[cfg(desktop)]
    {
        tauri::async_runtime::spawn_blocking(move || imp::run(&ip, key, requests))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(mobile)]
    {
        let _ = (ip, key, requests);
        Err("pas de télé LG depuis un téléphone".into())
    }
}
