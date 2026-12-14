// Speed, reverb and « Stretched » on the iPhone (`fx`, src/app/native-fx.js):
// the desktop's « Slowed + reverb », « Slowed more », « Sped up » and
// « Stretched » (speed-fx.js, Web Audio), for the native engine
// (KaonaAudio.swift).
//
// - The speed is AVPlayer's own rate: `defaultRate` from iOS 16 (play() uses
//   it), and the rate put back after each play() before. The pitch follows it
//   (`.varispeed`, the « slowed » sound, as preservesPitch = false on the
//   desktop) or stays (`.spectral`).
// - The reverb is the desktop's impulse (a dark hall of 3.2 s, the same seeded
//   noise, normalized as Web Audio's ConvolverNode does), after the same
//   160 Hz high-pass, convolved block by block in the frequency domain
//   (Accelerate) in each song's audio tap (EqTap, after the equalizer). The
//   block (1024 samples) is the reverb's latency: it takes the place of the
//   impulse's 18 ms of pre-delay.
// - « Stretched » is AVPlayer slowed down 2 to 32 times (1/32 is `.spectral`'s
//   limit; the desktop goes to 200), and in the tap PaulStretch's smear
//   (paulstretch-core.js at 1×: a window of 0.1 to 0.8 s, (1 - x²)^1.25, the
//   magnitudes kept, the phases drawn at random, half-window overlap), then
//   the reverb. The desktop decodes the file and stretches it apart; here the
//   native queue, the lock screen and the downloads go on as they are.
// - Past 32 times (Lucas, 13 Nov.: the limit was ours, not the iPhone's), the
//   desktop's way: KaonaStretch, at the end of this file, decodes the song
//   itself and stretches it by PaulStretch (PaulStretchKernel,
//   paulstretch-core.js line for line), up to 200 times, through an
//   AVAudioEngine. A tap cannot give more sound than it gets: the stretcher
//   has to own the decoding. The queue's item stays loaded, paused
//   (KaonaAudio.swift, « Stretched past AVPlayer's slowest rate »).
//
// The engine's words stay in the song's time: the page counts it at the chosen
// speed, stretched for « Stretched » (native-audio.js, setClock). AVFoundation
// gives no tap on an HLS stream (SoundCloud): there, the speed alone.

import Accelerate
import AVFoundation
import Foundation

final class KaonaFx {
    static let shared = KaonaFx()

    struct Settings {
        var rate: Float = 1
        var keepPitch = false
        var reverb = false
        var wet: Float = 0.35
        var direct: Float = 0.85
        var smear = false
        var window: Double = 0.4
        var stretch: Double = 1     // how many times « Stretched » asks for (1: not stretched)
        var version = 0
    }

    /// AVPlayer's slowest rate with the pitch kept is 1/32: up to there it slows
    /// the song, past it KaonaStretch plays it.
    static let playerStretchMax: Double = 32
    static let stretchMax: Double = 200

    /// Whether the songs are to be stretched by KaonaStretch (not a guest of SharePlay: the host's time).
    var wantsStretch: Bool {
        let x = settings()
        return x.smear && x.stretch > Self.playerStretchMax + 0.01 && !KaonaAudio.shared.guestMode
    }

    private let lock = NSLock()
    private var s = Settings()
    private var rateWatch: NSKeyValueObservation?
    // The impulse's spectra by sample rate, made once, away from the sound.
    private var impulses: [Int: FxImpulse] = [:]
    private var making: Set<Int> = []

    func settings() -> Settings { lock.lock(); defer { lock.unlock() }; return s }

    /// The rate the songs play at; 1 for a guest of SharePlay (the host's time).
    var rate: Float { KaonaAudio.shared.guestMode ? 1 : settings().rate }

    /// Whether the songs need the tap (EqTap) for these effects.
    var needsTap: Bool { let x = settings(); return x.reverb || x.smear }

    /// The page's word (native-fx.js nativeFxArgs).
    func set(_ msg: [String: Any]) {
        let num = { (v: Any?, d: Double) -> Double in (v as? Double) ?? (v as? Int).map(Double.init) ?? d }
        lock.lock()
        s.rate = Float(max(1.0 / 32, min(2, num(msg["rate"], 1))))
        s.keepPitch = msg["keepPitch"] as? Bool ?? false
        s.reverb = msg["reverb"] as? Bool ?? false
        s.wet = Float(max(0, min(1, num(msg["wet"], 0.35))))
        s.direct = Float(max(0, min(1, num(msg["direct"], 0.85))))
        s.smear = msg["smear"] as? Bool ?? false
        s.window = max(0.05, min(1, num(msg["window"], 0.4)))
        s.stretch = s.smear ? max(1, min(Self.stretchMax, num(msg["stretch"], 1))) : 1
        s.version += 1
        let reverb = s.reverb
        lock.unlock()
        // Ready before the songs ask (most files are at one of these).
        if reverb { _ = impulse(rate: 44100); _ = impulse(rate: 48000) }
    }

    /// How a song's pitch goes with the rate.
    var algorithm: AVAudioTimePitchAlgorithm {
        let x = settings()
        return x.keepPitch || abs(x.rate - 1) < 0.0005 ? .spectral : .varispeed
    }

    /// A song's item (KaonaAudio.enqueue, the crossfade's ghost).
    func prepare(_ item: AVPlayerItem) {
        let a = algorithm
        if item.audioTimePitchAlgorithm != a { item.audioTimePitchAlgorithm = a }
    }

    /// A player at the chosen rate: `defaultRate` for its next play(), and a
    /// playing one moved now (a rate set while paused would start it).
    func follow(_ player: AVPlayer) {
        let r = rate
        if #available(iOS 16.0, *) { if player.defaultRate != r { player.defaultRate = r } }
        if player.rate != 0, abs(player.rate - r) > 0.0005 { player.rate = r }
    }

    /// The queue's player, watched: before iOS 16 each play() puts it back to 1.
    func watch(_ player: AVPlayer) {
        follow(player)
        guard rateWatch == nil else { return }
        rateWatch = player.observe(\.rate, options: [.new]) { [weak self] p, _ in
            DispatchQueue.main.async {
                guard let self = self, p.rate != 0, abs(p.rate - self.rate) > 0.0005 else { return }
                p.rate = self.rate
            }
        }
    }

    /// After `set`: the songs there and their players, now.
    func apply(players: [AVPlayer], items: [AVPlayerItem]) {
        for item in items { prepare(item) }
        for p in players { follow(p) }
    }

    /// The impulse at this sample rate; nil while it is being made.
    func impulse(rate: Double) -> FxImpulse? {
        let key = Int(rate.rounded())
        guard key > 0 else { return nil }
        lock.lock()
        if let ir = impulses[key] { lock.unlock(); return ir }
        let start = !making.contains(key)
        if start { making.insert(key) }
        lock.unlock()
        if start {
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                let ir = FxImpulse(rate: Double(key))
                guard let self = self else { return }
                self.lock.lock()
                self.impulses[key] = ir
                self.making.remove(key)
                self.lock.unlock()
                kaonaLog("effets : réverbération prête (\(key) Hz, \(ir.parts) blocs)")
            }
        }
        return nil
    }
}

/// One FFT setup for every size up to 2^16 (vDSP's setups serve the smaller
/// ones, and may be used from any thread).
private enum FxFFT {
    static let setup: FFTSetup = vDSP_create_fftsetup(16, FFTRadix(kFFTRadix2))!
}

// ----- the reverb ----------------------------------------------------------------------

/// The desktop's impulse (speed-fx.js `impulse`) at a sample rate, normalized
/// as Web Audio's ConvolverNode (normalize = true), cut in blocks of 1024
/// samples, each one's spectrum (2048 points) ready to multiply.
final class FxImpulse {
    static let block = 1024
    static let fftSize = 2048
    static let log2n: vDSP_Length = 11

    let channels = 2
    let parts: Int
    let re: [UnsafeMutablePointer<Float>]
    let im: [UnsafeMutablePointer<Float>]

    init(rate: Double) {
        let B = Self.block, N = Self.fftSize
        let (chans, p0) = Self.impulse(rate: rate)
        let n = chans[0].count
        // Web Audio: 1 / RMS of the whole response, calibrated to -58 dB at 44.1 kHz.
        var power: Float = 0
        for c in 0..<2 { var p: Float = 0; vDSP_svesq(chans[c], 1, &p, vDSP_Length(n)); power += p }
        var rms = (power / Float(2 * n)).squareRoot()
        if !rms.isFinite || rms < 0.000125 { rms = 0.000125 }
        // vDSP's real FFT gives 2× the spectrum, its inverse N×: 1 / (4N) folded in here.
        let scale = (1 / rms) * powf(10, -58 * 0.05) * Float(44100 / rate) / Float(4 * N)
        // The pre-delay's zeros are left out: the block's latency stands for them.
        let len = max(1, n - p0)
        let count = (len + B - 1) / B
        parts = count
        var reList: [UnsafeMutablePointer<Float>] = []
        var imList: [UnsafeMutablePointer<Float>] = []
        let frame = UnsafeMutablePointer<Float>.allocate(capacity: N)
        defer { frame.deallocate() }
        for c in 0..<2 {
            let r = UnsafeMutablePointer<Float>.allocate(capacity: count * B)
            let i = UnsafeMutablePointer<Float>.allocate(capacity: count * B)
            r.initialize(repeating: 0, count: count * B)
            i.initialize(repeating: 0, count: count * B)
            for p in 0..<count {
                frame.initialize(repeating: 0, count: N)
                let from = p0 + p * B
                let m = max(0, min(B, n - from))
                for k in 0..<m { frame[k] = chans[c][from + k] * scale }
                var sp = DSPSplitComplex(realp: r + p * B, imagp: i + p * B)
                frame.withMemoryRebound(to: DSPComplex.self, capacity: B) { vDSP_ctoz($0, 2, &sp, 1, vDSP_Length(B)) }
                vDSP_fft_zrip(FxFFT.setup, &sp, 1, Self.log2n, FFTDirection(kFFTDirection_Forward))
            }
            reList.append(r)
            imList.append(i)
        }
        re = reList
        im = imList
    }

