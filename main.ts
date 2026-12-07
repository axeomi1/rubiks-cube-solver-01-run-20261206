// rubiks-cube-solver-01: a two-phase (Kociemba) 3x3x3 solver that searches for the
// shortest two-phase solution instead of stopping at the first one it finds.
//
// How it works
//   Phase 1 drives the cube into the subgroup G1 (all corners and edges oriented,
//   the four middle-layer edges in the middle layer) using three coordinates --
//   corner twist, edge flip and slice position -- guided by two BFS pruning tables.
//   Phase 2 then solves inside G1 with the ten moves that keep G1 (U, D turns and
//   half turns of R, F, L, B), using corner/edge permutation coordinates paired
//   with the slice permutation for pruning.
//   The driver first takes a plain two-phase solution (phase 1 to G1, then
//   phase 2 on its own), then improves it: phase 1 is enumerated by increasing
//   depth and, at every G1 state reached, phase 2 is asked to beat the best
//   total length known so far. The search budget is counted in visited nodes,
//   never in wall-clock time, so two runs on the same input write the same
//   bytes.
//
// Input/output follow the contest contract: for every directory <id> of
// MAKEFUN_INPUT_DIR, read <id>/cube.txt (a 54-letter facelet string, faces in
// U, R, F, D, L, B order) and write MAKEFUN_OUTPUT_DIR/<id>/solution.txt with
// the solving moves in the half-turn metric.
//
// The cubie move tables below are the standard face-turn permutations of the
// 3x3x3 cube (the same mathematics every published solver uses); everything
// else -- coordinates, table generation, pruning and search -- is written for
// this entry.

import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cubie model. Corners 0..7 are URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB;
// edges 0..11 are UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
// A state is four parallel arrays: cp/co (corner permutation/orientation)
// and ep/eo (edge permutation/orientation).
// ---------------------------------------------------------------------------

const FACE_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const FACE_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const FACE_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const FACE_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// All 18 moves (face * 3 + power; power 0 = quarter, 1 = half, 2 = counter),
// each as source-index permutations plus orientation deltas, composed once.
const MOVE_CP = [], MOVE_CO = [], MOVE_EP = [], MOVE_EO = [];
for (let face = 0; face < 6; face++) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7], co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = new Array(12).fill(0);
  for (let power = 0; power < 3; power++) {
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let i = 0; i < 8; i++) { const s = FACE_CP[face][i]; ncp[i] = cp[s]; nco[i] = (co[s] + FACE_CO[face][i]) % 3; }
    for (let i = 0; i < 12; i++) { const s = FACE_EP[face][i]; nep[i] = ep[s]; neo[i] = (eo[s] + FACE_EO[face][i]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
    MOVE_CP.push(cp); MOVE_CO.push(co); MOVE_EP.push(ep); MOVE_EO.push(eo);
  }
}

function applyMove(st, m) {
  const p = MOVE_CP[m], d = MOVE_CO[m];
  const cp = new Array(8), co = new Array(8);
  for (let i = 0; i < 8; i++) { const s = p[i]; cp[i] = st.cp[s]; co[i] = (st.co[s] + d[i]) % 3; }
  const q = MOVE_EP[m], e = MOVE_EO[m];
  const ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 12; i++) { const s = q[i]; ep[i] = st.ep[s]; eo[i] = (st.eo[s] + e[i]) % 2; }
  return { cp, co, ep, eo };
}

