use riverline_solver::river::{RiverNodeFlat, RiverSolverCore};
use std::time::Instant;

struct Rng(u64);
impl Rng { fn next(&mut self)->u64{ self.0^=self.0<<13; self.0^=self.0>>7; self.0^=self.0<<17; self.0 } fn f(&mut self)->f64{ (self.next()%1_000_000) as f64/1e6 } }

// Build HU river tree: bet sizes as pot fractions, raise cap, all-in.
fn build(pot: f64, stack: f64, bets: &[f64], raise_cap: u32) -> Vec<RiverNodeFlat> {
    let mut nodes: Vec<RiverNodeFlat> = Vec::new();
    fn rec(nodes:&mut Vec<RiverNodeFlat>, pot:f64, stack:f64, bets:&[f64], cap:u32,
           player:u8, inv:[f64;2], facing:bool, raises:u32, checked:bool)->usize{
        let id = nodes.len();
        nodes.push(RiverNodeFlat{is_terminal:false,player,terminal_reason:0,invest0:inv[0],invest1:inv[1],action_next:vec![]});
        let mut kids=vec![];
        let p = player as usize; let o = 1-p;
        if facing {
            // fold
            let fid=nodes.len(); nodes.push(RiverNodeFlat{is_terminal:true,player,terminal_reason:0,invest0:inv[0],invest1:inv[1],action_next:vec![]}); kids.push(fid);
            // call
            let mut ni=inv; ni[p]=ni[o].min(stack);
            let cid=nodes.len(); nodes.push(RiverNodeFlat{is_terminal:true,player,terminal_reason:1,invest0:ni[0].max(ni[1]),invest1:ni[0].max(ni[1]),action_next:vec![]}); kids.push(cid);
            if inv[o] < stack {
                let cur_pot = pot+inv[0]+inv[1];
                let mut sizes:Vec<f64>=vec![];
                if raises < cap { for b in bets { let to = inv[o] + b*(cur_pot + (inv[o]-inv[p])); if to < stack*0.95 { sizes.push(to);} } }
                sizes.push(stack);
                for to in sizes { let mut ni=inv; ni[p]=to; kids.push(rec(nodes,pot,stack,bets,cap,o as u8,ni,true,raises+1,false)); }
            }
        } else {
            if checked { let cid=nodes.len(); nodes.push(RiverNodeFlat{is_terminal:true,player,terminal_reason:1,invest0:inv[0],invest1:inv[1],action_next:vec![]}); kids.push(cid);} 
            else { kids.push(rec(nodes,pot,stack,bets,cap,o as u8,inv,false,raises,true)); }
            let cur_pot = pot+inv[0]+inv[1];
            let mut sizes:Vec<f64>=vec![];
            for b in bets { let to=inv[p]+b*cur_pot; if to < stack*0.95 {sizes.push(to);} }
            sizes.push(stack);
            for to in sizes { let mut ni=inv; ni[p]=to; kids.push(rec(nodes,pot,stack,bets,cap,o as u8,ni,true,raises,false)); }
        }
        nodes[id].action_next=kids; id
    }
    rec(&mut nodes,pot,stack,bets,raise_cap,0,[0.0,0.0],false,0,false);
    nodes
}

fn main(){
    let args:Vec<String>=std::env::args().collect();
    let r:usize=args.get(1).map(|s|s.parse().unwrap()).unwrap_or(1081);
    let cap:u32=args.get(2).map(|s|s.parse().unwrap()).unwrap_or(2);
    let iters:u32=args.get(3).map(|s|s.parse().unwrap()).unwrap_or(100);
    let mut rng=Rng(0x9E3779B97F4A7C15);
    // board = cards 0..5; combos from remaining 47
    let mut combos=vec![]; for a in 5u8..52 { for b in (a+1)..52 { combos.push((a,b)); } }
    // shuffle and keep r
    for i in (1..combos.len()).rev(){ let j=(rng.next() as usize)%(i+1); combos.swap(i,j);} combos.truncate(r);
    let mut sc:Vec<(f64,u8,u8)>=combos.iter().map(|&(a,b)|(((rng.next()%3000) as f64),a,b)).collect();
    sc.sort_by(|x,y|x.0.partial_cmp(&y.0).unwrap());
    let card0:Vec<u8>=sc.iter().map(|x|x.1).collect(); let card1:Vec<u8>=sc.iter().map(|x|x.2).collect();
    let scores:Vec<f64>=sc.iter().map(|x|x.0).collect();
    let mut bs=vec![]; let mut be=vec![]; let mut i=0; while i<r { let mut j=i; while j<r && scores[j]==scores[i] {j+=1;} bs.push(i); be.push(j); i=j; }
    let oop:Vec<f64>=(0..r).map(|_|0.2+rng.f()).collect(); let ip:Vec<f64>=(0..r).map(|_|0.2+rng.f()).collect();
    let mut z=0.0; for i in 0..r { for j in 0..r { if card0[i]!=card0[j]&&card0[i]!=card1[j]&&card1[i]!=card0[j]&&card1[i]!=card1[j] { z+=oop[i]*ip[j]; } } }
    let nodes=build(20.0,100.0,&[0.33,0.75],cap);
    let dec=nodes.iter().filter(|n|!n.is_terminal).count();
    let acts:usize=nodes.iter().map(|n|n.action_next.len()).sum();
    let mut core=RiverSolverCore::new(20.0,0.0,0.0,1.5,0.0,2.0,card0,card1,scores,oop,ip,bs,be,z,nodes);
    let t=Instant::now(); core.step_iterations(iters); let el=t.elapsed().as_secs_f64();
    let lines=core.nodes.iter().filter(|n|n.is_terminal&&n.terminal_reason==1&&n.invest0<99.0).count();
    let br=core.compute_best_response();
    println!("lines_to_next_street={} expl={:.3}% pot", lines, br.exploitability_pct_pot);
    println!("R={} cap={} decision_nodes={} actions={} iters={} -> {:.1} ms ({:.3} ms/iter)", r,cap,dec,acts,iters,el*1e3, el*1e3/iters as f64);
}