    deinit {
        for p in re { p.deallocate() }
        for p in im { p.deallocate() }
    }

    /// speed-fx.js `impulse`: a stereo dark hall (3.2 s, 18 ms pre-delay, 6 ms
    /// attack, a low-pass sweeping from 9 kHz down to 1.5 kHz, the same
    /// xorshift noise). With the pre-delay's length.
    static func impulse(rate sr: Double) -> ([[Float]], Int) {
        let s = sr > 0 ? sr : 48000
        let duree = 3.2, pre = 0.018, attaque = 0.006, pente = 3.2
        let n = Int((s * duree).rounded()), p0 = Int((s * pre).rounded()), na = max(1, Int((s * attaque).rounded()))
        var raw = [[Double]](repeating: [Double](repeating: 0, count: n), count: 2)
        var graine: UInt32 = 0x2545f491
        func alea() -> Double {
            graine ^= graine << 13
            graine ^= graine >> 17
            graine ^= graine << 5
            return Double(graine) / 4294967296 * 2 - 1
        }
        var m = 0.0
        for c in 0..<2 {
            var lp = 0.0
            for i in p0..<n {
                let t = Double(i - p0) / Double(n - p0)
                let fc = 9000 * pow(1500.0 / 9000, t)
                let a = exp(-2 * Double.pi * fc / s)
                lp = (1 - a) * alea() + a * lp
                let v = lp * pow(1 - t, pente) * min(1, Double(i - p0) / Double(na))
                raw[c][i] = v
                if abs(v) > m { m = abs(v) }
            }
        }
        let k = m > 0 ? 0.9 / m : 0
        let out = raw.map { ch in ch.map { v -> Float in let x = Float(v * k); return x.isFinite ? x : 0 } }
        return (out, p0)
    }
}

/// One channel's reverb: the 160 Hz high-pass (Web Audio's biquad, Q 0.7 dB),
/// then the convolution, uniformly partitioned (overlap-save): each block's
/// spectrum goes in a delay line, the output is their sum with the impulse's.
private final class FxReverb {
    let ir: FxImpulse
    private let channel: Int
    private let B = FxImpulse.block
    private let N = FxImpulse.fftSize
    private let fdlRe: UnsafeMutablePointer<Float>
    private let fdlIm: UnsafeMutablePointer<Float>
    private let frame: UnsafeMutablePointer<Float>
    private let time: UnsafeMutablePointer<Float>
    private let accRe: UnsafeMutablePointer<Float>
    private let accIm: UnsafeMutablePointer<Float>
    private let inBlock: UnsafeMutablePointer<Float>
    private let wetBlock: UnsafeMutablePointer<Float>
    private var head = 0
    private var pos = 0
    private let b0: Float, b1: Float, b2: Float, a1: Float, a2: Float
    private var x1: Float = 0, x2: Float = 0, y1: Float = 0, y2: Float = 0

    init(ir: FxImpulse, channel: Int, rate: Double) {
        let B = FxImpulse.block, N = FxImpulse.fftSize
        self.ir = ir
        self.channel = channel
        func zeros(_ n: Int) -> UnsafeMutablePointer<Float> {
            let p = UnsafeMutablePointer<Float>.allocate(capacity: n)
            p.initialize(repeating: 0, count: n)
            return p
        }
        fdlRe = zeros(ir.parts * B)
        fdlIm = zeros(ir.parts * B)
        frame = zeros(N)
        time = zeros(N)
        accRe = zeros(B)
        accIm = zeros(B)
        inBlock = zeros(B)
        wetBlock = zeros(B)
        let w = 2 * Double.pi * min(160, rate * 0.45) / rate
        let alpha = sin(w) / (2 * pow(10, 0.7 / 20))
        let a0 = 1 + alpha
        let edge = Float((1 + cos(w)) / 2 / a0)
        b0 = edge
        b1 = -2 * edge
        b2 = edge
        a1 = Float(-2 * cos(w) / a0)
        a2 = Float((1 - alpha) / a0)
    }

    deinit {
        for p in [fdlRe, fdlIm, frame, time, accRe, accIm, inBlock, wetBlock] { p.deallocate() }
    }

    /// In place: direct × the song + wet × its reverb, both gliding over the buffer.
    func run(_ p: UnsafeMutablePointer<Float>, stride: Int, frames: Int, wet: (Float, Float), direct: (Float, Float)) {
        let step = frames > 1 ? 1 / Float(frames - 1) : 1
        var i = 0
        while i < frames {
            let x = p[i * stride]
            let h = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
            x2 = x1; x1 = x
            y2 = y1; y1 = abs(h) < 1e-20 ? 0 : h
            inBlock[pos] = y1
            let k = Float(i) * step
            let d: Float = direct.0 + (direct.1 - direct.0) * k
            let g: Float = wet.0 + (wet.1 - wet.0) * k
            p[i * stride] = x * d + wetBlock[pos] * g
            pos += 1
            if pos == B { convolve(); pos = 0 }
            i += 1
        }
    }

    private func convolve() {
        let size = MemoryLayout<Float>.size
        // The frame: the last block, then this one (overlap-save).
        memcpy(frame, frame + B, B * size)
        memcpy(frame + B, inBlock, B * size)
        head = (head + ir.parts - 1) % ir.parts
        var x = DSPSplitComplex(realp: fdlRe + head * B, imagp: fdlIm + head * B)
        frame.withMemoryRebound(to: DSPComplex.self, capacity: B) { vDSP_ctoz($0, 2, &x, 1, vDSP_Length(B)) }
        vDSP_fft_zrip(FxFFT.setup, &x, 1, FxImpulse.log2n, FFTDirection(kFFTDirection_Forward))
        // Σ X(k - p)·H(p): bins 1 to B-1 as complex numbers; DC and Nyquist,
        // packed in bin 0 by vDSP, apart.
        vDSP_vclr(accRe, 1, vDSP_Length(B))
        vDSP_vclr(accIm, 1, vDSP_Length(B))
        var dc: Float = 0, ny: Float = 0
        var accIn = DSPSplitComplex(realp: accRe, imagp: accIm)
        var accOut = DSPSplitComplex(realp: accRe, imagp: accIm)
        let hr = ir.re[channel], hi = ir.im[channel]
        for p in 0..<ir.parts {
            let slot = (head + p) % ir.parts
            var xs = DSPSplitComplex(realp: fdlRe + slot * B, imagp: fdlIm + slot * B)
            var hs = DSPSplitComplex(realp: hr + p * B, imagp: hi + p * B)
            dc += xs.realp[0] * hs.realp[0]
            ny += xs.imagp[0] * hs.imagp[0]
            vDSP_zvma(&xs, 1, &hs, 1, &accIn, 1, &accOut, 1, vDSP_Length(B))
        }
        accRe[0] = dc
        accIm[0] = ny
        vDSP_fft_zrip(FxFFT.setup, &accOut, 1, FxImpulse.log2n, FFTDirection(kFFTDirection_Inverse))
        time.withMemoryRebound(to: DSPComplex.self, capacity: B) { vDSP_ztoc(&accOut, 1, $0, 2, vDSP_Length(B)) }
        // The last half is the block's reverb; the first one wrapped around.
        memcpy(wetBlock, time + B, B * size)
    }
}

// ----- « Stretched »: PaulStretch's smear ------------------------------------------------

/// One channel's smear (paulstretch-core.js with a stretch of 1): every half
/// window, the last window of the song, (1 - x²)^1.25, its magnitudes with
/// phases drawn at random, windowed again and overlapped by half. As loud as
/// the desktop's output (LEVEL 1.5 in speed-fx.js). A window of latency.
private final class FxSmear {
    let n: Int
    private let half: Int
    private let log2n: vDSP_Length
    private let win: UnsafeMutablePointer<Float>
    private let frame: UnsafeMutablePointer<Float>
    private let tmp: UnsafeMutablePointer<Float>
    private let old: UnsafeMutablePointer<Float>
    private let outBlock: UnsafeMutablePointer<Float>
    private let mag: UnsafeMutablePointer<Float>
    private let re: UnsafeMutablePointer<Float>
    private let im: UnsafeMutablePointer<Float>
    private var pos = 0
    private var graine: UInt32

    /// paulstretch-core.js windowFor: the power of two nearest the window, 1024 to 65536.
    static func size(seconds: Double, rate: Double) -> Int {
        let v = max(1, (seconds > 0 ? seconds : 0.25) * (rate > 0 ? rate : 44100))
        return Int(min(65536, max(1024, pow(2, log2(v).rounded()))))
    }

