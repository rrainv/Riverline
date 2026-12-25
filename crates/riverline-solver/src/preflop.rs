//! Preflop solver: vector-form DCFR over the 169 hand classes on the full betting tree, for 2 to 9
//! players with equal stacks. Design and limits: `docs/plans/2026-12-21-preflop-solver-design.md`.
//!
//! Model, version 1:
//! - Fixed raise sizes per level (open, 3-bet, 4-bet, then jam); a raise that would commit about
//!   45% of the stack or more becomes a jam.
//! - At most two players see a flop: once a player has called the current bet, players behind
//!   may only fold or raise. After a re-raise only the two raisers stay in; everyone else folds
//!   without a decision (no cold 4-bets, no caller reply to a squeeze). Limps are off unless
//!   `allow_limp` is set.
//! - With `three_way` set the limit is three players: a second caller is allowed, a caller answers a
//!   squeeze, and a player behind a 3-bet may 4-bet or call cold. After a 4-bet only the players who
//!   have raised stay in.
//! - A pot that reaches a flop is shared by equity, corrected by what hands were measured to collect
//!   after the flop (`pot_share`): seat, who raised last, the hand itself and the stack left behind.
//!   The corrections cancel out between the players, so the pot is conserved before rake.
//! - Card removal between two hands is exact (the 169x169 conditionals); between more than two
//!   hands it is ignored.

use crate::pot_share::{Corrections, PotShare};
use crate::pushfold::{preflop_eq_table, HAND_CLASS_LABELS, NUM_CLASSES};
use crate::threeway::{dot, Compressed, ThreeWayEquity};
use std::sync::OnceLock;

pub const MAX_SEATS: usize = 9;
const NC: usize = NUM_CLASSES;
const MAX_RAISE_LEVEL: u8 = 4;

#[derive(Clone, Debug)]
pub struct PreflopConfig {
    /// 2 to 9. Seats are in action order; the last seat is the big blind, the one before it the
    /// small blind. Heads-up: seat 0 is the small blind (button) and acts first.
    pub n_players: usize,
    pub stack_bb: f64,
    /// Ante every player posts (dead money).
    pub ante_bb: f64,
    /// Extra dead money posted by the big blind.
    pub bb_ante_bb: f64,
    /// Raise-to for a first raise from any seat except the small blind.
    pub open_size_bb: f64,
    /// Raise-to for a first raise from the small blind at a table of three or more.
    pub sb_open_size_bb: f64,
    /// Raise-to for the heads-up small blind.
    pub hu_open_size_bb: f64,
    /// Multiplier on the last raise-to for a 3-bet in position and out of position.
    pub three_bet_ip: f64,
    pub three_bet_oop: f64,
    /// Multiplier on the last raise-to for a 4-bet.
    pub four_bet: f64,
    /// A jam is offered at every raise level when the stack is at most this many bb.
    pub jam_max_stack_bb: f64,
    /// Only fold, call and jam exist (push/fold). Used to anchor against the exact solver.
    pub jam_only: bool,
    pub allow_limp: bool,
    pub rake_pct: f64,
    pub rake_cap_bb: f64,
    /// What hands collect after the flop beyond their equity; `None` shares every pot by equity.
    pub share: Option<PotShare>,
    /// Up to three players may see a flop (see the module notes). Slower: needs three-way equity.
    pub three_way: bool,
    pub iterations: u32,
}

