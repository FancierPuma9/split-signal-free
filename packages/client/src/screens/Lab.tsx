import {
  Credits,
  FILLER_WORDS,
  SCENE_PROMPTS,
  ShapeCanvas,
  ShapeSvg,
  SoundMix,
  WordSearch,
  addShape,
  buildWordList,
  deleteShape,
  photoAllowed,
  photosNear,
  restackShape,
  updateShape,
  type CommonsPhoto,
  type Shape,
} from '@split-signal/puzzles/lab';
import { bytesToBase64, createRng, encodeWav, pinkNoise } from '@split-signal/shared';
import { useMemo, useState } from 'react';

interface SoundDefLike {
  id: string;
  name: string;
  group: string;
}

interface SoundPack {
  SAMPLE_RATE: number;
  SOUNDS: readonly SoundDefLike[];
  renderSound(def: SoundDefLike): Float32Array;
}

// Sound Escape's pack, when this build has Sound Escape (the public repository doesn't).
const soundPack =
  Object.values(
    import.meta.glob<SoundPack>('../../../puzzles/sound-escape/synth.ts', { eager: true }),
  )[0] ?? null;

/**
 * /dev/lab: the building blocks batch 4's puzzles share, each on its own, outside a match. The
 * Commons and song sections hit the live services.
 */