    init(n: Int, seed: UInt32) {
        self.n = n
        half = n / 2
        log2n = vDSP_Length(log2(Double(n)).rounded())
        func zeros(_ k: Int) -> UnsafeMutablePointer<Float> {
            let p = UnsafeMutablePointer<Float>.allocate(capacity: k)
            p.initialize(repeating: 0, count: k)
            return p
        }
        win = zeros(n)
        frame = zeros(n)
        tmp = zeros(n)
        old = zeros(n / 2)
        outBlock = zeros(n / 2)
        mag = zeros(n / 2)
        re = zeros(n / 2)
        im = zeros(n / 2)
        graine = seed == 0 ? 0x9e3779b9 : seed
        for i in 0..<n {
            let x = -1 + 2 * Double(i) / Double(n - 1)
            win[i] = Float(pow(max(0, 1 - x * x), 1.25))
        }
    }

    deinit {
        for p in [win, frame, tmp, old, outBlock, mag, re, im] { p.deallocate() }
    }

    private func alea() -> Float {
        graine ^= graine << 13
        graine ^= graine >> 17
        graine ^= graine << 5
        return Float(Double(graine) / 4294967296)
    }

    /// In place.
    func run(_ p: UnsafeMutablePointer<Float>, stride: Int, frames: Int) {
        var i = 0
        while i < frames {
            frame[half + pos] = p[i * stride]
            p[i * stride] = outBlock[pos] * 1.5
            pos += 1
            if pos == half { step(); pos = 0 }
            i += 1
        }
    }

    private func step() {
        let size = MemoryLayout<Float>.size
        vDSP_vmul(frame, 1, win, 1, tmp, 1, vDSP_Length(n))
        var sp = DSPSplitComplex(realp: re, imagp: im)
        tmp.withMemoryRebound(to: DSPComplex.self, capacity: half) { vDSP_ctoz($0, 2, &sp, 1, vDSP_Length(half)) }
        vDSP_fft_zrip(FxFFT.setup, &sp, 1, log2n, FFTDirection(kFFTDirection_Forward))
        let dc = abs(re[0]), ny = abs(im[0])
        vDSP_zvabs(&sp, 1, mag, 1, vDSP_Length(half))
        let tau = 2 * Float.pi
        for k in 1..<half {
            let ph = alea() * tau
            re[k] = mag[k] * cos(ph)
            im[k] = mag[k] * sin(ph)
        }
        re[0] = dc * cos(alea() * tau)
        im[0] = ny * cos(alea() * tau)
        vDSP_fft_zrip(FxFFT.setup, &sp, 1, log2n, FFTDirection(kFFTDirection_Inverse))
        tmp.withMemoryRebound(to: DSPComplex.self, capacity: half) { vDSP_ztoc(&sp, 1, $0, 2, vDSP_Length(half)) }
        // Windowed again; vDSP's round trip gives 2N times the signal.
        var k = 1 / Float(2 * n)
        vDSP_vmul(tmp, 1, win, 1, tmp, 1, vDSP_Length(n))
        vDSP_vsmul(tmp, 1, &k, tmp, 1, vDSP_Length(n))
        vDSP_vadd(tmp, 1, old, 1, outBlock, 1, vDSP_Length(half))
        var lo: Float = -1, hi: Float = 1
        vDSP_vclip(outBlock, 1, &lo, &hi, outBlock, 1, vDSP_Length(half))
        memcpy(old, tmp + half, half * size)
        // The window moves on by half its length.
        memcpy(frame, frame + half, half * size)
    }
}

// ----- in a song's tap ---------------------------------------------------------------------

/// One song's effects, in its tap (EqTap, after the equalizer): the smear of
/// « Stretched », then the reverb. Each song has its own (the queue's, the one
/// waiting, the crossfade's ghost); the impulse is shared.
final class KaonaFxTap {
    private var rate: Double = 44100
    private var smears: [FxSmear] = []
    private var reverbs: [FxReverb] = []
    private var wetGain: Float = 0
    private var directGain: Float = 1

    /// The tap's format is known (or changed): everything starts over.
    func reset(rate: Double) {
        self.rate = rate > 0 ? rate : 44100
        smears = []
        reverbs = []
        wetGain = 0
        directGain = 1
    }

    /// `smear` false: KaonaStretch's sound, stretched already (the reverb alone).
    func process(_ list: UnsafeMutableAudioBufferListPointer, frames: Int, float: Bool, smear: Bool = true) {
        guard float, frames > 0 else { return }
        let s = KaonaFx.shared.settings()
        let channels = list.reduce(0) { $0 + Int($1.mNumberChannels) }
        guard channels > 0 else { return }
        if s.smear && smear {
            let n = FxSmear.size(seconds: s.window, rate: rate)
            if smears.count != channels || smears.first?.n != n {
                smears = (0..<channels).map { FxSmear(n: n, seed: 0x51f15e &+ UInt32($0) &* 0x9e3779b9) }
            }
        } else if !smears.isEmpty {
            smears = []
        }
        // The reverb glides in and out (the desktop: 80 ms); gone once silent.
        if s.reverb || wetGain > 0.0001 {
            if let ir = KaonaFx.shared.impulse(rate: rate), reverbs.count != channels || reverbs.first?.ir !== ir {
                reverbs = (0..<channels).map { FxReverb(ir: ir, channel: $0 % ir.channels, rate: rate) }
            }
        } else if !reverbs.isEmpty {
            reverbs = []
        }
        let wet: (Float, Float) = (wetGain, s.reverb ? s.wet : 0)
        let direct: (Float, Float) = (directGain, s.reverb ? s.direct : 1)
        var ch = 0
        for buffer in list {
            guard let data = buffer.mData?.assumingMemoryBound(to: Float.self) else { ch += Int(buffer.mNumberChannels); continue }
            let stride = Int(buffer.mNumberChannels)
            for c in 0..<stride {
                let p = data + c
                if ch < smears.count { smears[ch].run(p, stride: stride, frames: frames) }
                if ch < reverbs.count { reverbs[ch].run(p, stride: stride, frames: frames, wet: wet, direct: direct) }
                ch += 1
            }
        }
        if reverbs.isEmpty {
            wetGain = 0
            directGain = 1
        } else {
            wetGain = wet.1
            directGain = direct.1
            if !s.reverb && wetGain < 0.0001 { reverbs = [] }
        }
    }
}

// ----- « Stretched » past AVPlayer's slowest rate: PaulStretch itself ----------------------

// >>> noyau PaulStretch (Accelerate and Foundation only: the comparison with
// paulstretch-core.js compiles from this mark to the closing one alone, with FxFFT)

/// paulstretch-core.js, line for line. A window of N samples, (1 - x²)^1.25; both
/// channels in one complex FFT (L + i·R); each one's magnitudes kept, its phases
/// drawn at random (the same xorshift, in the same order: a seed gives the page's
/// samples, to a float's precision); back, windowed again, overlapped by half. The
/// window moves by half / stretch on the song. The song comes as it is decoded
/// (`append`) and what is behind the window goes: the memory stays near one window.
/// FxSmear above is this at a stretch of 1, a channel at a time, in a tap.
final class PaulStretchKernel {
    static let minWindow = 1024
    static let maxWindow = 65536

    let n: Int
    let half: Int
    let stretch: Double
    private let move: Double            // the window's step on the song, in samples
    let endFade: Int                    // the song's last 50 ms glide to silence
    private let log2n: vDSP_Length
    private let win: UnsafeMutablePointer<Float>
    private let re: UnsafeMutablePointer<Float>
    private let im: UnsafeMutablePointer<Float>
    private let oldL: UnsafeMutablePointer<Float>
    private let oldR: UnsafeMutablePointer<Float>
    private let restL: UnsafeMutablePointer<Float>
    private let restR: UnsafeMutablePointer<Float>
    private let phase: UnsafeMutablePointer<Double>
    private let sinP: UnsafeMutablePointer<Double>
    private let cosP: UnsafeMutablePointer<Double>
    private var inL: [Float] = []
    private var inR: [Float] = []
    private var base = 0                // the song's sample at inL[0]
    private var final = false
    private var pos: Double = 0
    private var rest = 0
    private var restFrom = 0
    private var graine: UInt32
    private(set) var produced = 0

    /// windowFor: the power of two nearest the window, 1024 to 65536.
    static func window(seconds: Double, rate: Double) -> Int {
        let v = max(1, (seconds > 0 ? seconds : 0.25) * (rate > 0 ? rate : 44100))
        return Int(min(Double(maxWindow), max(Double(minWindow), pow(2, log2(v).rounded()))))
    }

    init(rate: Double, stretch k: Double, window: Int, seed: UInt32 = 0) {
        let sr = rate > 0 ? rate : 44100
        let asked = min(Self.maxWindow, max(Self.minWindow, window))
        let size = 1 << Int(log2(Double(asked)).rounded())
        n = size
        half = size / 2
        stretch = min(256, max(1, k.isFinite ? k : 8))
        move = Double(size / 2) / stretch
        endFade = max(16, Int((sr * 0.05).rounded()))
        log2n = vDSP_Length(log2(Double(size)).rounded())
        func floats(_ count: Int) -> UnsafeMutablePointer<Float> {
            let p = UnsafeMutablePointer<Float>.allocate(capacity: count)
            p.initialize(repeating: 0, count: count)
            return p
        }
        func doubles(_ count: Int) -> UnsafeMutablePointer<Double> {
            let p = UnsafeMutablePointer<Double>.allocate(capacity: count)
            p.initialize(repeating: 0, count: count)
            return p
        }
        win = floats(size)
        re = floats(size)
        im = floats(size)
        oldL = floats(size / 2)
        oldR = floats(size / 2)
        restL = floats(size / 2)
        restR = floats(size / 2)
        phase = doubles(size + 2)
        sinP = doubles(size + 2)
        cosP = doubles(size + 2)
        graine = seed == 0 ? 0x9e3779b9 : seed
        for i in 0..<size {
            let x = -1 + 2 * Double(i) / Double(size - 1)
            win[i] = Float(pow(max(0, 1 - x * x), 1.25))
        }
    }