impl Default for PreflopConfig {
    fn default() -> Self {
        Self {
            n_players: 6,
            stack_bb: 100.0,
            ante_bb: 0.0,
            bb_ante_bb: 0.0,
            open_size_bb: 2.5,
            sb_open_size_bb: 3.0,
            hu_open_size_bb: 2.0,
            three_bet_ip: 3.0,
            three_bet_oop: 4.0,
            four_bet: 2.2,
            jam_max_stack_bb: 25.0,
            jam_only: false,
            allow_limp: false,
            rake_pct: 0.0,
            rake_cap_bb: 0.0,
            share: None,
            three_way: false,
            iterations: 400,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Act {
    Fold,
    Check,
    Call,
    /// Raise to this total (bb, including the blind already posted).
    Raise(f64),
    AllIn,
}

impl Act {
    fn token(&self) -> String {
        match self {
            Act::Fold => "f".to_string(),
            Act::Check => "x".to_string(),
            Act::Call => "c".to_string(),
            Act::Raise(t) => format!("r{}", trim_num(*t)),
            Act::AllIn => "j".to_string(),
        }
    }
}

fn trim_num(v: f64) -> String {
    let s = format!("{v:.2}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    Decision,
    FoldOut { winner: u8 },
    Showdown,
}

struct Node {
    kind: Kind,
    player: u8,
    acts: Vec<Act>,
    children: Vec<usize>,
    /// Everything each player has put in so far (blinds, antes, bets).
    contrib: [f64; MAX_SEATS],
    live: u16,
    /// The smallest stack still behind at a showdown; none means the pot goes by equity.
    behind: f64,
    last_raiser: Option<u8>,
    history: String,
}

#[derive(Clone, Copy)]
struct St {
    invest: [f64; MAX_SEATS],
    live: u16,
    all_in: u16,
    acted: u16,
    max_bet: f64,
    raise_level: u8,
    last_raise_to: f64,
    last_raiser: Option<u8>,
    /// Everyone who has raised so far.
    raisers: u16,
    callers: u8,
    actor: u8,
}

fn postflop_rank(n: usize, seat: usize) -> usize {
    if n == 2 {
        // Heads-up the small blind (seat 0) acts last after the flop.
        return if seat == 0 { 1 } else { 0 };
    }
    if seat == n - 2 {
        0
    } else if seat == n - 1 {
        1
    } else {
        seat + 2
    }
}

fn snap_half(x: f64) -> f64 {
    (x * 2.0).round() * 0.5
}

fn bit(i: usize) -> u16 {
    1u16 << i
}

struct Builder<'a> {
    cfg: &'a PreflopConfig,
    nodes: Vec<Node>,
}

impl Builder<'_> {
    fn contrib_of(&self, st: &St) -> [f64; MAX_SEATS] {
        let n = self.cfg.n_players;
        let mut c = [0.0; MAX_SEATS];
        for (i, slot) in c.iter_mut().enumerate().take(n) {
            *slot = st.invest[i] + self.cfg.ante_bb + if i == n - 1 { self.cfg.bb_ante_bb } else { 0.0 };
        }
        c
    }

    fn next_actor(&self, st: &St) -> Option<u8> {
        let n = self.cfg.n_players;
        let can_act = st.live & !st.all_in;
        if can_act == 0 {
            return None;
        }
        if can_act.count_ones() == 1 {
            let only = can_act.trailing_zeros() as usize;
            if st.invest[only] + 1e-9 >= st.max_bet && (st.acted & bit(only) != 0 || st.all_in != 0) {
                return None;
            }
        }
        for step in 1..=n {
            let s = (st.actor as usize + step) % n;
            if can_act & bit(s) == 0 {
                continue;
            }
            if st.acted & bit(s) == 0 || st.invest[s] + 1e-9 < st.max_bet {
                return Some(s as u8);
            }
        }
        None
    }

    fn push_terminal(&mut self, st: &St, history: &str) -> usize {
        let id = self.nodes.len();
        let contrib = self.contrib_of(st);
        let kind = if st.live.count_ones() == 1 {
            Kind::FoldOut { winner: st.live.trailing_zeros() as u8 }
        } else {
            Kind::Showdown
        };
        let stack_left = self
            .live_players(st.live)
            .map(|i| self.cfg.stack_bb - st.invest[i])
            .fold(f64::INFINITY, f64::min);
        self.nodes.push(Node {
            kind,
            player: 0,
            acts: Vec::new(),
            children: Vec::new(),
            contrib,
            live: st.live,
            behind: if stack_left > 1e-9 { stack_left } else { 0.0 },
            last_raiser: st.last_raiser,
            history: history.to_string(),
        });
        id
    }

    fn live_players(&self, mask: u16) -> impl Iterator<Item = usize> {
        let n = self.cfg.n_players;
        (0..n).filter(move |&i| mask & bit(i) != 0)
    }

    fn actions_for(&self, st: &St, p: usize) -> Vec<Act> {
        let cfg = self.cfg;
        let n = cfg.n_players;
        let to_call = st.max_bet - st.invest[p];
        let stack_left = cfg.stack_bb - st.invest[p];
        let facing_raise = st.raise_level > 0;
        let mut acts = Vec::new();
        if to_call > 1e-9 {
            acts.push(Act::Fold);
            let limp = !facing_raise;
            let max_callers = if cfg.three_way { 2 } else { 1 };
            let call_ok = if limp { cfg.allow_limp && st.callers < max_callers } else { st.callers < max_callers };
            if call_ok || cfg.jam_only && st.max_bet + 1e-9 >= cfg.stack_bb {
                acts.push(Act::Call);
            }
        } else {
            acts.push(Act::Check);
        }
        if st.raise_level >= MAX_RAISE_LEVEL || stack_left <= to_call + 1e-9 {
            return acts;
        }
        let mut raises: Vec<Act> = Vec::new();
        let mut want_jam = cfg.jam_only || cfg.stack_bb <= cfg.jam_max_stack_bb || st.raise_level >= 3;
        if !cfg.jam_only && st.raise_level < 3 {
            let target = match st.raise_level {
                0 => {
                    let base = if n == 2 {
                        cfg.hu_open_size_bb
                    } else if p == n - 2 {
                        cfg.sb_open_size_bb
                    } else {
                        cfg.open_size_bb
                    };
                    // Iso-raise over limpers adds 1 bb per limper (e.g. 3.5 bb over 1 limper).
                    base + st.callers as f64
                }
                1 => {
                    let raiser = st.last_raiser.map(|r| r as usize).unwrap_or(0);
                    let ip = postflop_rank(n, p) > postflop_rank(n, raiser);
                    let mult = if ip { cfg.three_bet_ip } else { cfg.three_bet_oop };
                    st.last_raise_to * mult + st.callers as f64 * st.last_raise_to
                }
                _ => st.last_raise_to * cfg.four_bet,
            };
            let min_to = st.max_bet * 2.0;
            let t = snap_half(target).max(min_to);
            if t >= cfg.stack_bb * 0.45 || t >= cfg.stack_bb - 0.5 {
                want_jam = true;
            } else if t > st.max_bet + 1e-9 {
                raises.push(Act::Raise(t));
            }
        }
        acts.extend(raises);
        if want_jam {
            acts.push(Act::AllIn);
        }
        acts
    }

    fn apply(&self, st: &St, p: usize, act: Act) -> St {
        let mut s = *st;
        match act {
            Act::Fold => {
                s.live &= !bit(p);
            }
            Act::Check => {
                s.acted |= bit(p);
            }
            Act::Call => {
                s.invest[p] = s.max_bet.min(self.cfg.stack_bb);
                if s.invest[p] + 1e-9 >= self.cfg.stack_bb {
                    s.all_in |= bit(p);
                }
                s.acted |= bit(p);
                s.callers += 1;
            }
            Act::Raise(t) => {
                s.invest[p] = t;
                s.max_bet = t;
                s.last_raise_to = t;
                s.raise_level += 1;
                s.acted = bit(p);
                s.callers = 0;
                self.narrow(&mut s, p);
                s.last_raiser = Some(p as u8);
            }
            Act::AllIn => {
                s.invest[p] = self.cfg.stack_bb;
                s.all_in |= bit(p);
                if self.cfg.stack_bb > s.max_bet + 1e-9 {
                    s.max_bet = self.cfg.stack_bb;
                    s.last_raise_to = self.cfg.stack_bb;
                    s.raise_level += 1;
                    s.acted = bit(p);
                    s.callers = 0;
                    self.narrow(&mut s, p);
                    s.last_raiser = Some(p as u8);
                } else {
                    s.acted |= bit(p);
                    s.callers += 1;
                }
            }
        }
        s
    }

    /// Who stays in after `p` raises. Must run before `last_raiser` is updated to `p`.
    fn narrow(&self, s: &mut St, p: usize) {
        s.raisers |= bit(p);
        if !self.cfg.three_way {
            narrow_to_the_raisers(s, p);
        } else if s.raise_level >= 3 {
            s.live &= s.raisers;
        }
    }

    fn rec(&mut self, st: St, history: &str) -> usize {
        if st.live.count_ones() == 1 {
            return self.push_terminal(&st, history);
        }
        let Some(actor) = self.next_actor(&st) else {
            return self.push_terminal(&st, history);
        };
        let mut st = st;
        st.actor = actor;
        let p = actor as usize;
        let acts = self.actions_for(&st, p);
        let id = self.nodes.len();
        let contrib = self.contrib_of(&st);
        self.nodes.push(Node {
            kind: Kind::Decision,
            player: actor,
            acts: acts.clone(),
            children: Vec::new(),
            contrib,
            live: st.live,
            behind: 0.0,
            last_raiser: st.last_raiser,
            history: history.to_string(),
        });
        let mut children = Vec::with_capacity(acts.len());
        for act in &acts {
            let next = self.apply(&st, p, *act);
            let h = if history.is_empty() { act.token() } else { format!("{history}-{}", act.token()) };
            children.push(self.rec(next, &h));
        }
        self.nodes[id].children = children;
        id
    }
}

/// The two-player rule: at most two players see a flop, and after a re-raise only the two raisers stay in: every other hand
/// folds without a decision (a cold 4-bet and a caller's reply to a squeeze are not modelled). Anything
/// looser forces somebody to fold a hand they would call with, which bends the whole tree.
/// Must run before `last_raiser` is updated to `p`.
fn narrow_to_the_raisers(s: &mut St, p: usize) {
    if let Some(previous) = s.last_raiser.map(usize::from) {
        if s.raise_level >= 2 && previous != p {
            s.live = bit(p) | bit(previous);
        }
    }
}

/// Strategy-sum weight below which a hand counts as never reaching a node (full reach sums to about a
/// third of the iteration count).
const UNREACHED_SUM: f64 = 0.5;

/// How often an opponent slips, while training, into an action chosen at random.
const TREMBLE: f64 = 0.001;

/// Suffix on a caller's position in `SpotExport::line`.
pub const CALL_MARK: char = '*';

/// Suffix on a raiser's position in an exported spot when that raise was all in.
pub const ALL_IN_MARK: char = '!';

fn initial_state(cfg: &PreflopConfig) -> St {
    let n = cfg.n_players;
    let mut invest = [0.0; MAX_SEATS];
    let (sb, bb) = if n == 2 { (0, 1) } else { (n - 2, n - 1) };
    invest[sb] = 0.5;
    invest[bb] = 1.0;
    St {
        invest,
        live: (1u16 << n) - 1,
        all_in: 0,
        acted: 0,
        max_bet: 1.0,
        raise_level: 0,
        last_raise_to: 1.0,
        last_raiser: None,
        raisers: 0,
        callers: 0,
        actor: (n - 1) as u8,
    }
}

/// Boards sampled for the three-way equity table: the standard error of a pot share is about half a
/// percent for one triple of hands and far less for a range.
const THREE_WAY_DRAWS: usize = 12_000;

/// Three-way equity and exact 3-way card-removal reach mass tables.
/// Building them takes seconds, so they are kept for the life of the program.
fn three_way_tables() -> &'static (Compressed, Compressed) {
    static TABLES: OnceLock<(Compressed, Compressed)> = OnceLock::new();
    TABLES.get_or_init(|| {
        let equity = ThreeWayEquity::sample(THREE_WAY_DRAWS, 5, 8);
        let eq_c = Compressed::build(|i, j, k| equity.share(i, j, k));
        let mass_c = Compressed::build(|_, _, _| 1.0);
        (eq_c, mass_c)
    })
}

/// Equity of hand `i` against `j` times the chance of meeting `j`.
fn weighted_equity() -> &'static [f64] {
    static TABLE: OnceLock<Vec<f64>> = OnceLock::new();
    TABLE.get_or_init(|| {
        let t = preflop_eq_table();
        t.eq.iter().zip(&t.p_cond).map(|(e, p)| e * p).collect()
    })
}

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Train,
    /// Evaluate the average profile.
    Eval,
    /// This player best-responds; everyone else plays the average strategy.
    BestResponse(usize),
}