// Facelet string -> cubie state (same net the contest defines: faces
// U, R, F, D, L, B, nine facelets each, Kociemba's corner/edge facelet order).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLORS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLORS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const name = s[CORNER_FACELET[i][ori]] + s[CORNER_FACELET[i][(ori + 1) % 3]] + s[CORNER_FACELET[i][(ori + 2) % 3]];
    cp[i] = CORNER_COLORS.indexOf(name);
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLORS.indexOf(a + b), o = 0;
    if (j < 0) { j = EDGE_COLORS.indexOf(b + a); o = 1; }
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function isSolved(st) {
  for (let i = 0; i < 8; i++) if (st.cp[i] !== i || st.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (st.ep[i] !== i || st.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Coordinates. Each has an encode (state -> small integer) and a decode
// (integer -> a representative state); move and pruning tables are generated
// from the pair, so the two only have to agree with each other.
// ---------------------------------------------------------------------------

const BINOM = [];
for (let n = 0; n <= 12; n++) { BINOM.push([]); for (let k = 0; k <= 12; k++) BINOM[n].push(k === 0 ? 1 : n === 0 ? 0 : BINOM[n - 1][k - 1] + BINOM[n - 1][k]); }
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; }
function sliceOf(ep) {
  const q = [];
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) q.push(p);
  return BINOM[q[0]][1] + BINOM[q[1]][2] + BINOM[q[2]][3] + BINOM[q[3]][4];
}
const SLICE_GOAL = BINOM[8][1] + BINOM[9][2] + BINOM[10][3] + BINOM[11][4]; // slice edges home: 494

function permRank(p) {
  const n = p.length;
  let rank = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++;
    rank = rank * (n - i) + cnt;
  }
  return rank;
}
function permUnrank(rank, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = Math.floor(rank / f);
    rank -= d * f;
    p[i] = avail.splice(d, 1)[0];
  }
  return p;
}

function stateWith({ co = null, eo = null, ep = null, cp = null }) {
  const st = {
    cp: cp ? cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7],
    co: new Array(8).fill(0),
    ep: ep ? ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: new Array(12).fill(0),
  };
  if (co) st.co = co.slice();
  if (eo) st.eo = eo.slice();
  return st;
}
function twistState(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = Math.floor(t / 3); }
  co[7] = (3 - (sum % 3)) % 3;
  return stateWith({ co });
}
function flipState(f) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; sum += eo[i]; f = Math.floor(f / 2); }
  eo[11] = sum % 2;
  return stateWith({ eo });
}
function sliceState(idx) {
  const q = new Array(4);
  let rem = idx, hi = 11;
  for (let k = 4; k >= 1; k--) {
    let p = hi;
    while (BINOM[p][k] > rem) p--;
    q[k - 1] = p; rem -= BINOM[p][k]; hi = p - 1;
  }
  const ep = new Array(12);
  let s = 8, o = 0;
  for (let p = 0; p < 12; p++) ep[p] = (q.includes(p) ? s++ : o++);
  return stateWith({ ep });
}

// ---------------------------------------------------------------------------
// Move tables over coordinates, generated once at startup.
// ---------------------------------------------------------------------------

function buildMoveTable(size, decode, encode, moves) {
  const tab = new Int32Array(size * moves.length);
  for (let v = 0; v < size; v++) {
    const st = decode(v);
    for (let i = 0; i < moves.length; i++) tab[v * moves.length + i] = encode(applyMove(st, moves[i]));
  }
  return tab;
}

const ALL_MOVES = []; for (let m = 0; m < 18; m++) ALL_MOVES.push(m);
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U,U2,U',D,D2,D',R2,F2,L2,B2
const P2_FACE = [0, 0, 0, 3, 3, 3, 1, 2, 4, 5];

const twistMove = buildMoveTable(2187, twistState, (st) => twistOf(st.co), ALL_MOVES);
const flipMove = buildMoveTable(2048, flipState, (st) => flipOf(st.eo), ALL_MOVES);
const sliceMove = buildMoveTable(495, sliceState, (st) => sliceOf(st.ep), ALL_MOVES);
const cornerPermMove = buildMoveTable(40320, (v) => stateWith({ cp: permUnrank(v, 8) }), (st) => permRank(st.cp), P2_MOVES);
const edgePermMove = buildMoveTable(40320, (v) => stateWith({ ep: [...permUnrank(v, 8), 8, 9, 10, 11] }), (st) => permRank(st.ep.slice(0, 8)), P2_MOVES);
const slicePermMove = buildMoveTable(24, (v) => stateWith({ ep: [0, 1, 2, 3, 4, 5, 6, 7, ...permUnrank(v, 4).map((x) => x + 8)] }), (st) => permRank(st.ep.slice(8).map((x) => x - 8)), P2_MOVES);

