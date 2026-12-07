# Rubik's Cube Solver — two-phase, shortest-first

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/axeomi1/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/axeomi1/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

An original 3x3x3 Rubik's Cube solver for the make.fun bounty
[rubiks-cube-solver-01-run-20261206](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).
It answers every instance of a set in one run: for each `<id>` under
`MAKEFUN_INPUT_DIR` it reads `<id>/cube.txt` (a 54-letter facelet string) and
writes `MAKEFUN_OUTPUT_DIR/<id>/solution.txt` with a solving move string in
the half-turn metric.

## How it works

Kociemba's two-phase algorithm, driven to find short solutions rather than
the first one:

- **Phase 1** drives the cube into the subgroup G1 (corners and edges
  oriented, middle-layer edges in the middle layer) using corner-twist,
  edge-flip and slice-position coordinates, guided by two BFS pruning tables
  built at startup.
- **Phase 2** solves inside G1 with the ten G1-preserving moves, using
  corner/edge permutation coordinates paired with the slice permutation for
  pruning.
- The driver first takes a plain two-phase solution, then improves it:
  phase 1 is enumerated by increasing depth and phase 2 is asked at every G1
  state to beat the best total length so far.

The search budget is counted in visited nodes, never in wall-clock time, and
the program reads no clock, so two executions on the same input write
byte-identical output. All tables are generated in memory at startup; the
entry is the single file `main.ts`, plain JavaScript that Node 22 runs as
`node /bot/main.ts` with nothing installed.

On the kit's practice set this entry solves all 10 cubes in 18–20 moves
(about 664,000 points under the contest's checker), ahead of the house
baseline two-phase 1.0.0, which answers the same set in 20–22 moves (about
585,000 points).

## Licence

MIT — see `LICENSE`.