pub struct PreflopSolution {
    pub config: PreflopConfig,
    nodes: Vec<Node>,
    avg: Vec<Vec<f32>>,
    pub iterations: u32,
    /// Sum over players of (best response value minus equilibrium value), in bb per hand.
    pub exploitability_bb: f64,
    /// Per player (action order), the same quantity.
    pub exploitability_by_player: Vec<f64>,
}

struct Solver<'a> {
    cfg: &'a PreflopConfig,
    nodes: Vec<Node>,
    regret: Vec<Vec<f32>>,
    strat_sum: Vec<Vec<f32>>,
    /// Reach-independent `t^5`-weighted average of `sigma`, used for hands that never reach a node
    /// (`strat_sum < UNREACHED_SUM`) instead of the single noisy last iterate (bug 117).
    unweighted_sum: Vec<Vec<f32>>,
    avg: Vec<Vec<f32>>,
}

impl Solver<'_> {
    fn sigma(&self, node: usize, mode: Mode) -> Vec<f64> {
        let nd = &self.nodes[node];
        let na = nd.acts.len();
        let mut out = vec![0.0; na * NC];
        if mode == Mode::Train {
            let r = &self.regret[node];
            for h in 0..NC {
                let mut sum = 0.0;
                for a in 0..na {
                    sum += (r[a * NC + h] as f64).max(0.0);
                }
                for a in 0..na {
                    out[a * NC + h] = if sum > 1e-12 { (r[a * NC + h] as f64).max(0.0) / sum } else { 1.0 / na as f64 };
                }
            }
        } else {
            let s = &self.avg[node];
            for h in 0..NC {
                let mut sum = 0.0;
                for a in 0..na {
                    sum += s[a * NC + h] as f64;
                }
                for a in 0..na {
                    out[a * NC + h] = if sum > 1e-12 { s[a * NC + h] as f64 / sum } else { 1.0 / na as f64 };
                }
            }
        }
        out
    }

    /// Mass with which player `k` holds a hand consistent with having reached here.
    fn scalar_mass(reach_k: &[f64; NC]) -> f64 {
        let t = preflop_eq_table();
        let mut m = 0.0;
        for h in 0..NC {
            m += t.prior[h] * reach_k[h];
        }
        m
    }

    fn pc_dot(reach_k: &[f64; NC], out: &mut [f64; NC]) {
        let t = preflop_eq_table();
        for i in 0..NC {
            out[i] = dot(&t.p_cond[i * NC..(i + 1) * NC], reach_k);
        }
    }

    fn terminal(&self, node: usize, trav: usize, reach: &[[f64; NC]; MAX_SEATS]) -> [f64; NC] {
        let cfg = self.cfg;
        let n = cfg.n_players;
        let nd = &self.nodes[node];
        let pot: f64 = nd.contrib[..n].iter().sum();
        let c_i = nd.contrib[trav];
        let mut out = [0.0; NC];
        // Weight from every player other than the traverser (and the live opponent at a showdown).
        // Opponents at a showdown, the one who acts first after the flop first.
        let mut opponents: Vec<usize> = match nd.kind {
            Kind::Showdown if nd.live & bit(trav) != 0 => {
                (0..n).filter(|&j| j != trav && nd.live & bit(j) != 0).collect()
            }
            _ => Vec::new(),
        };
        opponents.sort_by_key(|&j| postflop_rank(n, j));
        let mut scalar_w = 1.0;
        let mut per_h_w: Option<[f64; NC]> = None;
        for k in 0..n {
            if k == trav || opponents.contains(&k) {
                continue;
            }
            if n == 2 {
                let mut w = [0.0; NC];
                Self::pc_dot(&reach[k], &mut w);
                per_h_w = Some(w);
            } else {
                scalar_w *= Self::scalar_mass(&reach[k]);
            }
        }
        let mut weight = [scalar_w; NC];
        if let Some(w) = per_h_w {
            for h in 0..NC {
                weight[h] *= w[h];
            }
        }
        match nd.kind {
            Kind::Decision => unreachable!(),
            Kind::FoldOut { winner } => {
                let payoff = if winner as usize == trav { pot - c_i } else { -c_i };
                for h in 0..NC {
                    out[h] = payoff * weight[h];
                }
            }
            Kind::Showdown => {
                if nd.live & bit(trav) == 0 {
                    for h in 0..NC {
                        out[h] = -c_i * weight[h];
                    }
                } else {
                    let rake = if cfg.rake_pct > 0.0 { (cfg.rake_pct * pot).min(cfg.rake_cap_bb.max(0.0)) } else { 0.0 };
                    let pot_net = pot - rake;
                    // What a hand collects beyond its equity: `scale * (edge * (equity - even) + own - theirs)`.
                    let model = cfg.share.as_ref().filter(|_| nd.behind > 0.0);
                    let players = opponents.len() + 1;
                    let even = 1.0 / players as f64;
                    let model = model.map(|m| m.at(nd.behind / pot));
                    let own_of = |m: &Corrections, seat: usize| {
                        let place = 1 + opponents.iter().filter(|&&o| postflop_rank(n, o) < postflop_rank(n, seat)).count()
                            + usize::from(seat != trav && postflop_rank(n, trav) < postflop_rank(n, seat));
                        m.own(place, players, nd.last_raiser.map(|r| usize::from(r) == seat))
                    };
                    let (scale, edge) = model.as_ref().map_or((0.0, 0.0), |m| (m.scale, m.edge()));
                    // Weight of each opponent that a hand can meet, and the same times what their hands collect.
                    let mut met = Vec::with_capacity(opponents.len());
                    for &o in &opponents {
                        let (mut a, mut d) = ([0.0; NC], [0.0; NC]);
                        Self::pc_dot(&reach[o], &mut a);
                        if let Some(m) = &model {
                            let mut worth = reach[o];
                            for (w, extra) in worth.iter_mut().zip(own_of(m, o)) {
                                *w *= extra;
                            }
                            Self::pc_dot(&worth, &mut d);
                        }
                        met.push((a, d));
                    }
                    let own = model.as_ref().map_or([0.0; NC], |m| own_of(m, trav));
                    if let [first, second] = opponents[..] {
                        if scalar_w == 0.0 {
                            return out;
                        }
                        let (eq_table, mass_table) = three_way_tables();
                        let equity = eq_table.apply(&eq_table.project(0, &reach[first]), &eq_table.project(1, &reach[second]));
                        let p0_m = mass_table.project(0, &reach[first]);
                        let p1_m = mass_table.project(1, &reach[second]);
                        let mass = mass_table.apply(&p0_m, &p1_m);
                        let theirs = if let Some(m) = &model {
                            let mut w0 = reach[first];
                            for (w, extra) in w0.iter_mut().zip(own_of(m, first)) {
                                *w *= extra;
                            }
                            let mut w1 = reach[second];
                            for (w, extra) in w1.iter_mut().zip(own_of(m, second)) {
                                *w *= extra;
                            }
                            let t0 = mass_table.apply(&mass_table.project(0, &w0), &p1_m);
                            let t1 = mass_table.apply(&p0_m, &mass_table.project(1, &w1));
                            let mut combined = [0.0; NC];
                            for i in 0..NC {
                                combined[i] = 0.5 * (t0[i] + t1[i]);
                            }
                            combined
                        } else {
                            [0.0; NC]
                        };
                        for i in 0..NC {
                            let m_i = mass[i];
                            let share = equity[i] + scale * (edge * (equity[i] - even * m_i) + own[i] * m_i - theirs[i]);
                            out[i] = (pot_net * share - c_i * m_i) * weight[i];
                        }
                        return out;
                    }
                    let won = weighted_equity();
                    let rj = &reach[opponents[0]];
                    let (mass, theirs) = &met[0];
                    for i in 0..NC {
                        let equity = dot(&won[i * NC..(i + 1) * NC], rj);
                        let share = equity + scale * (edge * (equity - even * mass[i]) + own[i] * mass[i] - theirs[i]);
                        out[i] = (pot_net * share - c_i * mass[i]) * weight[i];
                    }
                }
            }
        }
        out
    }

    fn walk(&mut self, node: usize, trav: usize, reach: &mut [[f64; NC]; MAX_SEATS], mode: Mode, t: f64) -> [f64; NC] {
        if self.nodes[node].kind != Kind::Decision {
            return self.terminal(node, trav, reach);
        }
        let p = self.nodes[node].player as usize;
        let na = self.nodes[node].acts.len();
        let sig = self.sigma(node, if matches!(mode, Mode::Train) { Mode::Train } else { Mode::Eval });
        let saved = reach[p];
        let mut vals: Vec<[f64; NC]> = Vec::with_capacity(na);
        // While training, opponents now and then take an action their strategy never does. Without it a
        // line nobody takes is never learned from, and its "strategy" is noise that screens show as advice.
        let slip = if mode == Mode::Train && p != trav { TREMBLE } else { 0.0 };
        for a in 0..na {
            for h in 0..NC {
                reach[p][h] = saved[h] * (sig[a * NC + h] * (1.0 - slip) + slip / na as f64);
            }
            // Nothing an opponent never does can be worth anything to the player being updated.
            if p != trav && reach[p].iter().all(|&w| w == 0.0) {
                vals.push([0.0; NC]);
                continue;
            }
            let child = self.nodes[node].children[a];
            vals.push(self.walk(child, trav, reach, mode, t));
        }
        reach[p] = saved;
        let mut out = [0.0; NC];
        let best_responding = matches!(mode, Mode::BestResponse(b) if b == p);
        if p == trav && best_responding {
            for h in 0..NC {
                let mut best = f64::NEG_INFINITY;
                for v in vals.iter() {
                    best = best.max(v[h]);
                }
                out[h] = best;
            }
            return out;
        }
        if p == trav {
            for h in 0..NC {
                let mut ev = 0.0;
                for a in 0..na {
                    ev += sig[a * NC + h] * vals[a][h];
                }
                out[h] = ev;
            }
            if mode == Mode::Train {
                for a in 0..na {
                    for h in 0..NC {
                        let idx = a * NC + h;
                        self.regret[node][idx] += (vals[a][h] - out[h]) as f32;
                        self.strat_sum[node][idx] += (saved[h] * sig[idx]) as f32;
                        self.unweighted_sum[node][idx] += sig[idx] as f32;
                    }
                }
            }
            return out;
        }
        for a in 0..na {
            for h in 0..NC {
                out[h] += vals[a][h];
            }
        }
        out
    }

    fn discount(&mut self, t: f64) {
        let pos = t.powf(1.5) / (t.powf(1.5) + 1.0);
        let neg = 0.5;
        let strat = (t / (t + 1.0)).powi(5);
        for node in 0..self.nodes.len() {
            if self.nodes[node].kind != Kind::Decision {
                continue;
            }
            for v in self.regret[node].iter_mut() {
                *v *= if *v > 0.0 { pos as f32 } else { neg as f32 };
            }
            for v in self.strat_sum[node].iter_mut() {
                *v *= strat as f32;
            }
            for v in self.unweighted_sum[node].iter_mut() {
                *v *= strat as f32;
            }
        }
    }

    fn snapshot_avg(&mut self) {
        for node in 0..self.nodes.len() {
            if self.nodes[node].kind != Kind::Decision {
                continue;
            }
            let mut avg = self.strat_sum[node].clone();
            // A hand that almost never gets here has no meaningful reach-weighted average.
            // Use its `t^5`-weighted time-average of `sigma` (rather than the oscillating last iterate).
            let na = self.nodes[node].acts.len();
            for h in 0..NC {
                let reached: f64 = (0..na).map(|a| avg[a * NC + h] as f64).sum();
                if reached < UNREACHED_SUM {
                    for a in 0..na {
                        avg[a * NC + h] = self.unweighted_sum[node][a * NC + h];
                    }
                }
            }
            self.avg[node] = avg;
        }
    }

    fn root_reach(&self) -> [[f64; NC]; MAX_SEATS] {
        [[1.0; NC]; MAX_SEATS]
    }
}