    deinit {
        for p in [win, re, im, oldL, oldR, restL, restR] { p.deallocate() }
        for p in [phase, sinP, cosP] { p.deallocate() }
    }

    private func alea() -> Double {
        graine ^= graine << 13
        graine ^= graine >> 17
        graine ^= graine << 5
        return Double(graine) / 4294967296
    }

    private var total: Int { base + inL.count }

    /// More of the song, after what was given; `last`: its end. What the window has passed is dropped.
    func append(_ l: [Float], _ r: [Float], last: Bool) {
        guard !final else { return }
        let ip = max(base, Int(pos.rounded(.down)))
        let keep = min(ip - base, inL.count)
        if keep > 0 {
            inL.removeFirst(keep)
            inR.removeFirst(keep)
        }
        inL.append(contentsOf: l)
        inR.append(contentsOf: r.count == l.count ? r : l)
        base = ip
        if last { final = true }
    }

    /// Whether a window can be made from what is there.
    var ready: Bool { final ? pos < Double(total) : Int(pos.rounded(.down)) + n <= total }
    /// The song's end was given, and all of it is out.
    var done: Bool { final && pos >= Double(total) && rest == 0 }
    /// The song's samples not passed yet.
    var inLeft: Int { max(0, total - Int(pos.rounded(.down))) }
    /// The length of the whole output for what was given so far.
    var expected: Int { Int((Double(total) / move).rounded(.up)) * half }

    private func step() {
        let ip = Int(pos.rounded(.down))
        let end = total
        let have = max(0, min(n, end - ip))
        if have > 0 {
            let from = ip - base
            inL.withUnsafeBufferPointer { l in
                inR.withUnsafeBufferPointer { r in
                    guard let lp = l.baseAddress, let rp = r.baseAddress else { return }
                    vDSP_vmul(lp + from, 1, win, 1, re, 1, vDSP_Length(have))
                    vDSP_vmul(rp + from, 1, win, 1, im, 1, vDSP_Length(have))
                    if final {
                        var j = max(ip, end - endFade)
                        while j < ip + have {
                            let g = Float(end - j) / Float(endFade)
                            let i = j - ip
                            re[i] = lp[j - base] * g * win[i]
                            im[i] = rp[j - base] * g * win[i]
                            j += 1
                        }
                    }
                }
            }
        }
        if have < n {
            vDSP_vclr(re + have, 1, vDSP_Length(n - have))
            vDSP_vclr(im + have, 1, vDSP_Length(n - have))
        }
        var sp = DSPSplitComplex(realp: re, imagp: im)
        vDSP_fft_zip(FxFFT.setup, &sp, 1, log2n, FFTDirection(kFFTDirection_Forward))
        // The draws in the page's order: two for each bin from 1 to half - 1 (left,
        // right), then two for bin 0 and two for bin half.
        let draws = 2 * (half - 1) + 4
        for i in 0..<draws { phase[i] = alea() * 2 * Double.pi }
        var count = Int32(draws)
        vvsincos(sinP, cosP, phase, &count)
        var k = 1
        while k < half {
            let zr = re[k], zi = im[k], wr = re[n - k], wi = im[n - k]
            let ar = zr + wr, ai = zi - wi, br = zi + wi, bi = wr - zr
            let mx = 0.5 * (ar * ar + ai * ai).squareRoot()
            let my = 0.5 * (br * br + bi * bi).squareRoot()
            let p = 2 * (k - 1)
            let xr = mx * Float(cosP[p]), xi = mx * Float(sinP[p])
            let yr = my * Float(cosP[p + 1]), yi = my * Float(sinP[p + 1])
            re[k] = xr - yi
            im[k] = xi + yr
            re[n - k] = xr + yi
            im[n - k] = yr - xi
            k += 1
        }
        let t = 2 * (half - 1)
        re[0] = abs(re[0]) * Float(cosP[t])
        im[0] = abs(im[0]) * Float(sinP[t + 1])
        re[half] = abs(re[half]) * Float(cosP[t + 2])
        im[half] = abs(im[half]) * Float(sinP[t + 3])
        vDSP_fft_zip(FxFFT.setup, &sp, 1, log2n, FFTDirection(kFFTDirection_Inverse))
        // Windowed again; the round trip gives N times the signal.
        var k1 = 1 / Float(n)
        vDSP_vmul(re, 1, win, 1, re, 1, vDSP_Length(n))
        vDSP_vsmul(re, 1, &k1, re, 1, vDSP_Length(n))
        vDSP_vmul(im, 1, win, 1, im, 1, vDSP_Length(n))
        vDSP_vsmul(im, 1, &k1, im, 1, vDSP_Length(n))
        for i in 0..<half {
            let a = re[i] + oldL[i], b = im[i] + oldR[i]
            restL[i] = a.isNaN ? 0 : max(-1, min(1, a))
            restR[i] = b.isNaN ? 0 : max(-1, min(1, b))
        }
        let size = MemoryLayout<Float>.size
        memcpy(oldL, re + half, half * size)
        memcpy(oldR, im + half, half * size)
        rest = half
        restFrom = 0
        pos += move
    }

    /// Up to `most` samples of the stretched sound; fewer when the song given so far is used up.
    func next(_ outL: UnsafeMutablePointer<Float>, _ outR: UnsafeMutablePointer<Float>, most: Int) -> Int {
        let size = MemoryLayout<Float>.size
        var made = 0
        while made < most {
            if rest == 0 {
                if !ready { break }
                step()
            }
            let k = min(rest, most - made)
            memcpy(outL + made, restL + restFrom, k * size)
            memcpy(outR + made, restR + restFrom, k * size)
            made += k
            rest -= k
            restFrom += k
        }
        produced += made
        return made
    }

    /// A whole sound at once (the page's `render`), for the comparison.
    static func render(_ l: [Float], _ r: [Float], rate: Double, stretch: Double, window: Int, seed: UInt32) -> ([Float], [Float]) {
        let p = PaulStretchKernel(rate: rate, stretch: stretch, window: window, seed: seed)
        p.append(l, r, last: true)
        let wanted = p.expected
        var outL = [Float](repeating: 0, count: wanted), outR = [Float](repeating: 0, count: wanted)
        var made = 0
        outL.withUnsafeMutableBufferPointer { a in
            outR.withUnsafeMutableBufferPointer { b in
                guard let ap = a.baseAddress, let bp = b.baseAddress else { return }
                while made < wanted && !p.done {
                    let k = p.next(ap + made, bp + made, most: min(65536, wanted - made))
                    if k == 0 { break }
                    made += k
                }
            }
        }
        if made < wanted {
            outL.removeLast(wanted - made)
            outR.removeLast(wanted - made)
        }
        return (outL, outR)
    }
}

// <<< noyau PaulStretch

/// A song's samples, both channels (a mono song twice), read by blocks around the
/// place asked: never the whole song in memory.
private protocol StretchSource: AnyObject {
    var kind: String { get }
    var rate: Double { get }
    var frames: Int64 { get }           // the song's length; 0 unknown
    /// `count` samples from `from`; fewer at the song's end only; nil: it cannot be read.
    func read(from: Int64, count: Int) -> (l: [Float], r: [Float])?
}

/// A file of the phone (a song of its folders, an offline one, a temporary download).
private final class StretchFile: StretchSource {
    let kind: String
    let rate: Double
    let frames: Int64
    private let file: AVAudioFile

    init?(url: URL, kind: String) {
        guard let f = try? AVAudioFile(forReading: url),
              f.processingFormat.sampleRate > 0, f.processingFormat.channelCount > 0, f.length > 0,
              f.processingFormat.commonFormat == .pcmFormatFloat32, !f.processingFormat.isInterleaved else { return nil }
        file = f
        rate = f.processingFormat.sampleRate
        frames = f.length
        self.kind = kind
    }

    func read(from: Int64, count: Int) -> (l: [Float], r: [Float])? {
        let start = max(0, min(from, frames))
        let want = Int(min(Int64(count), frames - start))
        guard want > 0 else { return ([], []) }
        guard let buf = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(want)) else { return nil }
        var l: [Float] = [], r: [Float] = []
        l.reserveCapacity(want)
        r.reserveCapacity(want)
        file.framePosition = start
        while l.count < want {
            buf.frameLength = 0
            do { try file.read(into: buf, frameCount: AVAudioFrameCount(want - l.count)) } catch { return l.isEmpty ? nil : (l, r) }
            let got = Int(buf.frameLength)
            guard got > 0, let ch = buf.floatChannelData else { break }
            l.append(contentsOf: UnsafeBufferPointer(start: ch[0], count: got))
            r.append(contentsOf: UnsafeBufferPointer(start: ch[file.processingFormat.channelCount > 1 ? 1 : 0], count: got))
        }
        return (l, r)
    }
}

