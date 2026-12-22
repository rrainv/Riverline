#!/usr/bin/env python3
"""How often is a flop verdict wrong for the hand it is about?

Review bands a played action by how often the fast (neural) solver plays it with that hand
(engine/baseline-band.ts). This scores those bands against an exact solve of the same spot, hand by
hand. Inputs per flop: the exact action values (golden_flop --verdict-dump) and the neural strategy
(bench_flop_ort --out). Usage:

    python tools/flop_verdicts.py data/flop_verdicts [--write docs/plans/<date>-flop-verdicts.md]

Spots are weighted by how often the exact solution reaches them with that hand; within a spot every
action counts once, because which one a player takes is not known.
"""
import glob
import os
import sys

CLOSE_MIN, DIFFERS_MIN = 25.0, 8.0  # engine/baseline-band.ts
FINE_LOSS_PCT = 1.0   # an action within this much of the pot of the best one is fine
BAD_LOSS_PCT = 5.0    # an action losing more than this is a real error (roadmap blunder line)


def read_strategy(path):
    nodes = {}
    for line in open(path):
        if line.startswith('#'):
            continue
        parts = line.split()
        nodes[int(parts[0])] = [float(x) for x in parts[1:]]
    return nodes


def read_values(path):
    pot, nodes, current = None, [], None
    for line in open(path):
        parts = line.split()
        if parts[0] == 'pot':
            pot = float(parts[1])
        elif parts[0] == 'node':
            current = (int(parts[1]), int(parts[3]), [])
            nodes.append(current)
        else:
            current[2].append((int(parts[0]), float(parts[1]), [float(x) for x in parts[2:]]))
    return pot, nodes


def score(values_path, strategy_path):
    pot, nodes = read_values(values_path)
    strategy = read_strategy(strategy_path)
    acc = {k: 0.0 for k in ('total', 'far', 'differs', 'close', 'far_but_fine', 'close_but_bad',
                            'bad', 'bad_flagged', 'spots', 'best_bad', 'best_loss')}
    for node_id, na, hands in nodes:
        flat = strategy[node_id]
        r = len(flat) // na
        total_weight = sum(w for _, w, _ in hands)
        if total_weight <= 0:
            continue
        for i, w, evs in hands:
            mix = [flat[a * r + i] for a in range(na)]
            best = max(evs)
            loss = [100.0 * (best - v) / pot for v in evs]
            top = max(range(na), key=lambda a: mix[a])
            acc['spots'] += w
            acc['best_loss'] += w * loss[top]
            acc['best_bad'] += w * (loss[top] > BAD_LOSS_PCT)
            for a in range(na):
                share = 100.0 * mix[a]
                band = 'close' if share >= CLOSE_MIN else 'differs' if share >= DIFFERS_MIN else 'far'
                acc['total'] += w
                acc[band] += w
                acc['far_but_fine'] += w * (band == 'far' and loss[a] <= FINE_LOSS_PCT)
                acc['close_but_bad'] += w * (band == 'close' and loss[a] > BAD_LOSS_PCT)
                acc['bad'] += w * (loss[a] > BAD_LOSS_PCT)
                acc['bad_flagged'] += w * (loss[a] > BAD_LOSS_PCT and band == 'far')
    return acc


def pct(a, b):
    return 100.0 * a / b if b else 0.0


def row(name, a):
    return (f"| {name} | {pct(a['far_but_fine'], a['far']):.0f}% | {pct(a['close_but_bad'], a['close']):.1f}% "
            f"| {pct(a['bad_flagged'], a['bad']):.0f}% | {pct(a['best_bad'], a['spots']):.1f}% "
            f"| {a['best_loss'] / a['spots']:.2f}% |")


def main():
    folder = sys.argv[1]
    out = sys.argv[sys.argv.index('--write') + 1] if '--write' in sys.argv else None
    lines = [
        '| Flop | "Far" verdicts that were fine | "Close" verdicts that were errors | Real errors called "far" '
        '| Top action is an error | Mean loss of top action |',
        '|---|---|---|---|---|---|',
    ]
    total = {}
    for values in sorted(glob.glob(os.path.join(folder, 'values_*.txt'))):
        key = os.path.basename(values)[len('values_'):-len('.txt')]
        acc = score(values, os.path.join(folder, f'student_{key}.txt'))
        lines.append(row(key, acc))
        for k, v in acc.items():
            total[k] = total.get(k, 0.0) + v / acc['spots']  # every flop counts equally
    lines.append(row('**all**', total))
    text = '\n'.join(lines)
    print(text)
    if out:
        with open(out, 'w', encoding='utf-8', newline='\n') as f:
            f.write('# Flop verdicts per hand against exact solves\n\n'
                    f'"Fine": within {FINE_LOSS_PCT:g}% of the pot of the best action. "Error": loses more than '
                    f'{BAD_LOSS_PCT:g}% of the pot. Bands as in `engine/baseline-band.ts` (close from {CLOSE_MIN:g}%, '
                    f'far under {DIFFERS_MIN:g}%). Ranges are the gate\'s narrow 3-bet-pot ranges, golden_v2 bet sizes, '
                    'flop decisions only. Reproduce with `tools/flop_verdicts.py`.\n\n' + text + '\n')


if __name__ == '__main__':
    main()
