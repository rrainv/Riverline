#!/usr/bin/env python3
"""Independent exact Malmuth-Harville ICM oracle for verifying engine/icm.ts."""

import argparse
import json


def icm_exact(stacks: list[float], payouts: list[float]) -> list[float]:
    n = len(stacks)
    alive = [i for i, s in enumerate(stacks) if s > 0]
    paid = min(len(payouts), len(alive))
    eq = [0.0] * n
    total = sum(stacks)

    def rec(place: int, rem_total: float, prob: float, used: set[int]) -> None:
        if place >= paid or rem_total <= 0:
            return
        prize = payouts[place]
        for idx in alive:
            if idx in used:
                continue
            p = prob * (stacks[idx] / rem_total)
            eq[idx] += p * prize
            if place + 1 < paid:
                used.add(idx)
                rec(place + 1, rem_total - stacks[idx], p, used)
                used.remove(idx)

    rec(0, total, 1.0, set())
    return eq


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--fixtures", action="store_true")
    args = parser.parse_args()
    if args.fixtures:
        cases = [
            {
                "name": "3p_50_30_20",
                "stacks": [5000, 3000, 2000],
                "payouts": [50, 30, 20],
            },
            {
                "name": "4p_sng_bubble",
                "stacks": [6000, 4000, 2500, 1000],
                "payouts": [50, 30, 20],
            },
            {
                "name": "6p_bubble_top4",
                "stacks": [120_000, 95_000, 80_000, 65_000, 40_000, 20_000],
                "payouts": [40, 27, 19, 14],
            },
        ]
        out = []
        for c in cases:
            out.append({**c, "equities": icm_exact(c["stacks"], c["payouts"])})
        print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
