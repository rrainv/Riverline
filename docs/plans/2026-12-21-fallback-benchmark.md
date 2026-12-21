# Fallback benchmark (2026-12-21)

Produced by `node tools/benchmark-fallbacks.mjs --write`. Reference: the solved ladder (44785 cases). Policy under test: the formula anchors.

Formula anchors against solved ladder trees: 44785 cases (hand class x spot), combo-weighted.
Blunder rate (recommended action far from the solved tree): 23.7%, differs 0.2%, close 76.2%, mean total variation 24.1 points, top-action agreement 76.0%.

| Group | Cases | Blunder rate | Differs | Mean TV | Top-action agreement |
|---|---|---|---|---|---|
| facing_open|6-max|40 bb | 2366 | 36.8% | 0.1% | 36.9 | 62.9% |
| facing_open|6-max|30 bb | 2366 | 36.5% | 0.1% | 36.7 | 63.3% |
| facing_open|6-max|50 bb | 2366 | 35.6% | 0.2% | 36.0 | 64.0% |
| facing_open|8-max|40 bb | 4563 | 28.6% | 0.2% | 28.9 | 71.1% |
| facing_open|8-max|30 bb | 4563 | 28.5% | 0.1% | 28.8 | 71.2% |
| facing_open|8-max|50 bb | 4563 | 27.9% | 0.1% | 28.3 | 71.8% |
| facing_open|6-max|60 bb | 2366 | 25.4% | 0.4% | 26.2 | 73.9% |
| facing_open|6-max|100 bb | 2366 | 25.3% | 0.2% | 26.0 | 74.2% |
| facing_open|8-max|60 bb | 4563 | 18.8% | 0.2% | 19.2 | 80.8% |
| facing_open|8-max|100 bb | 4563 | 18.6% | 0.2% | 19.1 | 80.9% |
| rfi|6-max|30 bb | 845 | 16.6% | 0.0% | 16.9 | 83.2% |
| rfi|6-max|40 bb | 845 | 14.1% | 0.2% | 14.3 | 85.8% |
| rfi|6-max|50 bb | 845 | 13.5% | 0.1% | 13.7 | 86.2% |
| rfi|8-max|30 bb | 1183 | 13.4% | 0.1% | 13.8 | 86.2% |
| rfi|6-max|60 bb | 845 | 12.6% | 0.1% | 12.6 | 87.3% |
| rfi|8-max|40 bb | 1183 | 11.7% | 0.3% | 11.9 | 88.1% |
| rfi|6-max|100 bb | 845 | 11.3% | 0.1% | 11.9 | 88.4% |
| rfi|8-max|50 bb | 1183 | 11.2% | 0.0% | 11.4 | 88.4% |
| rfi|8-max|60 bb | 1183 | 10.4% | 0.2% | 10.5 | 89.3% |
| rfi|8-max|100 bb | 1183 | 9.5% | 0.1% | 10.0 | 90.0% |

Obvious-decision suite (1743 decisions):
- formula anchors: 1743 answered, 0 unanswered, 91 failures
  - a premium hand never folds first in: 26
  - a premium hand never folds to a single open: 65
- solved ladder: 1743 answered, 0 unanswered, 0 failures
