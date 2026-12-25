#!/usr/bin/env python3
"""Fits what a hand collects after the flop, beyond its equity, and writes the tables in `pot_share.rs`.

The measurements in `tools/pot_share_measurements/` come from `src-tauri/examples/realization_check.rs`: random
flops solved by the app's own flop solver, both seats, every hand class, one file per seed. Seats and
stack depths have their own hand tables; what one player gains the other loses, so pots stay shared in full.

    python tools/fit_pot_share.py            # the fit against each round it has not seen
    python tools/fit_pot_share.py --write    # and write crates/riverline-solver/src/pot_share.rs
"""
import argparse
import re
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
RUST = ROOT / "crates/riverline-solver/src/pot_share.rs"
RANKS = "23456789TJQKA"
SHALLOW, DEEP = 4.5, 16.0  # stack to pot of the two tables, as in pot_share.rs
SPR = {
    "btn_bb_call": 97.5 / 5.5,
    "co_btn_call": 97.5 / 6.5,
    "btn_sb_3bet": 90 / 21,
    "btn_bb_30": 5.0,
    "btn_bb_140": 25.0,
    "co_btn_3bet": 92.5 / 16.5,
    "sb_bb_limp": 99.0 / 2.0,
    "btn_bb_3bet_40": 30.0 / 20.5,
}
RIDGE = 30.0

_src = (ROOT / "crates/riverline-solver/src/pushfold.rs").read_text(encoding="utf-8")
_at = _src.index("HAND_CLASS_LABELS: ")
LABELS = re.findall(r'"([2-9TJQKA]{2}[so]?)"', _src[_at : _src.index("];", _at)])
COMBOS = np.array([6 if len(l) == 2 else 4 if l[2] == "s" else 12 for l in LABELS], float)


def pair_tables():
    """Equity of each class against each other, and the chance of meeting the second while holding the first."""
    blob = (ROOT / "crates/riverline-solver/src/data/preflop_eq_169.bin").read_bytes()
    n = 169 * 170 // 2
    e, p = np.frombuffer(blob, "<f4", n), np.frombuffer(blob, "<u2", n, 4 * n)
    i, j = np.triu_indices(169)
    eq, met = np.full((169, 169), 0.5), np.zeros((169, 169))
    eq[i, j], eq[j, i] = e, np.where(i == j, 0.5, 1 - e)
    met[i, j] = met[j, i] = p
    return eq, met / met.sum(1, keepdims=True)


def features():
    """What hands have in common, so a class borrows from its neighbours: pairs by rank, suits, gaps, high cards."""
    hi, lo = (np.array([RANKS.index(l[k]) for l in LABELS]) / 12 for k in (0, 1))
    pair, suited = (np.array(v, float) for v in ([len(l) == 2 for l in LABELS], [l.endswith("s") for l in LABELS]))
    rest, gap = 1 - pair, (hi - lo) * (1 - pair)
    close = (gap < 0.1) * rest
    return np.stack(
        [pair, pair * hi, pair * hi**2, pair * hi**4, suited, hi * rest, lo * rest, hi**3 * rest, hi * lo * rest,
         gap**2, suited * hi, suited * gap, close, close * suited], 1)


G = features()
EQ, MET = pair_tables()


class Seat:
    """One seat of one measured pot type: `share` is what each class collected of the pot."""

    def __init__(self, story, seat, raiser, held, equity, share, other_held):
        self.story, self.seat, self.raiser, self.held = story, seat, raiser, held * COMBOS
        w = MET * other_held[None]
        self.meets = w / w.sum(1, keepdims=True)
        self.equity = (self.meets * EQ).sum(1)
        # The sampled flops were kinder to some hands than the full deck is.
        self.share = share + self.equity - equity
        self.weight = self.held / self.held.sum() + 0.10 * COMBOS / COMBOS.sum()
        self.weight[share == 0] = 0
        self.deep = float(np.clip(np.log(SPR[story] / SHALLOW) / np.log(DEEP / SHALLOW), 0, 1.4))

    def design(self):
        """Rows: classes. Columns: per depth edge, seat, raiser; per depth and seat the features, then the classes."""
        ks = (1 - self.deep, self.deep)
        # raiser == -1 encodes an unraised (limped) pot -> 0.0 neutral, matching pot_share.rs (`raised == None`).
        raiser_feat = 0.0 if self.raiser < 0 else (self.raiser - 0.5)
        base = np.c_[self.equity - 0.5, np.full(169, self.seat - 0.5), np.full(169, raiser_feat)]
        side = lambda mine, theirs: np.hstack([mine, -theirs] if self.seat == 0 else [-theirs, mine])
        parts = [k * base for k in ks] + [side(k * G, k * (self.meets @ G)) for k in ks]
        return np.hstack(parts + [side(k * np.eye(169), k * self.meets) for k in ks])


def load(path):
    rows = {}
    for line in path.read_text().splitlines()[1:]:
        story, seat, raiser, _, *v = line.split("\t")
        rows.setdefault((story, int(seat)), (int(raiser), []))[1].append([float(x) for x in v])
    flops = int(re.search(r"flops(\d+)", path.name).group(1))
    out = []
    for (story, seat), (raiser, v) in rows.items():
        held, equity, share = np.nan_to_num(np.array(v)).T
        s = Seat(story, seat, raiser, held, equity, share, np.nan_to_num(np.array(rows[(story, 1 - seat)][1]))[:, 0])
        s.fit_weight = s.weight * flops / 24
        out.append(s)
    return out