// ---------------------------------------------------------------------------
// Pruning tables: breadth-first distances from the goal over paired
// coordinates. Phase 1 pairs the slice with flip and with twist; phase 2
// pairs the slice permutation with the corner and with the edge permutation.
// ---------------------------------------------------------------------------

function buildPrune(sizeA, sizeB, tabA, tabB, movesPerState, goalIndex) {
  const dist = new Uint8Array(sizeA * sizeB).fill(255);
  dist[goalIndex] = 0;
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0, tail = 0;
  queue[tail++] = goalIndex;
  while (head < tail) {
    const cur = queue[head++];
    const a = Math.floor(cur / sizeB), b = cur % sizeB;
    const d = dist[cur] + 1;
    for (let i = 0; i < movesPerState; i++) {
      const na = tabA[a * movesPerState + i], nb = tabB[b * movesPerState + i];
      const nidx = na * sizeB + nb;
      if (dist[nidx] === 255) { dist[nidx] = d; queue[tail++] = nidx; }
    }
  }
  return dist;
}

const pruneSliceFlip = buildPrune(495, 2048, sliceMove, flipMove, 18, SLICE_GOAL * 2048);
const pruneSliceTwist = buildPrune(495, 2187, sliceMove, twistMove, 18, SLICE_GOAL * 2187);
const pruneCornerSlice = buildPrune(40320, 24, cornerPermMove, slicePermMove, 10, 0);
const pruneEdgeSlice = buildPrune(40320, 24, edgePermMove, slicePermMove, 10, 0);

// ---------------------------------------------------------------------------
// Search. A shared node budget keeps every run deterministic: the search is
// cut by counted work, never by the clock.
// ---------------------------------------------------------------------------

const NODE_BUDGET = 20000000;
let nodesUsed = 0;

function opposite(face) { return face < 3 ? face + 3 : face - 3; }

// Phase 2 IDA* over the permutation coordinates, with previous-face tracking.
function phase2Search(cpPerm, epPerm, slicePerm, limit, prevFace, path) {
  const h = Math.max(pruneCornerSlice[cpPerm * 24 + slicePerm], pruneEdgeSlice[epPerm * 24 + slicePerm]);
  if (h > limit) return null;
  if (limit === 0) return (cpPerm === 0 && epPerm === 0 && slicePerm === 0) ? path.slice() : null;
  for (let i = 0; i < 10; i++) {
    if (++nodesUsed > NODE_BUDGET) return null;
    const face = P2_FACE[i];
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === opposite(prevFace) && face < prevFace) continue;
    path.push(P2_MOVES[i]);
    const r = phase2Search(
      cornerPermMove[cpPerm * 10 + i],
      edgePermMove[epPerm * 10 + i],
      slicePermMove[slicePerm * 10 + i],
      limit - 1, face, path);
    if (r !== null) return r;
    path.pop();
  }
  return null;
}

// Phase 1 DFS to an exact depth d1. Coordinates only -- no cube is carried;
// at a G1 state the path is replayed on the start cube to recover the
// permutations phase 2 needs, and phase 2 is asked to beat the best total
// length known so far. ctx.best / ctx.bestMoves are updated in place.
function phase1Search(ctx, twist, flip, slice, depth, targetDepth, prevFace, path) {
  if (depth === targetDepth) {
    if (twist === 0 && flip === 0 && slice === SLICE_GOAL) {
      let st = ctx.start;
      for (const m of path) st = applyMove(st, m);
      const cpPerm = permRank(st.cp);
      const epPerm = permRank(st.ep.slice(0, 8));
      const slicePerm = permRank(st.ep.slice(8).map((x) => x - 8));
      const tail = phase2Search(cpPerm, epPerm, slicePerm, ctx.best - targetDepth - 1, -1, []);
      if (tail !== null) {
        ctx.best = targetDepth + tail.length;
        ctx.bestMoves = path.concat(tail);
      }
    }
    return;
  }
  const h = Math.max(pruneSliceFlip[slice * 2048 + flip], pruneSliceTwist[slice * 2187 + twist]);
  if (h > targetDepth - depth) return;
  for (let face = 0; face < 6; face++) {
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === opposite(prevFace) && face < prevFace) continue;
    for (let power = 0; power < 3; power++) {
      if (++nodesUsed > NODE_BUDGET) return;
      const m = face * 3 + power;
      path.push(m);
      phase1Search(ctx,
        twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m],
        depth + 1, targetDepth, face, path);
      path.pop();
      if (nodesUsed > NODE_BUDGET) return;
    }
  }
}

