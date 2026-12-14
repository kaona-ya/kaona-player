//! Linux: the sound outputs Kaona plays to, chosen in the app as on Windows
//! (where the page's setSinkId does it). WebKitGTK lists the outputs only to
//! a page that has the microphone, so PipeWire does it here: `pw-dump` lists
//! the outputs (Audio/Sink nodes) and the sound streams, `pw-metadata` sends
//! Kaona's streams (its web process's) to the chosen output, the way the
//! desktop's Sound settings move one application. The system's default
//! output stays as it is; choosing it again means « follow the default ».
//!
//! New streams (each song, the crossfade's second player, Web Audio) are
//! sent there as they appear: `pw-dump --monitor` runs while Kaona has an
//! output of its own, or while the frontend listens for changes. The choice
//! is kept in Kaona's config folder (`audio-output`). Without PipeWire's
//! tools (PulseAudio alone), nothing is offered (`available`).

use std::collections::{HashMap, HashSet};
use std::io::BufReader;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

static APP: OnceLock<AppHandle> = OnceLock::new();
/// The output's node.name Kaona plays to; None: the system's default.
static TARGET: Mutex<Option<String>> = Mutex::new(None);
static WATCHING: OnceLock<()> = OnceLock::new();
/// `pw-dump --monitor`, stopped when Kaona quits (`stop`).
static MONITOR: Mutex<Option<Child>> = Mutex::new(None);

#[derive(Serialize)]
pub struct Output {
    id: String,
    label: String,
    current: bool,
    airplay: bool,
}

/// What `pw-dump` says of a node.
#[derive(Clone, Debug, Default, PartialEq)]
struct Node {
    class: String,
    name: String,
    label: String,
    pid: Option<u32>,
}

/// PipeWire's tools are there (Ubuntu since 22.10).
pub fn available() -> bool {
    static OK: OnceLock<bool> = OnceLock::new();
    *OK.get_or_init(|| {
        ["pw-dump", "pw-metadata"].iter().all(|t| {
            Command::new(t).arg("--version").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
        })
    })
}

fn saved_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("audio-output"))
}

/// At start: the output chosen last time, followed again.
pub fn setup(app: &AppHandle) {
    let _ = APP.set(app.clone());
    if !available() {
        return;
    }
    let saved = saved_path(app).and_then(|p| std::fs::read_to_string(p).ok()).map(|s| s.trim().to_string());
    if let Some(name) = saved.filter(|s| !s.is_empty()) {
        *TARGET.lock().unwrap() = Some(name);
        watch();
    }
}

fn node_of(o: &Value) -> Option<(u64, Node)> {
    let id = o.get("id")?.as_u64()?;
    if !o.get("type")?.as_str()?.ends_with(":Node") {
        return None;
    }
    let props = o.get("info")?.get("props")?;
    let s = |k: &str| props.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
    let pid = props.get("application.process.id").and_then(|v| v.as_u64().or_else(|| v.as_str()?.parse().ok()));
    Some((id, Node { class: s("media.class"), name: s("node.name"), label: s("node.description"), pid: pid.map(|p| p as u32) }))
}

/// The default output's node.name, from the « default » metadata.
fn default_of(o: &Value) -> Option<Option<String>> {
    if !o.get("type")?.as_str()?.ends_with(":Metadata") || o.get("props")?.get("metadata.name")?.as_str()? != "default" {
        return None;
    }
    let entries = o.get("metadata")?.as_array()?;
    Some(entries.iter().find(|e| e.get("key").and_then(Value::as_str) == Some("default.audio.sink")).and_then(|e| {
        let v = e.get("value")?;
        // A JSON object ({"name": …}), or the same as a string on older tools.
        match v {
            Value::String(s) => serde_json::from_str::<Value>(s).ok()?.get("name")?.as_str().map(str::to_string),
            _ => v.get("name")?.as_str().map(str::to_string),
        }
    }))
}

fn dump() -> Result<Vec<Value>, String> {
    let out = Command::new("pw-dump").arg("-N").output().map_err(|e| format!("pw-dump : {e}"))?;
    if !out.status.success() {
        return Err("pw-dump a échoué".into());
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("pw-dump : {e}"))
}