/// A file AVAudioFile does not open, read by AVAssetReader: ten seconds of the
/// song at a time, by a reader of its own (a reader cannot go back, and those
/// seconds are stretched for minutes).
private final class StretchReader: StretchSource {
    let kind: String
    private(set) var rate: Double = 0
    private(set) var frames: Int64 = 0
    private let asset: AVURLAsset
    private let track: AVAssetTrack
    private var blockFrom: Int64 = 0
    private var blockL: [Float] = []
    private var blockR: [Float] = []
    private var blockEnds = false       // the block reaches the song's end
    private static let blockSeconds = 10.0

    /// nil when nothing comes out at `at`.
    init?(asset: AVURLAsset, track: AVAssetTrack, seconds: Double, kind: String, at: Double) {
        self.asset = asset
        self.track = track
        self.kind = kind
        let start = seconds.isFinite && seconds > 1 ? max(0, min(at, seconds - 1)) : max(0, at)
        guard let b = fetch(start: start, seconds: Self.blockSeconds), b.rate > 0, !b.l.isEmpty else { return nil }
        rate = b.rate
        frames = seconds.isFinite && seconds > 0 ? Int64((seconds * b.rate).rounded()) : 0
        blockFrom = Int64((start * b.rate).rounded())
        blockL = b.l
        blockR = b.r
        blockEnds = Double(b.l.count) < (Self.blockSeconds - 0.5) * b.rate
    }

    func read(from: Int64, count: Int) -> (l: [Float], r: [Float])? {
        let inBlock = from >= blockFrom && (from + Int64(count) <= blockFrom + Int64(blockL.count) || blockEnds)
        if !inBlock {
            let seconds = max(Self.blockSeconds, Double(count) / rate + 1)
            guard let b = fetch(start: Double(from) / rate, seconds: seconds) else { return nil }
            blockFrom = from
            blockL = b.l
            blockR = b.r
            blockEnds = Double(b.l.count) < (seconds - 0.5) * rate
        }
        let a = Int(from - blockFrom)
        guard a >= 0, a < blockL.count else { return ([], []) }
        let e = min(blockL.count, a + count)
        return (Array(blockL[a..<e]), Array(blockR[a..<e]))
    }

    private func fetch(start: Double, seconds: Double) -> (l: [Float], r: [Float], rate: Double)? {
        guard let reader = try? AVAssetReader(asset: asset) else { return nil }
        reader.timeRange = CMTimeRange(start: CMTime(seconds: start, preferredTimescale: 192000), duration: CMTime(seconds: seconds, preferredTimescale: 192000))
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsFloatKey: true,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false,
        ]
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { return nil }
        reader.add(output)
        guard reader.startReading() else { return nil }
        let deadline = Date().addingTimeInterval(30)
        var l: [Float] = [], r: [Float] = []
        var sr: Double = 0
        var scratch: [Float] = []
        var first = true
        while let sb = output.copyNextSampleBuffer() {
            if Date() > deadline { reader.cancelReading(); return nil }
            guard let fd = CMSampleBufferGetFormatDescription(sb),
                  let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(fd)?.pointee,
                  asbd.mSampleRate > 0, let block = CMSampleBufferGetDataBuffer(sb) else { continue }
            let channels = max(1, Int(asbd.mChannelsPerFrame))
            let count = CMBlockBufferGetDataLength(block) / MemoryLayout<Float>.size
            let n = count / channels
            guard n > 0 else { continue }
            if sr == 0 {
                sr = asbd.mSampleRate
                l.reserveCapacity(Int(seconds * sr) + 4096)
                r.reserveCapacity(Int(seconds * sr) + 4096)
            }
            if scratch.count < count { scratch = [Float](repeating: 0, count: count) }
            let status: OSStatus = scratch.withUnsafeMutableBytes { raw -> OSStatus in
                guard let dest = raw.baseAddress else { return -1 }
                return CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: count * MemoryLayout<Float>.size, destination: dest)
            }
            guard status == kCMBlockBufferNoErr else { continue }
            var skip = 0
            if first {
                first = false
                // A first buffer that begins before the place asked (a packet's edge)
                // loses that much; one that begins after it is silence until there.
                let pts = CMSampleBufferGetPresentationTimeStamp(sb).seconds
                if pts.isFinite {
                    let off = Int(((pts - start) * sr).rounded())
                    if off < 0 { skip = min(n, -off) } else if off > 0, off < Int(sr) {
                        l.append(contentsOf: [Float](repeating: 0, count: off))
                        r.append(contentsOf: [Float](repeating: 0, count: off))
                    }
                }
            }
            let second = channels > 1 ? 1 : 0
            var i = skip
            while i < n {
                l.append(scratch[i * channels])
                r.append(scratch[i * channels + second])
                i += 1
            }
        }
        guard reader.status == .completed, sr > 0 else { return nil }
        let most = Int((seconds * sr).rounded())
        if l.count > most {
            l.removeLast(l.count - most)
            r.removeLast(r.count - most)
        }
        return (l, r, sr)
    }
}

/// What KaonaStretch has made ahead, between its queue (it writes) and the sound's
/// own thread (it reads): two channels in a ring, a short lock around each move.
/// The sound's thread gives it its level (PaulStretch's output is quieter than the
/// song: 1.5, as the desktop and FxSmear), the song's own chain as it plays (the
/// equalizer, the reverb, the visualizer's levels: EqTap), then the page's volume.
private final class StretchRing {
    static let level: Float = 1.5
    let rate: Double
    private let cap: Int
    private let l: UnsafeMutablePointer<Float>
    private let r: UnsafeMutablePointer<Float>
    private let lock: UnsafeMutablePointer<os_unfair_lock>
    private var head = 0
    private var count = 0
    private var epoch = 0
    private var start: Double = 0       // the session's place in the song, in seconds
    private var factor: Double = 1
    private var played = 0              // samples heard since the session's start
    private var started = false
    private var finished = false
    private var run = false
    private var volume: Float = 1
    private var gain: Float = 0         // the sound thread's own: the level it left
    private var holes = 0
    private let chain = EqTap()

    init(rate: Double, seconds: Double) {
        self.rate = rate
        cap = max(4096, Int(rate * seconds))
        l = UnsafeMutablePointer<Float>.allocate(capacity: cap)
        r = UnsafeMutablePointer<Float>.allocate(capacity: cap)
        l.initialize(repeating: 0, count: cap)
        r.initialize(repeating: 0, count: cap)
        lock = UnsafeMutablePointer<os_unfair_lock>.allocate(capacity: 1)
        lock.initialize(to: os_unfair_lock())
        chain.prepare(rate: rate)
    }

    deinit {
        l.deallocate()
        r.deallocate()
        lock.deallocate()
    }

    /// Another session (a seek, another stretch): what was made goes, the song's time starts from `start`.
    func reset(epoch e: Int, start s: Double, factor f: Double) {
        os_unfair_lock_lock(lock)
        epoch = e
        start = s
        factor = f
        head = 0
        count = 0
        played = 0
        started = false
        finished = false
        os_unfair_lock_unlock(lock)
    }

    /// How many samples to make now to be `ahead` in front; -1: another session's.
    func room(epoch e: Int, ahead: Int) -> Int {
        os_unfair_lock_lock(lock)
        defer { os_unfair_lock_unlock(lock) }
        guard e == epoch else { return -1 }
        return max(0, min(cap, ahead) - count)
    }

    func write(_ a: UnsafePointer<Float>, _ b: UnsafePointer<Float>, _ n: Int, epoch e: Int) {
        let size = MemoryLayout<Float>.size
        os_unfair_lock_lock(lock)
        defer { os_unfair_lock_unlock(lock) }
        guard e == epoch, n > 0, n <= cap - count else { return }
        let at = (head + count) % cap
        let first = min(n, cap - at)
        memcpy(l + at, a, first * size)
        memcpy(r + at, b, first * size)
        if n > first {
            memcpy(l, a + first, (n - first) * size)
            memcpy(r, b + first, (n - first) * size)
        }
        count += n
        started = true
    }

    func finish(epoch e: Int) {
        os_unfair_lock_lock(lock)
        if e == epoch { finished = true }
        os_unfair_lock_unlock(lock)
    }

    func set(run on: Bool) { os_unfair_lock_lock(lock); run = on; os_unfair_lock_unlock(lock) }
    func set(volume v: Float) { os_unfair_lock_lock(lock); volume = max(0, min(1, v)); os_unfair_lock_unlock(lock) }

    /// Where the song is, how many times it is stretched, what waits, whether all of it was made, and heard.
    func look() -> (position: Double, factor: Double, buffered: Int, finished: Bool, ended: Bool) {
        os_unfair_lock_lock(lock)
        defer { os_unfair_lock_unlock(lock) }
        return (start + Double(played) / (factor * rate), factor, count, finished, finished && count == 0)
    }

    /// The holes since the last time asked: the sound's thread found nothing to play.
    func takeHoles() -> Int {
        os_unfair_lock_lock(lock)
        defer { os_unfair_lock_unlock(lock) }
        let h = holes
        holes = 0
        return h
    }

