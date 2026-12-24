use riverline_solver::river::RiverNodeFlat;
use riverline_solver::turn::{RiverBranchSpec, TurnSolverCore};
use std::time::Instant;
fn nums<T: std::str::FromStr>(s:&str)->Vec<T> where T::Err: std::fmt::Debug { s.split_whitespace().map(|x|x.parse().unwrap()).collect() }
fn node(line:&str)->RiverNodeFlat{
    let p:Vec<&str>=line.split_whitespace().collect();
    if p[0]=="T" { RiverNodeFlat{is_terminal:true,terminal_reason:p[1].parse().unwrap(),player:p[2].parse().unwrap(),invest0:p[3].parse().unwrap(),invest1:p[4].parse().unwrap(),action_next:vec![]} }
    else { RiverNodeFlat{is_terminal:false,terminal_reason:0,player:p[1].parse().unwrap(),invest0:p[2].parse().unwrap(),invest1:p[3].parse().unwrap(),action_next:p[4].split(',').map(|x|x.parse().unwrap()).collect()} }
}
fn main(){
    let txt=std::fs::read_to_string(std::env::args().nth(1).unwrap()).unwrap();
    let mut it=txt.lines();
    let h:Vec<f64>=nums(it.next().unwrap()); let pot=h[0]; let r=h[1] as usize; let iters:u32=std::env::var("ITERS").ok().map(|v|v.parse().unwrap()).unwrap_or(h[2] as u32);
    let c0:Vec<u8>=nums::<i32>(it.next().unwrap()).iter().map(|&x|x as u8).collect();
    let c1:Vec<u8>=nums::<i32>(it.next().unwrap()).iter().map(|&x|x as u8).collect();
    let oop:Vec<f64>=nums(it.next().unwrap()); let ip:Vec<f64>=nums(it.next().unwrap());
    let nt:usize=it.next().unwrap().trim().parse().unwrap();
    let tnodes:Vec<RiverNodeFlat>=(0..nt).map(|_|node(it.next().unwrap())).collect();
    let nb:usize=it.next().unwrap().trim().parse().unwrap();
    let mut branches=vec![];
    for _ in 0..nb {
        let wh:Vec<f64>=nums(it.next().unwrap());
        let bc0:Vec<u8>=nums::<i32>(it.next().unwrap()).iter().map(|&x|x as u8).collect();
        let bc1:Vec<u8>=nums::<i32>(it.next().unwrap()).iter().map(|&x|x as u8).collect();
        let map:Vec<usize>=nums(it.next().unwrap());
        let _nbk:usize=it.next().unwrap().trim().parse().unwrap();
        let bs:Vec<usize>=nums(it.next().unwrap()); let be:Vec<usize>=nums(it.next().unwrap());
        branches.push(RiverBranchSpec{weight:wh[0],card0:bc0,card1:bc1,river_to_turn_idx:map,bucket_starts:bs,bucket_ends:be,iso_perms:Vec::new(),groups:None});
    }
    let nl:usize=it.next().unwrap().trim().parse().unwrap();
    let mut tmpl:Vec<Option<(f64,f64,Vec<RiverNodeFlat>)>>=vec![None;nt];
    for _ in 0..nl {
        let p:Vec<f64>=nums(it.next().unwrap());
        let id=p[0] as usize; let n=p[3] as usize;
        let rn:Vec<RiverNodeFlat>=(0..n).map(|_|node(it.next().unwrap())).collect();
        tmpl[id]=Some((p[1],p[2],rn));
    }
    assert_eq!(c0.len(), r);
    let mut core=TurnSolverCore::new(pot,0.0,0.0,1.5,0.0,2.0,c0,c1,oop,ip,tnodes,branches,tmpl);
    let t=Instant::now(); core.step_iterations(iters); let el=t.elapsed().as_secs_f64();
    let avg=core.avg_turn_strategy_for_node(0);
    let ts:Vec<f64>=nums(&std::fs::read_to_string(std::env::args().nth(2).unwrap()).unwrap());
    let mut maxd=0.0f64; let mut sumd=0.0; for k in 0..avg.len(){ let d=(avg[k]-ts[k]).abs(); sumd+=d; if d>maxd{maxd=d;} }
    // range-weighted root action freqs
    let na=avg.len()/r;
    let mut fr=vec![0.0;na]; let mut ft=vec![0.0;na]; let mut den=0.0;
    for i in 0..r { den+=core.oop_prior[i]; for a in 0..na { fr[a]+=core.oop_prior[i]*avg[a*r+i]; ft[a]+=core.oop_prior[i]*ts[a*r+i]; } }
    println!("rust {:.1} ms | root strat max|diff|={:.4} mean={:.5}", el*1e3, maxd, sumd/avg.len() as f64);
    println!("root freqs rust={:?}", fr.iter().map(|x|(x/den*1000.0).round()/1000.0).collect::<Vec<_>>());
    println!("root freqs ts  ={:?}", ft.iter().map(|x|(x/den*1000.0).round()/1000.0).collect::<Vec<_>>());
}