/// A process of this Kaona: itself or one it started (WebKit's web
/// process, whose streams carry its pid).
fn ours(pid: u32) -> bool {
    let me = std::process::id();
    let mut p = pid;
    for _ in 0..6 {
        if p == me {
            return true;
        }
        let Ok(stat) = std::fs::read_to_string(format!("/proc/{p}/stat")) else { return false };
        // « pid (name) state ppid … »: the name may hold spaces and parentheses.
        let Some(ppid) = stat.rsplit_once(')').and_then(|(_, rest)| rest.split_whitespace().nth(1)?.parse().ok()) else {
            return false;
        };
        if ppid <= 1 {
            return false;
        }
        p = ppid;
    }
    false
}

fn is_our_stream(n: &Node) -> bool {
    n.class == "Stream/Output/Audio" && n.pid.is_some_and(ours)
}

/// One stream to `target`, or back to the default.
fn route(node: u64, target: Option<&str>) {
    let mut c = Command::new("pw-metadata");
    match target {
        Some(t) => c.args([node.to_string().as_str(), "target.object", t]),
        None => c.args(["-d", node.to_string().as_str(), "target.object"]),
    };
    if let Err(e) = c.stdout(Stdio::null()).stderr(Stdio::null()).status() {
        eprintln!("[kaona] pw-metadata : {e}");
    }
}

/// The outputs, the one Kaona plays to marked (its own, else the default).
#[tauri::command]
pub fn linux_audio_outputs() -> Result<Vec<Output>, String> {
    let objects = dump()?;
    watch();
    let default = objects.iter().find_map(default_of).flatten();
    let target = TARGET.lock().unwrap().clone();
    let sinks: Vec<Node> = objects.iter().filter_map(node_of).map(|(_, n)| n).filter(|n| n.class == "Audio/Sink").collect();
    let current = target.filter(|t| sinks.iter().any(|n| &n.name == t)).or(default);
    Ok(sinks
        .into_iter()
        .map(|n| Output { current: current.as_deref() == Some(n.name.as_str()), label: if n.label.is_empty() { n.name.clone() } else { n.label }, id: n.name, airplay: false })
        .collect())
}

/// Kaona's sound to the output `id` (a node.name); the default one means
/// « follow the system's default ».
#[tauri::command]
pub fn linux_set_audio_output(id: String) -> Result<(), String> {
    let objects = dump()?;
    let default = objects.iter().find_map(default_of).flatten();
    let nodes: Vec<(u64, Node)> = objects.iter().filter_map(node_of).collect();
    if !nodes.iter().any(|(_, n)| n.class == "Audio/Sink" && n.name == id) {
        return Err("sortie introuvable".into());
    }
    let target = if default.as_deref() == Some(id.as_str()) { None } else { Some(id) };
    *TARGET.lock().unwrap() = target.clone();
    for (node, _) in nodes.iter().filter(|(_, n)| is_our_stream(n)) {
        route(*node, target.as_deref());
    }
    if let Some(path) = APP.get().and_then(saved_path) {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(path, target.unwrap_or_default());
    }
    watch();
    Ok(())
}

/// What one update of `pw-dump --monitor` asks: the streams to send to the
/// chosen output, and whether the outputs or the default changed.
#[derive(Default)]
struct Monitor {
    nodes: HashMap<u64, Node>,
    default: Option<String>,
    routed: HashMap<u64, Option<String>>,
}

impl Monitor {
    fn update(&mut self, objects: &[Value], target: Option<&str>) -> (Vec<u64>, bool) {
        let mut changed = false;
        for o in objects {
            let Some(id) = o.get("id").and_then(Value::as_u64) else { continue };
            // Gone: { "id": n, "info": null }.
            if o.get("info").is_some_and(Value::is_null) && o.get("type").is_none() {
                if let Some(n) = self.nodes.remove(&id) {
                    changed |= n.class == "Audio/Sink";
                }
                self.routed.remove(&id);
                continue;
            }
            if let Some(d) = default_of(o) {
                changed |= d != self.default;
                self.default = d;
            }
            if let Some((id, n)) = node_of(o) {
                // A later update may carry no props: keep what was known.
                if n.class.is_empty() {
                    continue;
                }
                let old = self.nodes.insert(id, n.clone());
                if n.class == "Audio/Sink" && old.as_ref().map(|o| (&o.name, &o.label)) != Some((&n.name, &n.label)) {
                    changed = true;
                }
            }
        }
        let want = target.map(str::to_string);
        let mut todo = Vec::new();
        for (id, n) in &self.nodes {
            if is_our_stream(n) && self.routed.get(id).map_or(want.is_some(), |r| r != &want) {
                todo.push(*id);
            }
        }
        for id in &todo {
            self.routed.insert(*id, want.clone());
        }
        (todo, changed)
    }
}