    /// The sound's thread (AVAudioSourceNode's block).
    func render(_ abl: UnsafeMutablePointer<AudioBufferList>, frames: Int) {
        let list = UnsafeMutableAudioBufferListPointer(abl)
        guard frames > 0, list.count >= 2,
              let a = list[0].mData?.assumingMemoryBound(to: Float.self),
              let b = list[1].mData?.assumingMemoryBound(to: Float.self) else {
            for buffer in list { if let p = buffer.mData { memset(p, 0, Int(buffer.mDataByteSize)) } }
            return
        }
        let size = MemoryLayout<Float>.size
        os_unfair_lock_lock(lock)
        let from = gain
        let to: Float = run ? volume : 0
        var n = 0
        // Paused: one last buffer glides down, then nothing is taken.
        if run || from > 0.0001 {
            n = min(frames, count)
            let first = min(n, cap - head)
            if first > 0 {
                memcpy(a, l + head, first * size)
                memcpy(b, r + head, first * size)
            }
            if n > first {
                memcpy(a + first, l, (n - first) * size)
                memcpy(b + first, r, (n - first) * size)
            }
            head = (head + n) % cap
            count -= n
            played += n
            if n < frames, run, started, !finished { holes += 1 }
        }
        os_unfair_lock_unlock(lock)
        if n < frames {
            vDSP_vclr(a + n, 1, vDSP_Length(frames - n))
            vDSP_vclr(b + n, 1, vDSP_Length(frames - n))
        }
        if n > 0 {
            var k = Self.level
            vDSP_vsmul(a, 1, &k, a, 1, vDSP_Length(n))
            vDSP_vsmul(b, 1, &k, b, 1, vDSP_Length(n))
        }
        chain.render(list, frames: frames)
        var step = (to - from) / Float(frames)
        var g = from
        vDSP_vrampmul(a, 1, &g, &step, a, 1, vDSP_Length(frames))
        g = from
        vDSP_vrampmul(b, 1, &g, &step, b, 1, vDSP_Length(frames))
        gain = to
    }
}

/// One session on the work queue: a start in the song, a stretch, its kernel.
private final class StretchRun {
    let epoch: Int
    let source: StretchSource
    let ring: StretchRing
    let kernel: PaulStretchKernel
    let chunk: Int
    let outL: UnsafeMutablePointer<Float>
    let outR: UnsafeMutablePointer<Float>
    var next: Int64                     // the song's next sample to read
    var inputDone = false
    var finished = false
    var said = false                    // its first sound was told
    var fails = 0
    var retryAt = Date.distantPast

    init(epoch: Int, source: StretchSource, ring: StretchRing, kernel: PaulStretchKernel, next: Int64) {
        self.epoch = epoch
        self.source = source
        self.ring = ring
        self.kernel = kernel
        self.next = next
        chunk = max(1024, Int(source.rate * KaonaStretch.chunkSeconds))
        outL = UnsafeMutablePointer<Float>.allocate(capacity: chunk)
        outR = UnsafeMutablePointer<Float>.allocate(capacity: chunk)
    }

    deinit {
        outL.deallocate()
        outR.deallocate()
    }
}

private enum StretchOpened {
    case source(StretchSource, temp: URL?)
    case refused(String)
}

/// « Stretched » past AVPlayer's slowest rate (32 times), up to 200: the song
/// decoded here and stretched by PaulStretch itself, as stretch-engine.js does
/// on the desktop.
///
/// - The song's samples: AVAudioFile for a file of the phone (its folders, the
///   offline songs), AVAssetReader for a file it does not open. A server's song
///   is downloaded to the caches first (AVAssetReader takes no http address),
///   whole, and removed when the song changes: silence meanwhile, the page
///   told « waiting ». An HLS stream is not a file: refused, and the page says
///   so (KaonaAudio: AVPlayer's own stretch for that song).
/// - The stretched sound is made on a queue of its own, 1.5 s at a time, 8 s
///   ahead, into a ring; the kernel holds about one window of the song.
/// - An AVAudioSourceNode plays the ring (not a player node with buffers
///   scheduled ahead: the equalizer, the reverb and the visualizer's levels are
///   then the song's chain as it sounds, a change is heard at once, and the
///   song's time is counted on the samples heard, exactly).
/// - Paused, nothing is taken from the ring, so nothing more is made.
///
/// Everything here is called on the main queue (KaonaAudio); its words go back
/// through `onEvent`, on the main queue too.
final class KaonaStretch {
    static let shared = KaonaStretch()
    static let chunkSeconds = 1.5
    static let aheadSeconds = 8.0

    enum Event {
        case ready                          // its first sound is there: it plays, or waits for play()
        case refused(String, at: Double)    // not stretched here; `at`: where it had got to, or was to start
        case ended                          // the song's end was heard
        case tick                           // twice a second while it plays
    }

    private enum Phase { case idle, preparing, ready }

    var onEvent: ((String, Event) -> Void)?
    /// A fixed seed for the tests; 0: drawn for each session.
    var seed: UInt32 = 0

    private let engine = AVAudioEngine()
    private var node: AVAudioSourceNode?
    private let work = DispatchQueue(label: "kaona.stretch", qos: .userInitiated)
    private var pumpTimer: DispatchSourceTimer?
    private var poll: Timer?
    private var phase = Phase.idle
    private(set) var src = ""
    private var wantPlay = false
    private var factor: Double = 100
    private var window: Double = 0.4
    private var startAt: Double = 0
    private var level: Float = 1
    private var source: StretchSource?
    private var ring: StretchRing?
    private var temp: URL?
    private var opening: Task<Void, Never>?
    private var pending: (url: URL, headers: [String: String])?    // a song not opened yet (it waits, paused)
    private var retuning: DispatchWorkItem?
    private var holes = 0
    private var holesSaid = Date.distantPast
    // A session: one start in the song, one stretch. `token` is the main queue's, `live` everyone's.
    private var token = 0
    private let liveLock = NSLock()
    private var liveToken = 0
    private var run: StretchRun?            // the work queue's own
    private var offline = false             // the simulator's tests: no output device
    private var drained = false             // … and the engine emptied by a timer, as a device would

    private static let tempDir: URL = {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
        return base.appendingPathComponent("kaona-stretch", isDirectory: true)
    }()

