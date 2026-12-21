# Fallback benchmark (2026-12-21)

Produced by `node tools/benchmark-fallbacks.mjs --write`. Reference: the solved ladder (44785 cases). Policy under test: the formula anchors.

Formula anchors against solved ladder trees: 44785 cases (hand class x spot), combo-weighted.
Blunder rate (recommended action far from the solved tree): 19.3%, differs 0.2%, close 80.6%, mean total variation 19.5 points, top-action agreement 80.4%.

| Group | Cases | Blunder rate | Differs | Mean TV | Top-action agreement |
|---|---|---|---|---|---|
| facing_open|6-max|40 bb | 2366 | 29.4% | 0.2% | 29.3 | 70.2% |
| facing_open|6-max|30 bb | 2366 | 29.3% | 0.1% | 29.1 | 70.5% |
| facing_open|6-max|50 bb | 2366 | 28.2% | 0.1% | 28.2 | 71.4% |
| facing_open|8-max|40 bb | 4563 | 22.9% | 0.1% | 23.0 | 76.8% |
| facing_open|8-max|30 bb | 4563 | 22.8% | 0.1% | 22.9 | 76.9% |
| facing_open|8-max|50 bb | 4563 | 22.1% | 0.1% | 22.2 | 77.7% |
| facing_open|6-max|60 bb | 2366 | 18.2% | 0.2% | 18.8 | 81.4% |
| rfi|6-max|30 bb | 845 | 18.0% | 0.0% | 18.0 | 81.9% |
| facing_open|6-max|100 bb | 2366 | 17.9% | 0.3% | 18.5 | 81.6% |
| rfi|8-max|30 bb | 1183 | 15.1% | 0.0% | 15.2 | 84.8% |
| rfi|6-max|40 bb | 845 | 15.1% | 0.2% | 15.3 | 84.5% |
| rfi|6-max|50 bb | 845 | 14.5% | 0.2% | 14.8 | 84.9% |
| facing_open|8-max|60 bb | 4563 | 14.0% | 0.2% | 14.5 | 85.5% |
| facing_open|8-max|100 bb | 4563 | 13.8% | 0.3% | 14.3 | 85.6% |
| rfi|6-max|60 bb | 845 | 13.4% | 0.1% | 13.3 | 86.4% |
| rfi|8-max|40 bb | 1183 | 12.9% | 0.1% | 13.2 | 86.7% |
| rfi|8-max|50 bb | 1183 | 12.5% | 0.2% | 12.8 | 86.9% |
| rfi|6-max|100 bb | 845 | 12.1% | 0.4% | 12.7 | 87.3% |
| rfi|8-max|60 bb | 1183 | 11.1% | 0.0% | 11.1 | 88.7% |
| rfi|8-max|100 bb | 1183 | 10.2% | 0.3% | 10.7 | 89.2% |

Obvious-decision suite (1743 decisions):
- formula anchors: 1743 answered, 0 unanswered, 91 failures
  - a premium hand never folds first in: 26
  - a premium hand never folds to a single open: 65
- solved ladder: 1743 answered, 0 unanswered, 0 failures
