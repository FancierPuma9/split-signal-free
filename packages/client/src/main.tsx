import { StrictMode, Suspense, lazy } from 'react';
import { unlockAudio } from '@split-signal/puzzles/audio';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { VadLab } from './screens/VadLab';
import './styles.css';

const Lab = lazy(() => import('./screens/Lab'));
const Shot = lazy(() => import('./screens/Shot'));

// Phones only start sound inside a user gesture, and most of the game's sound is triggered by
// the server, so every tap or key press unlocks it. (On touch screens it's pointerup, not
// pointerdown, that counts as a gesture.)
for (const event of ['pointerup', 'keydown', 'click']) {
  window.addEventListener(event, unlockAudio, { capture: true });
}

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

// Tools outside the game: /dev/vad tunes voice-replay, /dev/lab tries the puzzle building blocks,
// /dev/shot runs one puzzle in this tab (screenshots for the public site).
const page =
  location.pathname === '/dev/vad' ? (
    <VadLab />
  ) : location.pathname === '/dev/lab' ? (
    <Suspense fallback={<p>Loading…</p>}>
      <Lab />
    </Suspense>
  ) : location.pathname === '/dev/shot' ? (
    <Suspense fallback={<p>Loading…</p>}>
      <Shot />
    </Suspense>
  ) : (
    <App />
  );

createRoot(root).render(<StrictMode>{page}</StrictMode>);