/// `pw-dump --monitor`, once: Kaona's new streams to its output, and
/// `audio-outputs:changed` to the frontend when an output comes or goes.
fn watch() {
    if WATCHING.set(()).is_err() {
        return;
    }
    std::thread::spawn(|| {
        let child = Command::new("pw-dump").args(["--monitor", "-N"]).stdout(Stdio::piped()).stderr(Stdio::null()).spawn();
        let Ok(mut child) = child else { return };
        let Some(out) = child.stdout.take() else { return };
        *MONITOR.lock().unwrap() = Some(child);
        let mut m = Monitor::default();
        let mut first = true;
        for batch in serde_json::Deserializer::from_reader(BufReader::new(out)).into_iter::<Vec<Value>>() {
            let Ok(batch) = batch else { break };
            let target = TARGET.lock().unwrap().clone();
            let (todo, changed) = m.update(&batch, target.as_deref());
            for id in todo {
                route(id, target.as_deref());
            }
            if changed && !first {
                if let Some(app) = APP.get() {
                    let _ = app.emit("audio-outputs:changed", ());
                }
            }
            first = false;
        }
        if let Some(mut child) = MONITOR.lock().unwrap().take() {
            let _ = child.wait();
        }
    });
}

/// Kaona quits: the monitor goes with it (it would otherwise wait for its
/// next write to find the pipe closed).
pub fn stop() {
    if let Some(mut child) = MONITOR.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sink(id: u64, name: &str) -> Value {
        json!({ "id": id, "type": "PipeWire:Interface:Node", "info": { "props": { "media.class": "Audio/Sink", "node.name": name, "node.description": name.to_uppercase() } } })
    }

    fn stream(id: u64, pid: u32) -> Value {
        json!({ "id": id, "type": "PipeWire:Interface:Node", "info": { "props": { "media.class": "Stream/Output/Audio", "node.name": "kaona", "application.process.id": pid } } })
    }

    #[test]
    fn default_output() {
        let m = json!({ "id": 36, "type": "PipeWire:Interface:Metadata", "props": { "metadata.name": "default" },
            "metadata": [ { "subject": 0, "key": "default.audio.sink", "type": "Spa:String:JSON", "value": { "name": "hdmi" } } ] });
        assert_eq!(default_of(&m), Some(Some("hdmi".into())));
        assert_eq!(default_of(&sink(1, "hdmi")), None);
    }

    #[test]
    fn our_streams_follow_the_choice() {
        let me = std::process::id();
        let mut m = Monitor::default();
        // A stream of another program never moves; ours waits for a choice.
        let (todo, changed) = m.update(&[sink(1, "a"), sink(2, "b"), stream(10, me), stream(11, 1)], None);
        assert!(todo.is_empty() && changed);
        assert_eq!(m.update(&[], Some("b")).0, vec![10]);
        // Sent once, and again when the choice changes or a new one comes.
        assert!(m.update(&[stream(10, me)], Some("b")).0.is_empty());
        assert_eq!(m.update(&[stream(12, me)], Some("b")).0, vec![12]);
        let mut back = m.update(&[], None).0;
        back.sort();
        assert_eq!(back, vec![10, 12]);
        // An output unplugged.
        let (_, changed) = m.update(&[json!({ "id": 2, "info": null })], None);
        assert!(changed);
    }

    #[test]
    fn this_process_is_ours() {
        assert!(ours(std::process::id()));
        assert!(!ours(1));
    }
}