/// Number of nodes in the tree for `cfg`, without solving it.
pub fn count_nodes(cfg: &PreflopConfig) -> usize {
    let mut b = Builder { cfg, nodes: Vec::new() };
    b.rec(initial_state(cfg), "");
    b.nodes.len()
}

/// Solves the preflop tree described by `cfg`.
pub fn solve_preflop(cfg: &PreflopConfig) -> Result<PreflopSolution, String> {
    if !(2..=MAX_SEATS).contains(&cfg.n_players) {
        return Err("Preflop solver supports 2 to 9 players.".to_string());
    }
    if cfg.stack_bb < 2.0 {
        return Err("Stack must be at least 2 bb.".to_string());
    }
    let n = cfg.n_players;
    let mut b = Builder { cfg, nodes: Vec::new() };
    b.rec(initial_state(cfg), "");
    let nodes = b.nodes;
    let mut regret = Vec::with_capacity(nodes.len());
    let mut strat_sum = Vec::with_capacity(nodes.len());
    let mut unweighted_sum = Vec::with_capacity(nodes.len());
    let mut avg = Vec::with_capacity(nodes.len());
    for nd in &nodes {
        let len = if nd.kind == Kind::Decision { nd.acts.len() * NC } else { 0 };
        regret.push(vec![0.0f32; len]);
        strat_sum.push(vec![0.0f32; len]);
        unweighted_sum.push(vec![0.0f32; len]);
        avg.push(vec![0.0f32; len]);
    }
    let mut s = Solver { cfg, nodes, regret, strat_sum, unweighted_sum, avg };
    for it in 1..=cfg.iterations {
        let t = it as f64;
        for trav in 0..n {
            let mut reach = s.root_reach();
            s.walk(0, trav, &mut reach, Mode::Train, t);
        }
        s.discount(t);
    }
    s.snapshot_avg();
    let table = preflop_eq_table();
    let mut by_player = vec![0.0; n];
    for (i, slot) in by_player.iter_mut().enumerate() {
        let mut r1 = s.root_reach();
        let br = s.walk(0, i, &mut r1, Mode::BestResponse(i), 1.0);
        let mut r2 = s.root_reach();
        let ev = s.walk(0, i, &mut r2, Mode::Eval, 1.0);
        let mut gap = 0.0;
        for h in 0..NC {
            gap += table.prior[h] * (br[h] - ev[h]);
        }
        *slot = gap;
    }
    let total: f64 = by_player.iter().sum();
    Ok(PreflopSolution {
        config: cfg.clone(),
        nodes: s.nodes,
        avg: s.avg,
        iterations: cfg.iterations,
        exploitability_bb: total,
        exploitability_by_player: by_player,
    })
}