export default function Lab() {
  return (
    <main className="lab">
      <h1>Puzzle lab</h1>
      <p className="muted">Building blocks for batch 4, outside a match.</p>
      <WordSearchLab />
      <ShapesLab />
      <SoundLab />
      {soundPack && <SoundPackLab pack={soundPack} />}
      <CommonsLab />
      <MusicLab />
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card lab-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function WordSearchLab() {
  const words = useMemo(() => buildWordList(SCENE_PROMPTS, FILLER_WORDS), []);
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <Section title="Word search">
      <p className="muted small">
        {words.length} words: {SCENE_PROMPTS.length} prompts and the rest filler.
      </p>
      <WordSearch words={words} onPick={(w) => setPicked((p) => [w, ...p].slice(0, 6))} />
      {picked.length > 0 && <p>Guessed: {picked.join(', ')}</p>}
    </Section>
  );
}

function ShapesLab() {
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [next, setNext] = useState(1);
  return (
    <Section title="Shape canvas">
      <div className="lab-split">
        <ShapeCanvas
          shapes={shapes}
          onAdd={(kind, color) => {
            const added = addShape(shapes, kind, color, `s${next}`);
            if (added) {
              setShapes(added);
              setNext(next + 1);
            }
          }}
          onUpdate={(patch) => setShapes((s) => updateShape(s, patch) ?? s)}
          onDelete={(id) => setShapes((s) => deleteShape(s, id) ?? s)}
          onRestack={(id, dir) => setShapes((s) => restackShape(s, id, dir) ?? s)}
        />
        <div>
          <p className="muted small">What everyone else sees:</p>
          <ShapeSvg shapes={shapes} />
        </div>
      </div>
    </Section>
  );
}

/** Four test layers made of filtered noise and tones, as WAV. */
function testLayers(seed: string) {
  const rate = 16000;
  const rng = createRng(seed);
  const make = (fn: (t: number, i: number) => number) => {
    const pcm = new Float32Array(rate * 4);
    for (let i = 0; i < pcm.length; i++) pcm[i] = fn(i / rate, i);
    return bytesToBase64(encodeWav(pcm, rate));
  };
  const noise = pinkNoise(rate * 4, 0.12, rng);
  return [
    { id: 'hum', data: make((t) => 0.15 * Math.sin(2 * Math.PI * 110 * t)) },
    { id: 'noise', data: make((_, i) => noise[i] ?? 0) },
    { id: 'tick', data: make((t) => ((t * 2) % 1 < 0.01 ? 0.5 : 0)) },
    {
      id: 'warble',
      data: make((t) => 0.1 * Math.sin(2 * Math.PI * (600 + 80 * Math.sin(t * 6)) * t)),
    },
  ];
}

function SoundLab() {
  const [on, setOn] = useState(false);
  const [round, setRound] = useState(0);
  const layers = useMemo(() => testLayers(`lab-${round}`), [round]);
  return (
    <Section title="Sound mix">
      {on ? (
        <>
          <SoundMix layers={layers} seed={`lab-${round}`} allowSolo />
          <button onClick={() => setRound(round + 1)}>New mix</button>{' '}
          <button onClick={() => setOn(false)}>Stop</button>
        </>
      ) : (
        <button onClick={() => setOn(true)}>Play four test layers</button>
      )}
    </Section>
  );
}

/** Sound Escape's synthesized pack, one sound at a time, grouped as the game groups them. */
function SoundPackLab({ pack }: { pack: SoundPack }) {
  const { SAMPLE_RATE, SOUNDS, renderSound } = pack;
  const [playing, setPlaying] = useState<string | null>(null);
  const groups = [...new Set(SOUNDS.map((s) => s.group))];
  const play = (id: string) => {
    const def = SOUNDS.find((s) => s.id === id);
    if (!def) return;
    const ctx = new AudioContext();
    const pcm = renderSound(def);
    const buffer = ctx.createBuffer(1, pcm.length, SAMPLE_RATE);
    buffer.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = () => {
      setPlaying(null);
      void ctx.close();
    };
    source.start();
    setPlaying(id);
  };
  return (
    <Section title="Sound Escape's sound pack">
      <p className="muted small">
        Every sound is synthesized. Sounds in a row are the sound-alikes a decoy list can swap.
      </p>
      {groups.map((group) => (
        <div key={group} className="lab-row">
          <strong style={{ width: 70 }}>{group}</strong>
          {SOUNDS.filter((s) => s.group === group).map((s) => (
            <button key={s.id} disabled={playing !== null} onClick={() => play(s.id)}>
              {playing === s.id ? '▶ ' : ''}
              {s.name}
            </button>
          ))}
        </div>
      ))}
    </Section>
  );
}

const PLACES = [
  { name: 'Eiffel Tower', lat: 48.8584, lon: 2.2945 },
  { name: 'Times Square', lat: 40.758, lon: -73.9855 },
  { name: 'Kyoto', lat: 35.0116, lon: 135.7681 },
  { name: 'Sahara (Merzouga)', lat: 31.0802, lon: -4.0133 },
];

function CommonsLab() {
  const [place, setPlace] = useState(PLACES[0]!);
  const [radius, setRadius] = useState(2000);
  const [photos, setPhotos] = useState<CommonsPhoto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const search = async () => {
    setError(null);
    setPhotos(null);
    try {
      setPhotos(await photosNear(place.lat, place.lon, radius));
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <Section title="Wikimedia Commons">
      <div className="lab-row">
        <select
          value={place.name}
          onChange={(e) => setPlace(PLACES.find((p) => p.name === e.target.value) ?? PLACES[0]!)}
        >
          {PLACES.map((p) => (
            <option key={p.name}>{p.name}</option>
          ))}
        </select>
        <label>
          Radius {radius} m{' '}
          <input
            type="range"
            min={200}
            max={10000}
            step={100}
            value={radius}
            onChange={(e) => setRadius(Number(e.target.value))}
          />
        </label>
        <button onClick={() => void search()}>Search</button>
      </div>
      {error && <p className="error">{error}</p>}
      {photos && <p className="muted small">{photos.length} photos</p>}
      {photos && (
        <div className="lab-photos">
          {photos.map((p) => (
            <figure key={p.pageUrl}>
              <img src={p.thumbUrl} alt="" loading="lazy" />
              <button
                className="small"
                onClick={async () =>
                  setChecked({ ...checked, [p.pageUrl]: await photoAllowed(p.pageUrl) })
                }
              >
                {checked[p.pageUrl] === undefined
                  ? 'Check categories'
                  : checked[p.pageUrl]
                    ? 'Allowed'
                    : 'Blocked'}
              </button>
            </figure>
          ))}
        </div>
      )}
      {photos && photos.length > 0 && (
        <Credits
          items={[
            ...photos.slice(0, 6).map((p) => ({ kind: 'photo' as const, ...p })),
            { kind: 'map' as const },
          ]}
        />
      )}
    </Section>
  );
}

interface Song {
  title: string;
  artist: string;
  year: number;
  mbid: string;
}

function MusicLab() {
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [songs, setSongs] = useState<Song[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ms, setMs] = useState<number | null>(null);
  const search = async () => {
    setError(null);
    const started = performance.now();
    try {
      const params = new URLSearchParams({ title, artist });
      const response = await fetch(`/api/music?${params}`);
      const body = (await response.json()) as { songs?: Song[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
      setSongs(body.songs ?? []);
      setMs(Math.round(performance.now() - started));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Section title="MusicBrainz (through the server)">
      <form
        className="lab-row"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Song title" />
        <input value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="Artist" />
        <button type="submit">Search</button>
      </form>
      {error && <p className="error">{error}</p>}
      {songs && (
        <p className="muted small">
          {songs.length} songs in {ms} ms (repeat a search to see the cache)
        </p>
      )}
      <ul>
        {songs?.map((s) => (
          <li key={s.mbid}>
            {s.title} · {s.artist} ({s.year})
          </li>
        ))}
      </ul>
    </Section>
  );
}
