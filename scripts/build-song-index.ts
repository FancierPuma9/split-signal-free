/**
 * Builds Mixtape's song index from MusicBrainz's data export.
 *
 *   pnpm build:song-index <tables dir> <out file> [source label]
 *
 * <tables dir> holds the extracted dump tables (medium, release_country, release_unknown_country,
 * track, artist_credit, recording: the files under mbdump/ in mbdump.tar.bz2). The index is written
 * next to <out file> and renamed into place when it's done. deploy/update-song-index.sh runs this
 * every week on the server; see docs/DEPLOY.md.
 */
import { buildSongIndex } from '../packages/server/src/external/song-index';

const [tablesDir, outFile, source] = process.argv.slice(2);
if (!tablesDir || !outFile) {
  console.error('Usage: build-song-index <tables dir> <out file> [source label]');
  process.exit(1);
}

const started = Date.now();
const result = await buildSongIndex(tablesDir, outFile, {
  source: source ?? '',
  log: (line) => console.log(`[${Math.round((Date.now() - started) / 1000)}s] ${line}`),
});
console.log(`Done: ${result.songs} songs from ${result.recordings} recordings in ${outFile}`);