/// One decision node's solved mix.
pub struct NodeMix<'a> {
    pub player: usize,
    pub actions: &'a [Act],
    /// `freq[a][h]`: probability of action `a` with hand class `h`.
    pub freq: Vec<[f64; NC]>,
}

impl PreflopSolution {
    pub fn node_count(&self) -> usize {
        self.nodes.len()
    }

    /// Mix at the decision node reached by `history` (actions joined by '-', for example
    /// `"f-f-f-r2.5"`). The empty string is the first decision.
    pub fn mix_at(&self, history: &str) -> Option<NodeMix<'_>> {
        let id = self.nodes.iter().position(|n| n.kind == Kind::Decision && n.history == history)?;
        let nd = &self.nodes[id];
        let na = nd.acts.len();
        let s = &self.avg[id];
        let mut freq = vec![[0.0; NC]; na];
        for h in 0..NC {
            let mut sum = 0.0;
            for a in 0..na {
                sum += s[a * NC + h] as f64;
            }
            for (a, row) in freq.iter_mut().enumerate() {
                row[h] = if sum > 1e-12 { s[a * NC + h] as f64 / sum } else { 1.0 / na as f64 };
            }
        }
        Some(NodeMix { player: nd.player as usize, actions: &nd.acts, freq })
    }

    /// Percentage of all combos (0 to 100) that take action `a` at the node.
    pub fn action_pct(&self, history: &str, a: usize) -> Option<f64> {
        let mix = self.mix_at(history)?;
        let t = preflop_eq_table();
        Some(100.0 * (0..NC).map(|h| t.prior[h] * mix.freq[a][h]).sum::<f64>())
    }

    /// The same percentage of the hands the player actually holds here, given their own earlier actions.
    pub fn reached_action_pct(&self, history: &str, a: usize) -> Option<f64> {
        let mix = self.mix_at(history)?;
        let t = preflop_eq_table();
        let mut reach = t.prior;
        let tokens: Vec<&str> = history.split('-').filter(|x| !x.is_empty()).collect();
        for step in 0..tokens.len() {
            let before = self.mix_at(&tokens[..step].join("-"))?;
            if before.player == mix.player {
                let taken = before.actions.iter().position(|x| x.token() == tokens[step])?;
                for h in 0..NC {
                    reach[h] *= before.freq[taken][h];
                }
            }
        }
        let all: f64 = reach.iter().sum();
        Some(100.0 * (0..NC).map(|h| reach[h] * mix.freq[a][h]).sum::<f64>() / all.max(1e-12))
    }

    pub fn class_label(h: usize) -> &'static str {
        HAND_CLASS_LABELS[h]
    }
}

