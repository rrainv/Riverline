# Every solve kept, and hands with the seats they really had

Approved by the owner on 2026-12-24 (`AL-38`, `AL-39`), with one addition: Riverline shows exactly how much space it uses. Sizes marked "estimate" get measured first.

## 1. Every solve kept

**After this you can:** close Riverline, open it next week, and find any spot you solved by its board, open at once, with every hand and every bet as you left it.

**How it is today.** The desktop app remembers the last eight river and eight turn solves until it closes. Flops are not remembered. After a restart everything is solved again.

**What is kept**
| Part | Flop | Turn | River |
|---|---|---|---|
| The question: board, ranges, pot, stack, rake, bet sizes, locks | yes | yes | yes |
| The headline: value for each side, accuracy or tier, time, date, solver version | yes | yes | yes |
| What every hand does and what each action is worth, on that street | yes | yes | yes |
| Every river after a turn | | no: solved again when opened | |

A turn solve holds a strategy for each of up to 48 rivers, about a thousand times the turn itself (estimate). A river solves quickly from the kept turn, so it is not worth the space. One kept street should take 50 to 300 KB (estimate).

**Rules**
- Each kept solve is one file in the app's own folder, apart from the study data. Files can be counted to the byte and give their space back when removed; a database inside the app can do neither. Hands, nights and evidence are not migrated or touched. If the solves are lost, nothing you recorded is.
- The same question opens the kept answer. Any difference in ranges, sizes, rake or locks is another question.
- Each solve carries its solver and network version. After an update an old one still opens, says it is from an older version, and offers to solve again. Old and new numbers are never mixed.
- Stopped solves are not kept. Next cards solved ahead are kept only once you open them.
- Solver, Review and street by street use the same store, so a spot solved in one is ready in the others.
- When the space limit is reached, the oldest full strategies go first and pinned ones stay. The question and headline stay, so the spot is still listed and can be solved again.

**On screen:** a list in Solver, searched by board, street and date, with pin and remove. Settings shows exactly how much space Riverline uses, in parts (program and networks, study data and the app's own cache, kept solves), and can clear the solves. Kit components that exist; no new visual pattern.

**Out:** sharing solves, syncing them, a solve library in the download.

## 2. Hands with the seats they really had

**After this you can:** record or paste a four-handed hand and have it judged as four-handed.

**How it is today.** A saved hand has 2, 6 or 8 seats. A pasted hand with four players is stored as six-handed and one with seven as eight-handed, so the preflop baseline can be for the wrong table.

**The change.** A saved hand may have any count from 2 to 8. Old hands stay valid and are not rewritten. A six-handed hand from before may have had fewer players: Riverline cannot know, so it stays as it is until you correct it, and the correction is added to the hand, not written over it.

**Limits**
- Nine seats wait: the felt table has eight places, and a ninth is a new visual pattern.
- Seven has no solved preflop table yet. Until it does, the nearest solved size is used and named.
- An older Riverline cannot read a backup with the new counts. Updating first solves it.

## Order
Seats first: it is smaller and makes the 4 and 5 player tables useful. Kept solves come after next cards solved ahead, because both need the same way of writing a solve down.

## Answered: yes to all three
1. **How much space may kept solves take?** Recommended: 1 GB, changeable in Settings.
2. **Do backups include solves?** Recommended: no, only pinned questions and headlines, so backups stay small.
3. **Any seat count from 2 to 8 for recorded hands, with nine later?** Recommended: yes.