    private init() {
        NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            // Another output (headphones, AirPlay, another sample rate): the engine stopped. A moment
            // later: headphones pulled pause the song first (KaonaAudio.routeChanged), nothing to start then.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                guard let self = self, self.phase == .ready, self.wantPlay, !self.offline, !self.engine.isRunning else { return }
                kaonaLog("audio natif : stretched : sortie changée, moteur relancé")
                if !self.startEngine() { self.refuse("moteur audio") }
            }
        }
        // What a closed app left behind.
        let dir = Self.tempDir
        DispatchQueue.global(qos: .utility).async { try? FileManager.default.removeItem(at: dir) }
    }

    private func setLive(_ t: Int) { liveLock.lock(); liveToken = t; liveLock.unlock() }
    private var live: Int { liveLock.lock(); defer { liveLock.unlock() }; return liveToken }
    private static func f1(_ v: Double) -> String { String(format: "%.1f", v) }

    // ----- what KaonaAudio asks ----------------------------------------------------------

    /// It has a song (it prepares it or plays it).
    var engaged: Bool { phase != .idle }
    /// Its first sound is there: the time and the state are its own from here.
    var ready: Bool { phase == .ready }
    /// The song is being opened (a server's song is coming to the phone).
    var busy: Bool { phase == .preparing && opening != nil }
    var playing: Bool { phase == .ready && wantPlay }
    /// Where the song is, in the song's seconds (the last window's tail is still the song's end).
    var position: Double {
        let at = phase == .ready ? (ring?.look().position ?? startAt) : startAt
        let d = duration
        return d > 0 ? min(at, d) : at
    }
    /// The song's length, in seconds; 0 unknown.
    var duration: Double {
        guard let s = source, s.frames > 0, s.rate > 0 else { return 0 }
        return Double(s.frames) / s.rate
    }
    /// The song's seconds per second, as it sounds now.
    var rate: Double { 1 / max(1, phase == .ready ? (ring?.look().factor ?? factor) : factor) }
    var volume: Float {
        get { level }
        set { level = newValue; ring?.set(volume: newValue) }
    }

    /// A song, from `at` seconds: opened away from here, then `.ready` or `.refused`.
    func begin(src: String, url: URL, headers: [String: String], at: Double, stretch: Double, window w: Double, volume: Float, play: Bool) {
        stop("autre titre")
        self.src = src
        phase = .preparing
        wantPlay = play
        factor = max(1, min(KaonaFx.stretchMax, stretch))
        window = w
        startAt = max(0, at.isFinite ? at : 0)
        level = volume
        holes = 0
        token += 1
        setLive(token)
        pending = (url, headers)
        // A server's song is downloaded whole: not for a song that only waits, paused (the one put
        // back when the app starts, on mobile data). A file of the phone is opened at once.
        if play || url.isFileURL { open() }
    }

    private func open() {
        guard let p = pending, phase == .preparing else { return }
        pending = nil
        let tk = token, from = startAt
        opening = Task.detached(priority: .userInitiated) {
            let got = await KaonaStretch.open(url: p.url, headers: p.headers, at: from)
            DispatchQueue.main.async { KaonaStretch.shared.opened(tk, got) }
        }
    }

    func play() {
        wantPlay = true
        if phase == .preparing { open() }
        guard phase == .ready else { return }
        if !startEngine() { refuse("moteur audio") }
    }

    func pause() {
        wantPlay = false
        guard phase == .ready else { return }
        ring?.set(run: false)
        // After the last buffer's glide; nothing is taken from the ring meanwhile.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
            guard let self = self, !self.wantPlay, !self.offline, self.engine.isRunning else { return }
            self.engine.pause()
        }
    }

    func seek(to t: Double) {
        guard phase != .idle else { return }
        var at = max(0, t.isFinite ? t : 0)
        let d = duration
        if d > 0 { at = min(at, d) }
        if phase == .preparing { startAt = at; return }
        retuning?.cancel()
        retuning = nil
        session(at: at)
    }

    /// Another stretch or another window: the song starts again where it is, once the slider rests.
    func retune(stretch: Double, window w: Double) {
        let f = max(1, min(KaonaFx.stretchMax, stretch))
        guard phase != .idle, abs(f - factor) > 0.001 || abs(w - window) > 0.0005 else { return }
        factor = f
        window = w
        guard phase == .ready else { return }
        retuning?.cancel()
        let item = DispatchWorkItem { [weak self] in
            guard let self = self, self.phase == .ready else { return }
            self.retuning = nil
            let at = self.position
            self.session(at: at)
            kaonaLog("audio natif : stretched réglé ×\(Self.f1(self.factor)), fenêtre \(self.window) s, à \(Self.f1(at)) s")
        }
        retuning = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: item)
    }

    /// The song is let go. `why` goes to the journal (empty: nothing said).
    func stop(_ why: String) {
        guard phase != .idle else { return }
        let was = phase, at = position
        opening?.cancel()
        opening = nil
        pending = nil
        retuning?.cancel()
        retuning = nil
        poll?.invalidate()
        poll = nil
        pumpTimer?.cancel()
        pumpTimer = nil
        token += 1
        setLive(token)
        ring?.set(run: false)
        let gone = temp
        temp = nil
        work.async { [weak self] in
            self?.run = nil
            if let t = gone { try? FileManager.default.removeItem(at: t) }
        }
        if was == .ready, !why.isEmpty { kaonaLog("audio natif : stretched arrêté à \(Self.f1(at)) s (\(why))") }
        source = nil
        ring = nil
        src = ""
        phase = .idle
        wantPlay = false
        // The engine after the last buffer's glide; kept running when another song takes over at once.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
            guard let self = self, self.phase == .idle else { return }
            self.engine.stop()
            if let n = self.node { self.engine.detach(n); self.node = nil }
        }
    }

    // ----- the song's samples --------------------------------------------------------------

    private static func isHLS(_ url: URL) -> Bool {
        let path = url.path.lowercased()
        return path.hasSuffix(".m3u8") || path.hasSuffix(".m3u") || url.absoluteString.lowercased().contains("m3u8")
            || url.pathComponents.contains(where: { $0.lowercased() == "hls" })
    }

    private static func open(url: URL, headers: [String: String], at: Double) async -> StretchOpened {
        if url.isFileURL {
            if let f = StretchFile(url: url, kind: "fichier") { return .source(f, temp: nil) }
            if let r = await reader(url: url, headers: [:], kind: "fichier lu par AVAssetReader", at: at) { return .source(r, temp: nil) }
            return .refused("fichier illisible")
        }
        let scheme = (url.scheme ?? "").lowercased()
        guard scheme == "http" || scheme == "https" else { return .refused("adresse « \(scheme) »") }
        // An HLS stream (some SoundCloud songs) is not a file to read.
        if isHLS(url) { return .refused("flux HLS") }
        // Not AVAssetReader on the address: it refuses any asset that is not a file (error -11838,
        // « Cannot initialize an instance of AVAssetReader with an asset at non-local URL », seen on
        // macOS 26 and in the iOS 27 simulator, 13 Nov.). The song comes to the caches first.
        guard let file = await download(url: url, headers: headers) else { return .refused(Task.isCancelled ? "abandonné" : "téléchargement impossible") }
        if let f = StretchFile(url: file, kind: "téléchargement temporaire") { return .source(f, temp: file) }
        if let r = await reader(url: file, headers: [:], kind: "téléchargement temporaire lu par AVAssetReader", at: at) { return .source(r, temp: file) }
        try? FileManager.default.removeItem(at: file)
        return .refused("format illisible")
    }

    private static func reader(url: URL, headers: [String: String], kind: String, at: Double) async -> StretchReader? {
        // Precise timing: a compressed stream's place by its bitrate alone may be seconds off.
        var opts: [String: Any] = [AVURLAssetPreferPreciseDurationAndTimingKey: true]
        if !headers.isEmpty { opts["AVURLAssetHTTPHeaderFieldsKey"] = headers }
        let asset = AVURLAsset(url: url, options: opts)
        guard let track = try? await asset.loadTracks(withMediaType: .audio).first,
              let length = try? await asset.load(.duration) else { return nil }
        let seconds = length.seconds
        // The reading blocks: on a queue of its own, not the tasks' threads.
        return await withCheckedContinuation { (c: CheckedContinuation<StretchReader?, Never>) in
            DispatchQueue.global(qos: .userInitiated).async {
                c.resume(returning: StretchReader(asset: asset, track: track, seconds: seconds, kind: kind, at: at))
            }
        }
    }

    private static func download(url: URL, headers: [String: String]) async -> URL? {
        var req = URLRequest(url: url)
        for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
        let asked = Date()
        guard let (file, response) = try? await URLSession.shared.download(for: req) else { return nil }
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            try? FileManager.default.removeItem(at: file)
            return nil
        }
        // AVFoundation looks at the name: the type the server says, else the address's.
        let types = ["audio/flac": "flac", "audio/x-flac": "flac", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/mp4": "m4a", "audio/x-m4a": "m4a",
                     "audio/aac": "aac", "audio/wav": "wav", "audio/x-wav": "wav", "audio/aiff": "aiff", "audio/x-aiff": "aiff", "audio/ogg": "ogg", "audio/opus": "opus"]
        var ext = types[(http.mimeType ?? "").lowercased()] ?? url.pathExtension.lowercased()
        if ext.isEmpty || ext.count > 5 { ext = "bin" }
        let dest = tempDir.appendingPathComponent(UUID().uuidString + "." + ext)
        do {
            try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
            try FileManager.default.moveItem(at: file, to: dest)
        } catch {
            try? FileManager.default.removeItem(at: file)
            return nil
        }
        let size = ((try? FileManager.default.attributesOfItem(atPath: dest.path))?[.size] as? NSNumber)?.int64Value ?? 0
        kaonaLog("audio natif : stretched : titre téléchargé pour l'étirement (\(size / 1024) Ko, .\(ext), \(f1(Date().timeIntervalSince(asked))) s)")
        return dest
    }

    private func opened(_ tk: Int, _ got: StretchOpened) {
        guard tk == token, phase == .preparing else {
            // Another song meanwhile: what was downloaded for this one goes.
            if case .source(_, let t?) = got { try? FileManager.default.removeItem(at: t) }
            return
        }
        opening = nil
        switch got {
        case .refused(let why):
            refuse(why)
        case .source(let s, let t):
            source = s
            temp = t
            let made = StretchRing(rate: s.rate, seconds: Self.aheadSeconds + 2 * Self.chunkSeconds + 1)
            made.set(volume: level)
            ring = made
            guard build(made) else { refuse("moteur audio"); return }
            session(at: startAt)
            let timer = DispatchSource.makeTimerSource(queue: work)
            timer.schedule(deadline: .now() + 0.25, repeating: 0.25)
            timer.setEventHandler { [weak self] in self?.pump() }
            timer.resume()
            pumpTimer = timer
        }
    }

    /// Not stretched here: KaonaAudio gives the song back to the queue's player.
    private func refuse(_ why: String) {
        // Before its first sound too: a seek made meanwhile came here alone (`startAt`).
        let s = src, at = position
        kaonaLog("audio natif : stretched refusé (\(why))")
        stop("")
        onEvent?(s, .refused(why, at: at))
    }

    // ----- the stretched sound, made ahead ---------------------------------------------------

    /// From `t` in the song with the stretch and the window of now: what was made goes.
    private func session(at t: Double) {
        guard let source = source, let ring = ring else { return }
        token += 1
        setLive(token)
        let tk = token, f = factor
        startAt = t
        ring.reset(epoch: tk, start: t, factor: f)
        let size = PaulStretchKernel.window(seconds: window, rate: source.rate)
        let sd = seed != 0 ? seed : UInt32.random(in: 1...UInt32.max)
        work.async { [weak self] in
            guard let self = self else { return }
            let kernel = PaulStretchKernel(rate: source.rate, stretch: f, window: size, seed: sd)
            self.run = StretchRun(epoch: tk, source: source, ring: ring, kernel: kernel, next: Int64((t * source.rate).rounded()))
            self.pump()
        }
    }

    /// On the work queue: the ring filled up to 8 s ahead, the song read as the window needs it.
    private func pump() {
        guard let r = run, r.epoch == live, !r.finished, Date() >= r.retryAt else { return }
        let ahead = Int(r.source.rate * Self.aheadSeconds)
        while r.epoch == live {
            let room = r.ring.room(epoch: r.epoch, ahead: ahead)
            if room < min(r.chunk, ahead) / 2 { return }
            // The song read past every window this chunk makes, by more than its last 50 ms: a window
            // that touches the song's end is then known to (the end glides to silence, as the page's
            // kernel does with the whole song in hand).
            let need = r.kernel.n + r.kernel.endFade + Int(Double(r.chunk + r.kernel.half) / r.kernel.stretch) + 1
            while r.kernel.inLeft < need && !r.inputDone {
                let want = max(r.kernel.n, Int(r.source.rate))
                guard let b = r.source.read(from: r.next, count: want) else {
                    // A server that stopped answering: three tries, then the queue's player has the song back.
                    r.fails += 1
                    r.retryAt = Date().addingTimeInterval(2)
                    if r.fails >= 3 {
                        let e = r.epoch
                        r.finished = true
                        DispatchQueue.main.async { [weak self] in
                            guard let self = self, e == self.token else { return }
                            self.refuse("lecture du titre interrompue")
                        }
                    }
                    return
                }
                r.fails = 0
                r.inputDone = b.l.count < want
                r.kernel.append(b.l, b.r, last: r.inputDone)
                r.next += Int64(b.l.count)
            }
            let n = r.kernel.next(r.outL, r.outR, most: min(r.chunk, room))
            if n > 0 {
                r.ring.write(r.outL, r.outR, n, epoch: r.epoch)
                if !r.said {
                    r.said = true
                    let e = r.epoch
                    DispatchQueue.main.async { [weak self] in self?.sounded(e) }
                }
            }
            if r.kernel.done {
                r.finished = true
                r.ring.finish(epoch: r.epoch)
                if !r.said {
                    // Nothing to stretch (the song's very end): it ends at once.
                    r.said = true
                    let e = r.epoch
                    DispatchQueue.main.async { [weak self] in self?.sounded(e) }
                }
                return
            }
            if n == 0 { return }
        }
    }

    /// A session's first sound is in the ring.
    private func sounded(_ e: Int) {
        guard e == token, phase == .preparing, let source = source else { return }
        phase = .ready
        kaonaLog("audio natif : stretched démarré ×\(Self.f1(factor)), fenêtre \(window) s, source \(source.kind), \(Int(source.rate)) Hz, à \(Self.f1(startAt)) s sur \(Self.f1(duration)) s, \(wantPlay ? "en lecture" : "en pause")")
        if wantPlay, !startEngine() { refuse("moteur audio"); return }
        if !offline || drained {
            poll = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.polled() }
        }
        onEvent?(src, .ready)
    }

    private func polled() {
        guard phase == .ready, let ring = ring else { return }
        let s = ring.look()
        holes += ring.takeHoles()
        if holes > 0, Date().timeIntervalSince(holesSaid) > 10 {
            holesSaid = Date()
            kaonaLog("audio natif : stretched en retard (\(holes) trou(s) dans le son, \(Self.f1(Double(s.buffered) / ring.rate)) s d'avance)")
            holes = 0
        }
        if s.ended { onEvent?(src, .ended); return }
        if wantPlay { onEvent?(src, .tick) }
    }

    // ----- the sound ---------------------------------------------------------------------------

    private func build(_ ring: StretchRing) -> Bool {
        if let old = node {
            engine.detach(old)
            node = nil
        }
        guard let format = AVAudioFormat(standardFormatWithSampleRate: ring.rate, channels: 2) else { return false }
        #if targetEnvironment(simulator)
        if offline {
            engine.stop()
            do { try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 4096) } catch { return false }
        }
        #endif
        // The category the songs play in (KaonaAudio.activateSession), before the engine looks at the output.
        if !offline { try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: []) }
        let made = AVAudioSourceNode(format: format) { _, _, frames, abl -> OSStatus in
            ring.render(abl, frames: Int(frames))
            return noErr
        }
        engine.attach(made)
        engine.connect(made, to: engine.mainMixerNode, format: format)
        node = made
        return true
    }

    private func startEngine() -> Bool {
        ring?.set(run: true)
        if engine.isRunning { return true }
        engine.prepare()
        do { try engine.start() } catch {
            kaonaLog("audio natif : stretched : moteur audio refusé (\(error.localizedDescription))")
            return false
        }
        return true
    }
}