/// One solved decision node in a form the app can store: the spots a player can name (first in,
/// facing an open, and, for a 3-bet, a 4-bet or a 5-bet jam, the player who was just re-raised). In a
/// three-way tree also the spots with one or two callers on the way, and everyone asked about a 3-bet.
pub struct SpotExport {
    /// `rfi`, `facing_open`, `facing_3bet`, `facing_4bet` or `facing_5bet`.
    pub kind: &'static str,
    pub history: String,
    pub seat: usize,
    pub position: String,
    /// Positions of the raisers so far, in order.
    pub raisers: Vec<String>,
    /// Everyone who put chips in by choice so far, in order: raisers as above, callers with `*`.
    pub line: Vec<String>,
    /// Action tokens: `f` fold, `x` check, `c` call, `r<size>` raise to, `j` jam.
    pub actions: Vec<String>,
    /// `actions.len() x 169` bytes, `255 * frequency`; each hand class sums to exactly 255.
    pub freq_u8: Vec<u8>,
}

const SPOT_KINDS: [&str; 5] = ["rfi", "facing_open", "facing_3bet", "facing_4bet", "facing_5bet"];

fn quantize(mix: &[[f64; NC]]) -> Vec<u8> {
    let na = mix.len();
    let mut out = vec![0u8; na * NC];
    for h in 0..NC {
        let mut q = vec![0i32; na];
        let mut best = 0usize;
        for a in 0..na {
            q[a] = (mix[a][h] * 255.0).round() as i32;
            if mix[a][h] > mix[best][h] {
                best = a;
            }
        }
        let diff = 255 - q.iter().sum::<i32>();
        q[best] = (q[best] + diff).clamp(0, 255);
        for a in 0..na {
            out[a * NC + h] = q[a] as u8;
        }
    }
    out
}

impl PreflopSolution {
    fn node_mix(&self, id: usize) -> Vec<[f64; NC]> {
        let nd = &self.nodes[id];
        let na = nd.acts.len();
        let s = &self.avg[id];
        let mut freq = vec![[0.0; NC]; na];
        for h in 0..NC {
            let mut sum = 0.0;
            for a in 0..na {
                sum += s[a * NC + h] as f64;
            }
            for (a, row) in freq.iter_mut().enumerate() {
                row[h] = if sum > 1e-12 { s[a * NC + h] as f64 / sum } else { 1.0 / na as f64 };
            }
        }
        freq
    }

    /// Every named spot in the tree. `labels` are the seat labels in action order.
    pub fn export_spots(&self, labels: &[String]) -> Vec<SpotExport> {
        let mut out = Vec::new();
        let mut path: Vec<(usize, Act)> = Vec::new();
        self.export_dfs(0, labels, &mut path, &mut out);
        out
    }

