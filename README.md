# Split Signal (free edition)

Split Signal is a browser party game for teams. Every puzzle splits what you know and how you can
talk: one of you sees the answer, the other works the controls, and the comms are cut down to beeps,
fading ink, one-way voice or nothing at all.

This repository is the game engine and the free puzzles: **Sliding Grid**, **Padlock**, **Ghost
Ink** and **Pick Six**. The full game, with every puzzle, is at
[splitsignal.prosssolutions.com](https://splitsignal.prosssolutions.com).

## Play it yourself, for free

If you're comfortable with a terminal, you can run this on your own computer and play the free
puzzles with friends at no cost. All I ask is that you
[sponsor the project](https://github.com/sponsors/FancierPuma9) if you can: it pays for the
servers and for new puzzles.

You need [Node.js 24](https://nodejs.org) and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm dev
```

Then open http://localhost:5173, create a room, and send the room link to your friends. For
friends on other networks you need to host it somewhere they can reach: the `Dockerfile` builds
one container with the server and the client (`docker build -t split-signal .`, then
`docker run -p 3001:3001 split-signal`), which you'd put behind HTTPS. Voice needs HTTPS and,
across strict networks, a TURN server (`SPLIT_SIGNAL_TURN_*` in `.env.example`).

Useful commands: `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build`, and
`pnpm dev --puzzle <id>` to jump straight into one puzzle.

## Writing puzzles

`docs/PUZZLE_AUTHORING.md` explains the puzzle contract, and `packages/puzzles/_template` is a
starting point. Puzzles are pure modules: the server is authoritative and enforces every comms
rule. Some of the guide's examples are puzzles that are only in the full game.

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md): you may use, change and share this for any
non-commercial purpose, such as playing with friends, learning, or hobby projects. You may not use
it to make money (no paid hosting, ads, or selling it or games built on it). For anything
commercial, ask first.

Required Notice: Copyright (c) 2026 Jonathan Pross (https://splitsignal.prosssolutions.com)
