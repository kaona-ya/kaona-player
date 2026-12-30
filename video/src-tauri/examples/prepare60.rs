//! Trials of « Préparer en 60 i/s » on a real film, without the app (no sound is ever played: ffmpeg only).
//!
//!   cargo run --example prepare60 -- <film> <sortie.mkv> [--chunks N] [--chunk-seconds S] [--keep] [--cq Q] [--kbps K] [--pause-at S --pause-for S] [--live]
//!
//! The pack: KAONA_SMOOTH_PACK (default %LOCALAPPDATA%\Kaolu Player\smooth-pack), the engines: KAONA_SMOOTH_ENGINES
//! (a folder with kaona-rife.json), ffmpeg: KAONA_FFMPEG or the PATH.

use kaona_video_lib::prepare60::*;
use std::path::PathBuf;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() < 2 {
        eprintln!("usage: prepare60 <film> <sortie.mkv> [--chunks N] [--chunk-seconds S] [--keep] [--cq Q] [--kbps K] [--pause-at S --pause-for S] [--live] [--plan]");
        std::process::exit(2);
    }
    let opt = |k: &str| args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).cloned();
    let pack = std::env::var_os("KAONA_SMOOTH_PACK")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let base = PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default());
            let at = |name: &str| base.join(name).join("smooth-pack");
            ["Kaolu Player", "Kao Player", "Kaona Player"].into_iter().map(at).find(|p| p.is_dir()).unwrap_or_else(|| at("Kaolu Player"))
        });
    let runtime = ["runtime-r79", "runtime"].iter().map(|r| pack.join(r)).find(|r| r.exists()).expect("runtime du pack");
    let (ffmpeg, ffprobe) = find_ffmpeg(Some(&pack)).expect("ffmpeg");
    let tools = Tools {
        ffmpeg,
        ffprobe,
        vspipe: runtime.join("Lib").join("site-packages").join("vapoursynth").join("vspipe.exe"),
        vsmlrt: pack.join("vsmlrt"),
        engines: PathBuf::from(std::env::var_os("KAONA_SMOOTH_ENGINES").expect("KAONA_SMOOTH_ENGINES")),
        engine: opt("--engine").unwrap_or_else(|| "rife".into()),
    };
    let input = &args[0];
    let output = PathBuf::from(&args[1]);
    let src = probe(&tools, input).unwrap_or_else(|e| panic!("{e}"));
    // « Regarder en 60 i/s » : the output grows chunk after chunk (one minute each), readable while it is made.
    let live = args.iter().any(|a| a == "--live");
    let secs = opt("--chunk-seconds").and_then(|s| s.parse().ok()).unwrap_or(if live { LIVE_CHUNK_SECONDS } else { CHUNK_SECONDS });
    let p = plan(&src, secs).unwrap_or_else(|e| panic!("{e}"));
    let mut sum = src.clone();
    sum.tracks.clear();
    println!("source: {}", serde_json::to_string(&sum).unwrap());
    println!(
        "plan: {}x{} {} -> {}, ratio {}, {} morceaux, {} images, nvdec {}, matrice {}",
        p.width, p.height, p.src_fps.text(), p.dst_fps.text(), p.ratio.text(), p.chunks.len(), p.total_out, p.hw_decode, p.matrix
    );
    if args.iter().any(|a| a == "--plan") {
        return;
    }
    let mut encode = Encode::default();
    if let Some(q) = opt("--cq").and_then(|s| s.parse().ok()) {
        encode.cq = q;
    }
    if let Some(k) = opt("--kbps").and_then(|s| s.parse::<u32>().ok()) {
        encode.bitrate_k = k;
        encode.maxrate_k = k * 2;
    }
    let opts = RunOptions { encode, max_chunks: opt("--chunks").and_then(|s| s.parse().ok()), keep_work: args.iter().any(|a| a == "--keep"), live };
    let work = output.with_extension("work");
    let control = Control::new();
    // A pause in the middle (the queue's Pause button): suspended processes, then resumed.
    if let Some(at) = opt("--pause-at").and_then(|s| s.parse::<u64>().ok()) {
        let pause_for = opt("--pause-for").and_then(|s| s.parse::<u64>().ok()).unwrap_or(30);
        let c = control.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(at));
            println!("pause ({pause_for} s)");
            c.pause();
            std::thread::sleep(std::time::Duration::from_secs(pause_for));
            println!("reprise");
            c.resume();
        });
    }
    let t0 = std::time::Instant::now();
    let mut last = std::time::Instant::now() - std::time::Duration::from_secs(60);
    let r = run(&tools, &src, &p, input, &work, &output, &control, &opts, &mut |pr| {
        if last.elapsed().as_secs() >= 20 || pr.phase != "calcul" {
            last = std::time::Instant::now();
            println!(
                "{} morceau {}/{} {:.1} % {} i/s, reste {:.0} s ({:.0} s écoulées), lisible jusqu'à {:.0} s",
                pr.phase, pr.chunk + 1, pr.chunks, pr.percent, pr.fps, pr.eta_sec, pr.elapsed_sec, pr.ready_sec
            );
        }
    });
    match r {
        Ok(()) => println!("fini en {:.0} s : {}", t0.elapsed().as_secs_f64(), output.display()),
        Err(e) => {
            eprintln!("erreur : {e}");
            std::process::exit(1);
        }
    }
}
