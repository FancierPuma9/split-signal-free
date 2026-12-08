import { createRng } from '@split-signal/shared';
import { useEffect, useRef, useState } from 'react';
import { audioContext, audioReady, decodeClip, onAudioChange, unlockAudio } from './audio';
import styles from './SoundMix.module.css';

export interface SoundLayer {
  /** Stable id of this sound (opaque: it never names the sound). */
  id: string;
  /** Base64 audio, e.g. from the puzzle's assets(); undefined while it's still on its way. */
  data: string | undefined;
}

interface SoundMixProps {
  layers: readonly SoundLayer[];
  /** Seeds each layer's start offset, so the loops never line up the same way twice. */
  seed: string;
  /** Per-layer solo buttons. Off unless a puzzle wants them. */
  allowSolo?: boolean;
  /** Called with true once every layer is playing, false when it stops. */
  onPlaying?: (playing: boolean) => void;
}

interface Running {
  sources: AudioBufferSourceNode[];
  layerGains: GainNode[];
  volume: GainNode;
  limiter: DynamicsCompressorNode;
}

const VOLUME_KEY = 'split-signal:mix-volume';
/** A playtester found the mix painfully loud: start at half. */
const DEFAULT_VOLUME = 50;
/**
 * Four layers each levelled to about -20 dBFS add up to about -14 dBFS, with peaks that can pass
 * full scale. Full volume takes 0.6 of that, and the limiter catches the peaks, so nothing clips.
 */
const HEADROOM = 0.6;

function savedVolume(): number {
  try {
    const raw = localStorage.getItem(VOLUME_KEY);
    const v = raw === null ? NaN : Number(raw);
    return Number.isFinite(v) && v >= 0 && v <= 100 ? v : DEFAULT_VOLUME;
  } catch {
    return DEFAULT_VOLUME;
  }
}

/** Slider position (0-100) to gain: squared, so the slider feels even to the ear. */
const gainFor = (volume: number) => (volume / 100) ** 2 * HEADROOM;

/**
 * Plays several sounds at once, each looping, from seeded offsets so there's no clean onset to
 * listen for. One volume slider (remembered on this device) feeds a limiter, so the sum never clips
 * however the layers line up. Only if the puzzle allows it, a solo button per layer.
 */
export function SoundMix({ layers, seed, allowSolo = false, onPlaying }: SoundMixProps) {
  const [ready, setReady] = useState(audioReady());
  const [volume, setVolume] = useState(savedVolume);
  const [solo, setSolo] = useState<number | null>(null);
  /** Which set of layers is playing, or failed to decode. */
  const [outcome, setOutcome] = useState<{ key: string; state: 'playing' | 'error' } | null>(null);
  const running = useRef<Running | null>(null);
  const volumeRef = useRef(volume);
  const onPlayingRef = useRef(onPlaying);
  useEffect(() => {
    onPlayingRef.current = onPlaying;
  }, [onPlaying]);

  useEffect(() => onAudioChange(() => setReady(audioReady())), []);

  const key = layers.map((l) => `${l.id}:${l.data ? 'y' : 'n'}`).join('|');
  const allLoaded = layers.length > 0 && layers.every((l) => l.data !== undefined);
  const state = outcome?.key === key ? outcome.state : 'loading';

  // (Re)start the mix whenever the set of layers changes and every one has arrived.
  useEffect(() => {
    if (!allLoaded || !ready) return;
    let cancelled = false;
    const ctx = audioContext();
    if (!ctx) return;
    Promise.all(layers.map((l) => decodeClip(l.data!))).then(
      (buffers) => {
        if (cancelled) return;
        const rng = createRng(`${seed}:mix`);
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -6;
        limiter.knee.value = 0;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.2;
        limiter.connect(ctx.destination);
        const gain = ctx.createGain();
        gain.gain.value = gainFor(volumeRef.current);
        gain.connect(limiter);
        const sources: AudioBufferSourceNode[] = [];
        const layerGains: GainNode[] = [];
        for (const buffer of buffers) {
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.loop = true;
          const layerGain = ctx.createGain();
          source.connect(layerGain).connect(gain);
          source.start(ctx.currentTime + 0.05, rng.next() * buffer.duration);
          sources.push(source);
          layerGains.push(layerGain);
        }
        running.current = { sources, layerGains, volume: gain, limiter };
        setOutcome({ key, state: 'playing' });
        onPlayingRef.current?.(true);
      },
      () => !cancelled && setOutcome({ key, state: 'error' }),
    );
    return () => {
      cancelled = true;
      const r = running.current;
      running.current = null;
      if (r) {
        for (const source of r.sources) {
          try {
            source.stop();
          } catch {
            // Already stopped.
          }
        }
        r.volume.disconnect();
        r.limiter.disconnect();
        onPlayingRef.current?.(false);
      }
    };
    // The key captures every change to layers that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, allLoaded, ready, seed]);

  // The slider acts on the running graph, with a short ramp so it doesn't click.
  useEffect(() => {
    volumeRef.current = volume;
    const r = running.current;
    const ctx = audioContext();
    if (r && ctx) r.volume.gain.setTargetAtTime(gainFor(volume), ctx.currentTime, 0.03);
    try {
      localStorage.setItem(VOLUME_KEY, String(volume));
    } catch {
      // Storage can be blocked; the slider still works for this round.
    }
  }, [volume, state]);

  // Solo acts on the running graph too.
  useEffect(() => {
    running.current?.layerGains.forEach(
      (g, i) => (g.gain.value = solo === null || solo === i ? 1 : 0),
    );
  }, [solo, state]);

  if (!ready) {
    return (
      <button type="button" className={styles.unlock} onClick={() => unlockAudio()}>
        🔊 Tap to hear the sounds
      </button>
    );
  }
  const silent = volume === 0;
  return (
    <div className={styles.mix}>
      <div
        className={`${styles.meter} ${state === 'playing' && !silent ? styles.live : ''}`}
        aria-hidden="true"
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} style={{ animationDelay: `${i * 0.13}s` }} />
        ))}
      </div>
      <span className={styles.status}>
        {state === 'error'
          ? "Couldn't play these sounds on this device"
          : state === 'loading'
            ? 'Loading sounds…'
            : silent
              ? 'Muted'
              : `Listening: ${layers.length} sounds at once`}
      </span>
      <label className={styles.volume}>
        <span aria-hidden="true">{silent ? '🔇' : volume < 50 ? '🔈' : '🔊'}</span>
        <span className={styles.volumeLabel}>Volume</span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={volume}
          onChange={(e) => setVolume(Number(e.target.value))}
          aria-label="Volume"
          aria-valuetext={`${volume}%`}
        />
      </label>
      {allowSolo && state === 'playing' && (
        <div className={styles.solos}>
          {layers.map((layer, i) => (
            <button
              key={layer.id}
              type="button"
              aria-pressed={solo === i}
              onClick={() => setSolo((s) => (s === i ? null : i))}
            >
              Solo {i + 1}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