// Fallback: reach G1 greedily, then solve phase 2 on its own. Always finds a
// solution; used only if the length-ordered search exhausts its node budget.
function greedySolve(st) {
  const twist = twistOf(st.co), flip = flipOf(st.eo), slice = sliceOf(st.ep);
  for (let d1 = 0; d1 <= 14; d1++) {
    const path = [];
    const hit = phase1Walk(st, twist, flip, slice, 0, d1, -1, path);
    if (hit !== null) {
      const { state, moves } = hit;
      const cpPerm = permRank(state.cp);
      const epPerm = permRank(state.ep.slice(0, 8));
      const slicePerm = permRank(state.ep.slice(8).map((x) => x - 8));
      for (let d2 = 0; d2 <= 20; d2++) {
        const tail = phase2Search(cpPerm, epPerm, slicePerm, d2, -1, []);
        if (tail !== null) return moves.concat(tail);
      }
    }
  }
  return null;
}

function phase1Walk(st, twist, flip, slice, depth, targetDepth, prevFace, path) {
  if (depth === targetDepth) {
    return (twist === 0 && flip === 0 && slice === SLICE_GOAL) ? { state: st, moves: path.slice() } : null;
  }
  const h = Math.max(pruneSliceFlip[slice * 2048 + flip], pruneSliceTwist[slice * 2187 + twist]);
  if (h > targetDepth - depth) return null;
  for (let face = 0; face < 6; face++) {
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === opposite(prevFace) && face < prevFace) continue;
    for (let power = 0; power < 3; power++) {
      const m = face * 3 + power;
      path.push(m);
      const r = phase1Walk(applyMove(st, m),
        twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m],
        depth + 1, targetDepth, face, path);
      if (r !== null) return r;
      path.pop();
    }
  }
  return null;
}

function solveCube(st) {
  if (isSolved(st)) return [];
  const twist = twistOf(st.co), flip = flipOf(st.eo), slice = sliceOf(st.ep);
  const lb = Math.max(pruneSliceFlip[slice * 2048 + flip], pruneSliceTwist[slice * 2187 + twist]);
  // A first solution, cubejs-style: phase 1 to G1, then phase 2 on its own.
  nodesUsed = 0;
  const first = greedySolve(st);
  const ctx = { start: st, best: first !== null ? first.length : 24, bestMoves: first };
  // Then improve: enumerate phase 1 by increasing depth once, asking phase 2
  // at every G1 state to beat the best total so far. Stops when phase 1 alone
  // is as long as the best total, or when the node budget runs out.
  nodesUsed = 0;
  for (let d1 = lb; d1 < ctx.best && d1 <= 16; d1++) {
    phase1Search(ctx, twist, flip, slice, 0, d1, -1, []);
    if (nodesUsed > NODE_BUDGET) break;
  }
  return ctx.bestMoves;
}

// ---------------------------------------------------------------------------
// Driver.
// ---------------------------------------------------------------------------

const MOVE_NAME = (m) => 'URFDLB'[Math.floor(m / 3)] + ['', '2', "'"][m % 3];

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(INPUT_DIR).sort()) {
  const st = fromFacelets(readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim());
  const moves = solveCube(st) ?? [];
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  const out = join(OUTPUT_DIR, id, 'solution.txt');
  writeFileSync(out, moves.map(MOVE_NAME).join(' ') + '\n', { mode: 0o644 });
  chmodSync(out, 0o644);
}
