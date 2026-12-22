# Flop verdicts per hand against exact solves

"Fine": within 1% of the pot of the best action. "Error": loses more than 5% of the pot. Bands as in `engine/baseline-band.ts` (close from 25%, far under 8%). Ranges are the gate's narrow 3-bet-pot ranges, golden_v2 bet sizes, flop decisions only. Reproduce with `tools/flop_verdicts.py`.

| Flop | "Far" verdicts that were fine | "Close" verdicts that were errors | Real errors called "far" | Top action is an error | Mean loss of top action |
|---|---|---|---|---|---|
| flop0 | 11% | 0.1% | 99% | 0.0% | 0.12% |
| flop1 | 26% | 0.9% | 98% | 0.7% | 0.25% |
| flop2 | 16% | 0.8% | 97% | 0.7% | 0.14% |
| flop3 | 21% | 0.0% | 100% | 0.0% | 0.05% |
| flop4 | 16% | 1.3% | 99% | 1.2% | 0.18% |
| flop5 | 19% | 0.2% | 100% | 0.2% | 0.11% |
| flop6 | 23% | 1.9% | 97% | 0.2% | 0.21% |
| flop7 | 20% | 1.1% | 95% | 0.9% | 0.18% |
| flop8 | 22% | 0.0% | 100% | 0.0% | 0.17% |
| flop9 | 52% | 0.0% | 99% | 0.0% | 0.03% |
| **all** | 21% | 0.7% | 98% | 0.4% | 0.14% |