    fn export_dfs(&self, id: usize, labels: &[String], path: &mut Vec<(usize, Act)>, out: &mut Vec<SpotExport>) {
        let nd = &self.nodes[id];
        if nd.kind != Kind::Decision {
            return;
        }
        let raises: Vec<(usize, bool)> = path
            .iter()
            .filter(|(_, a)| matches!(a, Act::Raise(_) | Act::AllIn))
            .map(|(p, a)| (*p, matches!(a, Act::AllIn)))
            .collect();
        let callers = path.iter().filter(|(_, a)| matches!(a, Act::Call)).count();
        let first_in = path.iter().find(|(_, a)| !matches!(a, Act::Fold));
        let is_limped = first_in.is_some_and(|(_, a)| matches!(a, Act::Call | Act::Check));
        // Pots with more callers than a spot can name stay out; limped pots export only when allow_limp is on.
        let max_callers = if self.config.three_way { 2 } else if is_limped && self.config.allow_limp { 1 } else { 0 };
        if callers > max_callers || (is_limped && !self.config.allow_limp) {
            return;
        }
        if nd.acts.len() >= 2 {
            let raisers: Vec<usize> = raises.iter().map(|(p, _)| *p).collect();
            // Facing two raises everybody still in is asked in a three-way tree. Otherwise only the
            // player who was just re-raised is (the app refuses the other spots).
            let re_raised = raisers.len() < 2 || raisers[raisers.len() - 2] == nd.player as usize;
            let asked = re_raised || self.config.three_way && raisers.len() == 2;
            // The deeper the raising, the rarer a caller on the way: those spots would fill the file.
            let most = if self.config.n_players > 6 { [2, 2, 1, 0, 0] } else { [2, 2, 2, 1, 0] };
            let common = callers <= most.get(raisers.len()).copied().unwrap_or(0);
            if raisers.len() < SPOT_KINDS.len() && asked && common {
                let kind = if is_limped && raisers.is_empty() { "facing_limp" } else { SPOT_KINDS[raisers.len()] };
                let mix = self.node_mix(id);
                out.push(SpotExport {
                    kind,
                    history: nd.history.clone(),
                    seat: nd.player as usize,
                    position: labels.get(nd.player as usize).cloned().unwrap_or_default(),
                    // An all-in raise is marked, or its spot would share a name with the sized raise.
                    raisers: raises
                        .iter()
                        .map(|(r, all_in)| {
                            let label = labels.get(*r).cloned().unwrap_or_default();
                            if *all_in { format!("{label}{ALL_IN_MARK}") } else { label }
                        })
                        .collect(),
                    line: path
                        .iter()
                        .filter_map(|(p, a)| {
                            let label = labels.get(*p).cloned().unwrap_or_default();
                            match a {
                                Act::Raise(_) => Some(label),
                                Act::AllIn => Some(format!("{label}{ALL_IN_MARK}")),
                                Act::Call => Some(format!("{label}{CALL_MARK}")),
                                Act::Fold | Act::Check => None,
                            }
                        })
                        .collect(),
                    actions: nd.acts.iter().map(Act::token).collect(),
                    freq_u8: quantize(&mix),
                });
            }
        }
        for (a, act) in nd.acts.iter().enumerate() {
            path.push((nd.player as usize, *act));
            self.export_dfs(nd.children[a], labels, path, out);
            path.pop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pushfold::{solve_pushfold, PushFoldRequest};

    fn jam_only_hu(stack: f64, iterations: u32) -> PreflopConfig {
        PreflopConfig {
            n_players: 2,
            stack_bb: stack,
            jam_only: true,
            jam_max_stack_bb: 100.0,
            iterations,
            ..PreflopConfig::default()
        }
    }

    #[test]
    fn heads_up_jam_or_fold_matches_the_exact_push_fold_solver() {
        let sol = solve_preflop(&jam_only_hu(8.0, 600)).unwrap();
        let push = sol.action_pct("", 1).unwrap();
        // BB faces a jam: actions are fold, call.
        let call = sol.action_pct("j", 1).unwrap();
        let exact = solve_pushfold(&PushFoldRequest {
            stacks_bb: vec![8.0, 8.0],
            payouts: vec![],
            sb_bb: 0.5,
            bb_bb: 1.0,
            ante_bb: 0.0,
            bb_ante_bb: 0.0,
            max_callers: 1,
            iters: 1000,
        })
        .unwrap();
        let exact_push = exact.push_pct[0];
        let exact_call = exact.call_spots[0].call_pct;
        assert!((push - exact_push).abs() < 1.5, "push {push} vs exact {exact_push}");
        assert!((call - exact_call).abs() < 1.5, "call {call} vs exact {exact_call}");
        assert!(sol.exploitability_bb < 0.01, "exploitability {}", sol.exploitability_bb);
    }

    #[test]
    fn exported_spots_are_named_and_each_hand_sums_to_one() {
        let cfg = PreflopConfig { n_players: 3, stack_bb: 30.0, iterations: 60, ..PreflopConfig::default() };
        let sol = solve_preflop(&cfg).unwrap();
        let labels: Vec<String> = vec!["BTN".into(), "SB".into(), "BB".into()];
        let spots = sol.export_spots(&labels);
        assert!(spots.iter().any(|s| s.kind == "rfi" && s.position == "BTN" && s.history.is_empty()));
        assert!(spots.iter().any(|s| s.kind == "facing_open" && s.raisers == vec!["BTN".to_string()]));
        assert!(
            !spots.iter().any(|s| s.kind == "facing_3bet" && s.raisers.first().map(String::as_str) != Some(s.position.as_str())),
            "a cold player facing a 3-bet must not be exported"
        );
        for s in &spots {
            assert_eq!(s.freq_u8.len(), s.actions.len() * NC);
            for h in 0..NC {
                let sum: u32 = (0..s.actions.len()).map(|a| s.freq_u8[a * NC + h] as u32).sum();
                assert_eq!(sum, 255, "{} {} class {h}", s.kind, s.history);
            }
        }
    }

    #[test]
    fn pot_is_conserved_at_every_terminal_without_rake() {
        let cfg = PreflopConfig { n_players: 4, stack_bb: 40.0, iterations: 1, ..PreflopConfig::default() };
        let mut b = Builder { cfg: &cfg, nodes: Vec::new() };
        b.rec(initial_state(&cfg), "");
        let mut terminals = 0;
        for nd in &b.nodes {
            if nd.kind == Kind::Decision {
                continue;
            }
            terminals += 1;
            let pot: f64 = nd.contrib[..4].iter().sum();
            assert!(pot >= 1.5 - 1e-9, "pot {pot}");
            assert!(nd.live.count_ones() <= 2, "more than two players at a terminal: {}", nd.history);
        }
        assert!(terminals > 20);
    }

    #[test]
    fn six_max_hundred_big_blinds_opens_tighter_early_and_is_close_to_equilibrium() {
        let cfg = PreflopConfig { n_players: 6, stack_bb: 100.0, share: Some(PotShare::measured()), iterations: 250, ..PreflopConfig::default() };
        let sol = solve_preflop(&cfg).unwrap();
        // Action index 1 is the raise at an unopened pot (0 = fold).
        let utg = sol.action_pct("", 1).unwrap();
        let btn = sol.action_pct("f-f-f", 1).unwrap();
        assert!(utg < btn, "UTG {utg} should open fewer hands than BTN {btn}");
        assert!(btn > 15.0 && btn < 75.0, "BTN opens {btn}%");
        assert!(sol.exploitability_bb < 0.5, "exploitability {} bb", sol.exploitability_bb);
        assert!(sol.node_count() > 100);
    }

    fn class(label: &str) -> usize {
        HAND_CLASS_LABELS.iter().position(|l| *l == label).unwrap()
    }

    #[test]
    fn every_exported_spot_has_its_own_name_even_where_a_jam_and_a_raise_are_both_open() {
        let cfg = PreflopConfig { n_players: 3, stack_bb: 20.0, iterations: 20, ..PreflopConfig::default() };
        let sol = solve_preflop(&cfg).unwrap();
        let labels: Vec<String> = ["BTN", "SB", "BB"].iter().map(|s| s.to_string()).collect();
        let spots = sol.export_spots(&labels);
        let mut seen = std::collections::HashSet::new();
        for s in &spots {
            assert!(seen.insert((s.kind, s.position.clone(), s.raisers.clone())), "twice: {} {} {:?}", s.kind, s.position, s.raisers);
        }
        assert!(spots.iter().any(|s| s.raisers == vec!["BTN".to_string()]));
        assert!(spots.iter().any(|s| s.raisers == vec!["BTN!".to_string()]));
    }

    #[test]
    fn after_a_re_raise_only_the_two_raisers_decide_and_aces_re_raise() {
        let cfg = PreflopConfig { n_players: 3, stack_bb: 30.0, iterations: 300, ..PreflopConfig::default() };
        let sol = solve_preflop(&cfg).unwrap();
        let aa = class("AA");
        // The big blind facing an open and a call: aces must squeeze.
        let squeeze = sol.mix_at("r2.5-c").unwrap();
        let fold = squeeze.actions.iter().position(|a| matches!(a, Act::Fold)).unwrap();
        assert!(squeeze.freq[fold][aa] < 0.05, "AA folds {}", squeeze.freq[fold][aa]);
        // The next decision is the opener's; the first caller is out and gets none.
        assert_eq!(sol.mix_at("r2.5-c-r12.5").unwrap().player, 0);
        let answer = sol.mix_at("r2.5-c-r12.5-j").unwrap();
        assert_eq!(answer.player, 2);
        assert!(answer.actions.iter().any(|a| matches!(a, Act::Call)));
        // Facing a single open, aces never fold and the button's opener is re-raised sometimes.
        let bb = sol.mix_at("r2.5-f").unwrap();
        let raise_any: f64 = bb.actions.iter().enumerate().filter(|(_, a)| matches!(a, Act::Raise(_) | Act::AllIn)).map(|(i, _)| bb.freq[i][aa]).sum();
        assert!(raise_any > 0.5, "AA re-raises {raise_any}");
        // A hand that never opens still gets an answer to a 3-bet: trash folds, not an even split.
        // (the big blind is folded without a decision once the small blind 3-bets)
        let vs_three = sol.mix_at("r2.5-r10").unwrap();
        assert_eq!(vs_three.player, 0);
        let fold = vs_three.actions.iter().position(|a| matches!(a, Act::Fold)).unwrap();
        assert!(vs_three.freq[fold][class("72o")] > 0.9, "72o folds {}", vs_three.freq[fold][class("72o")]);
    }

    #[test]
    fn every_pot_is_shared_out_in_full_whatever_the_seats_and_stacks() {
        // What the players of each pot win and lose together, as a share of it: `(live, history, loss)`.
        let losses = |share: Option<PotShare>| -> Vec<(u32, String, f64)> {
            let cfg = PreflopConfig { n_players: 4, stack_bb: 60.0, share, three_way: true, iterations: 1, ..PreflopConfig::default() };
            let mut b = Builder { cfg: &cfg, nodes: Vec::new() };
            b.rec(initial_state(&cfg), "");
            let s = Solver { cfg: &cfg, nodes: b.nodes, regret: Vec::new(), strat_sum: Vec::new(), unweighted_sum: Vec::new(), avg: Vec::new() };
            let table = preflop_eq_table();
            let reach = s.root_reach();
            let showdowns = s.nodes.iter().enumerate().filter(|(_, nd)| nd.kind == Kind::Showdown);
            showdowns
                .map(|(id, nd)| {
                    let total: f64 = (0..4).map(|p| s.terminal(id, p, &reach).iter().zip(&table.prior).map(|(v, w)| v * w).sum::<f64>()).sum();
                    (nd.live.count_ones(), nd.history.clone(), total / nd.contrib[..4].iter().sum::<f64>())
                })
                .collect()
        };
        let (equity, measured) = (losses(None), losses(Some(PotShare::measured())));
        let (mut two, mut three) = (0, 0);
        for ((live, history, by_equity), (_, _, loss)) in equity.iter().zip(&measured) {
            if *live == 2 {
                assert!(loss.abs() < 1e-6, "'{history}' loses {loss}");
                two += 1;
            } else {
                // Exact 3-way card removal: pot leakage is now bounded by basis truncation (< 0.2%).
                assert!(by_equity.abs() < 0.002, "'{history}' loses {by_equity}");
                assert!((loss - by_equity).abs() < 0.002, "'{history}': the corrections lose {}", loss - by_equity);
                three += 1;
            }
        }
        assert!(two > 20 && three > 20, "{two} and {three} pots");
    }

    #[test]
    fn three_way_trees_name_every_spot_once_and_let_a_caller_answer_a_squeeze() {
        let cfg = PreflopConfig { n_players: 4, stack_bb: 100.0, share: Some(PotShare::measured()), three_way: true, iterations: 60, ..PreflopConfig::default() };
        let sol = solve_preflop(&cfg).unwrap();
        let labels: Vec<String> = ["CO", "BTN", "SB", "BB"].iter().map(|s| s.to_string()).collect();
        let spots = sol.export_spots(&labels);
        let mut seen = std::collections::HashSet::new();
        for s in &spots {
            assert!(seen.insert((s.kind, s.position.clone(), s.line.clone())), "twice: {} {} {:?}", s.kind, s.position, s.line);
        }
        let fold = |position: &str, line: &[&str], hand: &str| {
            let spot = spots.iter().find(|s| s.position == position && s.line == line).unwrap_or_else(|| panic!("no {position} {line:?}"));
            f64::from(spot.freq_u8[class(hand)]) / 255.0
        };
        assert!(fold("BTN", &["CO", "BTN*", "BB"], "72o") > 0.9);
        assert!(fold("BTN", &["CO", "BTN*", "BB"], "AA") < 0.05);
        assert!(fold("SB", &["CO", "BTN"], "72o") > 0.95);
        assert!(fold("SB", &["CO", "BTN"], "AA") < 0.05);
        assert!(fold("BB", &["CO", "BTN*"], "AA") < 0.05);
    }

    #[test]
    fn what_hands_collect_after_the_flop_makes_the_big_blind_fold_more() {
        let fold_pct = |share: Option<PotShare>| {
            let cfg = PreflopConfig { n_players: 2, stack_bb: 100.0, share, hu_open_size_bb: 2.5, iterations: 300, ..PreflopConfig::default() };
            solve_preflop(&cfg).unwrap().action_pct("r2.5", 0).unwrap()
        };
        let (measured, equity) = (fold_pct(Some(PotShare::measured())), fold_pct(None));
        assert!(measured > equity + 5.0, "{measured} vs {equity}");
    }

    #[test]
    fn lines_the_solve_never_takes_still_keep_premium_hands() {
        let cfg = PreflopConfig { n_players: 6, stack_bb: 15.0, open_size_bb: 2.0, sb_open_size_bb: 2.0, rake_pct: 0.05, rake_cap_bb: 2.5, share: Some(PotShare::measured()), three_way: true, iterations: 800, ..PreflopConfig::default() };
        let sol = solve_preflop(&cfg).unwrap();
        let labels: Vec<String> = ["UTG", "HJ", "CO", "BTN", "SB", "BB"].iter().map(|s| s.to_string()).collect();
        let mut folded = Vec::new();
        for s in sol.export_spots(&labels).iter().filter(|s| s.kind == "facing_open") {
            for hand in ["AA", "KK"] {
                let fold = f64::from(s.freq_u8[class(hand)]) / 255.0;
                if fold > 0.05 {
                    folded.push(format!("{hand} {} {:?} {fold:.2}", s.position, s.line));
                }
            }
        }
        assert!(folded.is_empty(), "{} spots, first: {:?}", folded.len(), &folded[..folded.len().min(5)]);
    }

    #[test]
    fn allow_limp_respects_player_cap_and_folds_trash() {
        let cfg = PreflopConfig {
            n_players: 6,
            stack_bb: 100.0,
            allow_limp: true,
            three_way: false,
            share: Some(PotShare::measured()),
            iterations: 120,
            ..PreflopConfig::default()
        };
        let sol = solve_preflop(&cfg).unwrap();
        // No terminal showdown may exceed 2 live players when three_way is false.
        for nd in &sol.nodes {
            if nd.kind == Kind::Showdown {
                assert!(nd.live.count_ones() <= 2, "showdown at '{}' has {} live players", nd.history, nd.live.count_ones());
            }
        }
        // UTG folds at least half of hands (regression: uncapped limps let UTG limp 100%).
        let utg_fold = sol.action_pct("", 0).unwrap();
        assert!(utg_fold > 50.0, "UTG folded only {utg_fold:.1}%");
        // Iso-raise over 1 limper is 3.5 bb (open_size 2.5 + 1.0 per limper), and facing_limp spots export cleanly.
        let hj_vs_utg_limp = sol.mix_at("c").expect("HJ facing UTG limp");
        assert!(hj_vs_utg_limp.actions.contains(&Act::Raise(3.5)), "expected 3.5 bb iso-raise, got {:?}", hj_vs_utg_limp.actions);
        let labels: Vec<String> = ["UTG", "HJ", "CO", "BTN", "SB", "BB"].iter().map(|s| s.to_string()).collect();
        let limp_spots: Vec<_> = sol.export_spots(&labels).into_iter().filter(|s| s.kind == "facing_limp").collect();
        assert!(!limp_spots.is_empty(), "expected facing_limp spots when allow_limp is enabled");
    }
}