def fit(seats):
    a, y = [], []
    for s in seats:
        q = np.sqrt(s.fit_weight)
        a.append(s.design() * q[:, None])
        y.append(q * (s.share - s.equity))
    a, y = np.vstack(a), np.concatenate(y)
    loose = a.shape[1] - 4 * 169
    pull = np.r_[np.full(loose, 1e-4), np.tile(RIDGE * COMBOS / 1326 * len(seats) / 2 + 1e-5, 4)]
    return np.linalg.solve(a.T @ a + np.diag(pull), a.T @ y)


def tables(p):
    """`(edge, seat, raiser)` per depth and hand values `[depth, seat, class]`, as pot_share.rs adds them up."""
    n = G.shape[1]
    flat, common, own = p[:6].reshape(2, 3).copy(), p[6 : 6 + 4 * n].reshape(2, 2, n), p[6 + 4 * n :].reshape(2, 2, 169)
    hand = np.einsum("dsg,hg->dsh", common, G) + own
    mean = (hand * COMBOS / 1326).sum(2)
    hand -= mean[:, :, None]
    flat[:, 1:] /= 2  # mine minus theirs counts a flat term twice
    flat[:, 1] += mean[:, 1] - mean[:, 0]
    return flat, hand


# A stronger hand must collect more than a plainly weaker one; measured noise is not allowed to say otherwise.
AGAINST_ANY = (EQ * COMBOS).sum(1) / COMBOS.sum()
# Of the equity difference. A higher pair's correction is never below a lower pair's.
PAIR_GAP, SUIT_GAP = 1.0, 0.5


def orderings():
    """(weaker, stronger, gap kept): each pair and the next one up, and each offsuit hand with its suited twin."""
    at = {l: i for i, l in enumerate(LABELS)}
    pairs = [(at[a * 2], at[b * 2]) for a, b in zip(RANKS, RANKS[1:])]
    suits = [(at[l], at[l[:2] + "s"]) for l in LABELS if l.endswith("o")]
    return [(lo, hi, PAIR_GAP) for lo, hi in pairs] + [(lo, hi, SUIT_GAP) for lo, hi in suits]


def in_order(flat, hand):
    """`hand` moved as little as needed (by combos) so that every ordering holds at every depth and seat."""
    hand = hand.copy()
    for d in range(2):
        value = (1 + flat[d, 0]) * AGAINST_ANY
        for seat in range(2):
            own = hand[d, seat]
            for _ in range(2000):
                worst = 0.0
                for lo, hi, kept in orderings():
                    short = kept * (AGAINST_ANY[hi] - AGAINST_ANY[lo]) - (value[hi] + own[hi] - value[lo] - own[lo])
                    # Against tight 3-bet/4-bet ranges pairs have nearly identical equity, so a higher pair's
                    # own correction must never sit below a lower pair's (bug 117).
                    if kept == PAIR_GAP:
                        short = max(short, own[lo] - own[hi])
                    if short > 1e-6:
                        own[lo] -= short * COMBOS[hi] / (COMBOS[lo] + COMBOS[hi])
                        own[hi] += short * COMBOS[lo] / (COMBOS[lo] + COMBOS[hi])
                        worst = max(worst, short)
                if worst < 1e-4:
                    break
    return hand


def rust_depth(flat, hand):
    lines = lambda v: ",\n".join("            " + ", ".join(f"{x + 0.0:.3f}" for x in v[k : k + 13]) for k in range(0, 169, 13))
    return (f"Depth {{\n        edge: {flat[0]:.4f}, seat: {flat[1]:.4f}, raiser: {flat[2]:.4f},\n"
            f"        hand: [[\n{lines(hand[0])},\n        ], [\n{lines(hand[1])},\n        ]],\n    }}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--write", action="store_true")
    a = ap.parse_args()
    paths = sorted((ROOT / "tools/pot_share_measurements").glob("*.tsv"))
    rounds = [load(p) for p in paths]
    small = np.array([len(l) == 2 and RANKS.index(l[0]) < 4 for l in LABELS]) * COMBOS
    for k, (path, seen) in enumerate(zip(paths, rounds)):
        p = fit(sum((r for j, r in enumerate(rounds) if j != k), []))
        err, equity, lean = [], [], []
        for s in seen:
            d = s.equity + s.design() @ p - s.share
            w = s.held * (s.weight > 0)
            err.append(w @ abs(d) / w.sum())
            equity.append(w @ abs(s.equity - s.share) / w.sum())
            lean.append(small @ d / small.sum())
        print(f"{path.name}: held hands off by {100 * np.mean(err):.1f}% of the pot (equity alone {100 * np.mean(equity):.1f}%), "
              f"22 to 55 lean {100 * np.mean(np.abs(lean)):.1f}%")
    flat, hand = tables(fit(sum(rounds, [])))
    ordered = in_order(flat, hand)
    print(f"orderings moved a hand by at most {100 * np.abs(ordered - hand).max():.1f}% of the pot, "
          f"{100 * (np.abs(ordered - hand) * COMBOS / 1326).sum(2).mean():.2f}% on average")
    hand = ordered
    if a.write:
        text = RUST.read_text(encoding="utf-8")
        for name, d in (("SHALLOW", 0), ("DEEP", 1)):
            text, n = re.subn(rf"static {name}: Depth = .*?\n    \}};", lambda _: f"static {name}: Depth = {rust_depth(flat[d], hand[d])};", text, flags=re.S)
            assert n == 1, name
        RUST.write_text(text, encoding="utf-8", newline="\n")
        print("wrote", RUST.relative_to(ROOT))


if __name__ == "__main__":
    main()
