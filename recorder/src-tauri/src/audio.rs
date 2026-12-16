//! Stereo capture: system audio (loopback of the default output device) on the left channel, the default
//! microphone on the right. Each source is downmixed to mono and resampled to 48 kHz in its callback; a writer
//! thread interleaves both into a 16-bit stereo WAV on a wall clock, so a source that delivers nothing (WASAPI
//! loopback is silent between sounds) becomes silence instead of stalling the other channel.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample, Stream, StreamConfig};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

const RATE: u32 = 48_000;
/// The writer trails the wall clock by this much so late audio callbacks aren't padded with silence.
const LATENCY: f64 = 0.25;

/// Peak levels since the last read (f32 bits; non-negative floats order like their bits, so fetch_max works).
pub type Levels = Arc<[AtomicU32; 2]>;

pub fn take_levels(levels: &Levels) -> [f32; 2] {
    [0, 1].map(|i| f32::from_bits(levels[i].swap(0, Ordering::Relaxed)))
}

struct Sink {
    queue: Arc<Mutex<VecDeque<f32>>>,
    level: Levels,
    ch: usize,
    step: f64,
    pos: f64,
    prev: f32,
}

impl Sink {
    /// Downmix interleaved frames to mono, linearly resample to RATE, append to the queue.
    fn push(&mut self, frames: impl Iterator<Item = f32>) {
        let mut q = self.queue.lock().unwrap();
        let mut peak = 0f32;
        for x in frames {
            peak = peak.max(x.abs());
            while self.pos < 1.0 {
                q.push_back(self.prev + (x - self.prev) * self.pos as f32);
                self.pos += self.step;
            }
            self.pos -= 1.0;
            self.prev = x;
        }
        self.level[self.ch].fetch_max(peak.min(1.0).to_bits(), Ordering::Relaxed);
    }
}

fn build<T>(dev: &cpal::Device, cfg: StreamConfig, mut sink: Sink) -> Result<Stream, String>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let n = cfg.channels as usize;
    dev.build_input_stream::<T, _, _>(
        cfg,
        move |data: &[T], _| sink.push(data.chunks(n).map(|f| f.iter().map(|s| s.to_sample::<f32>()).sum::<f32>() / n as f32)),
        |e| eprintln!("audio stream error: {e}"),
        None,
    )
    .map_err(|e| e.to_string())
}

/// `loopback`: capture what the device plays (input stream on an output device: WASAPI loopback on Windows,
/// a CoreAudio process tap on macOS 14.6+).
fn open(dev: cpal::Device, loopback: bool, ch: usize, level: &Levels) -> Result<(Stream, Arc<Mutex<VecDeque<f32>>>), String> {
    let cfg = if loopback { dev.default_output_config() } else { dev.default_input_config() }.map_err(|e| e.to_string())?;
    let queue = Arc::new(Mutex::new(VecDeque::new()));
    let sink = Sink { queue: queue.clone(), level: level.clone(), ch, step: cfg.sample_rate() as f64 / RATE as f64, pos: 0.0, prev: 0.0 };
    macro_rules! b {
        ($t:ty) => {
            build::<$t>(&dev, cfg.config(), sink)
        };
    }
    let stream = match cfg.sample_format() {
        SampleFormat::F32 => b!(f32),
        SampleFormat::F64 => b!(f64),
        SampleFormat::I16 => b!(i16),
        SampleFormat::I32 => b!(i32),
        SampleFormat::I8 => b!(i8),
        SampleFormat::U16 => b!(u16),
        SampleFormat::U8 => b!(u8),
        f => Err(format!("unsupported sample format {f:?}")),
    }?;
    stream.play().map_err(|e| e.to_string())?;
    Ok((stream, queue))
}

pub struct Session {
    pub stop: Arc<AtomicBool>,
    pub levels: Levels,
    pub started: Instant,
    pub handle: std::thread::JoinHandle<Result<PathBuf, String>>,
}

/// Start recording into `path`. Returns once both streams run (or with the reason they couldn't start).
pub fn start(path: PathBuf) -> Result<Session, String> {
    let stop = Arc::new(AtomicBool::new(false));
    let levels: Levels = Arc::new([AtomicU32::new(0), AtomicU32::new(0)]);
    let (ready_tx, ready_rx) = mpsc::channel();
    let (st, lv) = (stop.clone(), levels.clone());
    // Streams live on this thread for their whole life (cpal streams aren't Send on every platform).
    let handle = std::thread::spawn(move || {
        let host = cpal::default_host();
        let opened = (|| {
            let out = host.default_output_device().ok_or("No audio output device to capture system audio from.")?;
            let mic = host.default_input_device().ok_or("No microphone found.")?;
            let sys = open(out, true, 0, &lv).map_err(|e| format!("System audio capture failed: {e}"))?;
            let mic = open(mic, false, 1, &lv).map_err(|e| format!("Microphone capture failed: {e}"))?;
            Ok::<_, String>([sys, mic])
        })();
        let streams = match opened {
            Ok(s) => s,
            Err(e) => {
                let _ = ready_tx.send(Err(e.clone()));
                return Err(e);
            }
        };
        let spec = hound::WavSpec { channels: 2, sample_rate: RATE, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
        let mut wav = match hound::WavWriter::create(&path, spec) {
            Ok(w) => w,
            Err(e) => {
                let _ = ready_tx.send(Err(e.to_string()));
                return Err(e.to_string());
            }
        };
        let _ = ready_tx.send(Ok(()));
        let s16 = |x: Option<f32>| (x.unwrap_or(0.0).clamp(-1.0, 1.0) * i16::MAX as f32) as i16;
        let t0 = Instant::now();
        let mut written = 0u64;
        loop {
            let stopping = st.load(Ordering::Relaxed);
            if !stopping {
                std::thread::sleep(Duration::from_millis(50));
            }
            let [mut l, mut r] = [0, 1].map(|i| streams[i].1.lock().unwrap());
            let due = if stopping {
                l.len().max(r.len()) as u64
            } else {
                (((t0.elapsed().as_secs_f64() - LATENCY).max(0.0) * RATE as f64) as u64).saturating_sub(written)
            };
            // A source running ahead (clock drift) is trimmed so the channels stay aligned.
            for q in [&mut l, &mut r] {
                let max = due as usize + RATE as usize / 4;
                if q.len() > max {
                    let n = q.len() - max;
                    q.drain(..n);
                }
            }
            for _ in 0..due {
                wav.write_sample(s16(l.pop_front())).and_then(|_| wav.write_sample(s16(r.pop_front()))).map_err(|e| e.to_string())?;
            }
            written += due;
            if stopping {
                break;
            }
        }
        drop(streams);
        wav.finalize().map_err(|e| e.to_string())?;
        Ok(path)
    });
    match ready_rx.recv_timeout(Duration::from_secs(15)) {
        Ok(Ok(())) => Ok(Session { stop, levels, started: Instant::now(), handle }),
        Ok(Err(e)) => Err(e),
        Err(_) => {
            stop.store(true, Ordering::Relaxed);
            Err("Audio devices didn't start in time.".into())
        }
    }
}

impl Session {
    pub fn finish(self) -> Result<PathBuf, String> {
        self.stop.store(true, Ordering::Relaxed);
        self.handle.join().map_err(|_| "Recorder thread crashed.".to_string())?
    }
}