#if targetEnvironment(simulator)
// The simulator only, and never a sound: with KAONA_STRETCH_TEST=<a JSON file> in
// the app's environment, the songs it lists go through KaonaStretch with its engine
// in the offline mode (no output device) and what would be heard is written as raw
// float32 (left, right), to be compared with paulstretch-core.js. Each case:
// { "src", "stretch", "window", "seed", "seconds", "at", "out", "reverb" }.
extension KaonaStretch {
    private static var drain: Timer?

    /// For KaonaAudio's own test (routeTest): the engine in its offline mode, and a timer that takes
    /// what it renders as a device would (ten times faster), to nowhere.
    static func silentEngine(_ on: Bool) {
        drain?.invalidate()
        drain = nil
        shared.offline = on
        shared.drained = on
        shared.seed = on ? 7 : 0
        guard on else {
            shared.engine.stop()
            shared.engine.disableManualRenderingMode()
            return
        }
        drain = Timer.scheduledTimer(withTimeInterval: 0.01, repeats: true) { _ in
            let e = shared.engine
            guard e.isInManualRenderingMode, e.isRunning,
                  let buf = AVAudioPCMBuffer(pcmFormat: e.manualRenderingFormat, frameCapacity: 4096) else { return }
            _ = try? e.renderOffline(4096, to: buf)
        }
    }

    static func selfTest() {
        guard let path = ProcessInfo.processInfo.environment["KAONA_STRETCH_TEST"],
              let data = FileManager.default.contents(atPath: path),
              let cases = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]], !cases.isEmpty else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { shared.testCase(cases, 0, log: path + ".log") }
    }

    private func testSay(_ log: String, _ line: String) {
        NSLog("%@", "stretched, essai : " + line)
        kaonaLog("stretched, essai : " + line)
        let old = (try? String(contentsOfFile: log, encoding: .utf8)) ?? ""
        try? (old + line + "\n").write(toFile: log, atomically: true, encoding: .utf8)
    }

    private func testCase(_ cases: [[String: Any]], _ i: Int, log: String) {
        let saved = onEvent
        guard i < cases.count else {
            offline = false
            seed = 0
            engine.stop()
            engine.disableManualRenderingMode()
            testSay(log, "fini")
            return
        }
        let c = cases[i]
        let num = { (k: String, d: Double) -> Double in (c[k] as? Double) ?? (c[k] as? Int).map(Double.init) ?? d }
        let srcText = c["src"] as? String ?? ""
        let out = c["out"] as? String ?? ""
        guard let url = srcText.hasPrefix("/") ? URL(fileURLWithPath: srcText) : URL(string: srcText) else { testCase(cases, i + 1, log: log); return }
        let k = num("stretch", 100), w = num("window", 0.4), seconds = num("seconds", 10), at = num("at", 0)
        let reverb = c["reverb"] as? Bool ?? false
        // The reverb for the chain only: the app's own songs are not to be taken meanwhile.
        KaonaFx.shared.set(["rate": 1.0, "smear": false, "reverb": reverb, "wet": 0.45, "direct": 0.725])
        offline = true
        seed = UInt32(max(0, num("seed", 7)))
        let next = { [weak self] in
            guard let self = self else { return }
            self.onEvent = saved
            self.stop("essai")
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.testCase(cases, i + 1, log: log) }
        }
        onEvent = { [weak self] _, event in
            guard let self = self else { return }
            switch event {
            case .refused(let why, _):
                self.testSay(log, "cas \(i) : refusé (\(why)) pour \(srcText)")
                self.onEvent = saved
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.testCase(cases, i + 1, log: log) }
            case .ready:
                guard let ring = self.ring, let source = self.source else { next(); return }
                let kind = source.kind, rate = source.rate, length = self.duration
                let engine = self.engine
                DispatchQueue.global(qos: .userInitiated).async {
                    let format = engine.manualRenderingFormat
                    let wanted = Int(seconds * format.sampleRate)
                    var bytes = Data()
                    var total = 0
                    var failure = ""
                    if let buf = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: engine.manualRenderingMaximumFrameCount) {
                        while total < wanted {
                            // Offline, the engine asks faster than the stretch is made: it waits for the ring.
                            var waited = 0
                            var s = ring.look()
                            while s.buffered < 4096 && !s.finished && waited < 3000 { usleep(5000); waited += 1; s = ring.look() }
                            if s.ended { break }
                            if s.buffered < 4096 && !s.finished { failure = "rien dans l'anneau après 15 s"; break }
                            let ask = AVAudioFrameCount(min(4096, max(1, s.buffered)))
                            guard let status = try? engine.renderOffline(ask, to: buf), status == .success, let ch = buf.floatChannelData else { failure = "rendu hors ligne refusé"; break }
                            let n = Int(buf.frameLength)
                            var inter = [Float](repeating: 0, count: n * 2)
                            for j in 0..<n { inter[2 * j] = ch[0][j]; inter[2 * j + 1] = ch[format.channelCount > 1 ? 1 : 0][j] }
                            inter.withUnsafeBufferPointer { bytes.append($0) }
                            total += n
                        }
                    } else { failure = "pas de tampon" }
                    let wrote = !out.isEmpty && ((try? bytes.write(to: URL(fileURLWithPath: out))) != nil)
                    DispatchQueue.main.async {
                        let s = ring.look()
                        self.testSay(log, "cas \(i) : ×\(k) fenêtre \(w) s graine \(self.seed), source \(kind), \(Int(rate)) Hz, durée \(Self.f1(length)) s, depuis \(at) s : \(total) échantillons rendus à \(Int(format.sampleRate)) Hz, position \(String(format: "%.4f", s.position)) s, trous \(ring.takeHoles()), égaliseur \(KaonaEq.shared.on), réverbération \(reverb), écrit \(wrote) \(out) \(failure)")
                        next()
                    }
                }
            default: break
            }
        }
        testSay(log, "cas \(i) : \(srcText)")
        begin(src: srcText, url: url, headers: [:], at: at, stretch: k, window: w, volume: 1, play: true)
    }
}
#endif
