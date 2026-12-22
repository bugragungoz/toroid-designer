//! Operating-point solver: fixed-point iteration of dI(L) -> Ipk -> H -> %mu -> Leff.

use crate::converter::{Converter, Electrical, Mode, OperatingPoint};
use crate::design::{rac_ratio, skin_depth_mm, Design, Winding};
use crate::model::h_oe;
use serde::{Deserialize, Serialize};

/// Initial peak-current guess for the first iteration step.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Seed {
    /// Ipk0 = IL * (1 + K_target / 2). This is the hand-calculation method of the report.
    TargetK,
    /// Ipk0 = IL + dI(L0) / 2.
    L0,
    /// Fixed Ipk0 [A].
    Ipk { value: f64 },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct SolveOptions {
    pub seed: Seed,
    /// When false only the first step is evaluated (report method).
    pub iterate: bool,
    /// Relative change of Leff below which the iteration stops.
    pub tol: f64,
    pub max_iter: u32,
}

impl Default for SolveOptions {
    fn default() -> Self {
        Self { seed: Seed::TargetK, iterate: true, tol: 1e-4, max_iter: 200 }
    }
}

impl SolveOptions {
    pub fn first_step() -> Self {
        Self { iterate: false, ..Self::default() }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Step {
    pub iter: u32,
    /// Peak current used to evaluate H in this step [A].
    pub ipk: f64,
    pub h_oe: f64,
    pub mu_pct: f64,
    pub mu_eff: f64,
    pub l_uh: f64,
    /// Ripple with this step's Leff [A].
    pub di: f64,
    pub k: f64,
    /// Peak current implied by this step: IL + dI/2 [A].
    pub ipk_next: f64,
    /// |L - L_prev| / L (None for the first step).
    pub rel_change: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Solution {
    pub op: OperatingPoint,
    pub mode: Mode,
    /// False when the point is outside the topology's operating region.
    pub valid: bool,
    pub duty: f64,
    pub iout: f64,
    pub pout: f64,
    pub il: f64,
    pub vton_vs: f64,
    pub k_target: f64,
    pub al_nh: f64,
    pub l0_uh: f64,
    pub steps: Vec<Step>,
    pub converged: bool,
    /// Final values (converged, or the first step when iterate = false).
    pub ipk: f64,
    pub ivalley: f64,
    pub di: f64,
    pub k: f64,
    pub h_oe: f64,
    pub mu_pct: f64,
    pub mu_eff: f64,
    pub l_uh: f64,
    pub irms: f64,
    /// Flux swing from Faraday's law: dB = V*t_on / (N*Ae) [G]; Bpk = dB/2.
    pub delta_b_g: f64,
    pub bpk_g: f64,
    pub core_loss_mw_cm3: f64,
    pub p_core_mw: f64,
    /// Copper temperature of this point [C]: fixed, or ambient + rise (see `Design::cu_temp_auto`).
    pub cu_temp_c: f64,
    /// DC resistance at `cu_temp_c` [ohm].
    pub rdc_ohm: f64,
    pub p_cu_mw: f64,
    /// Part of `p_cu_mw` caused by the ripple, and the Rac / Rdc used for it (1 when the design
    /// takes the DC resistance only, see `Design::ac_loss`).
    #[serde(default)]
    pub p_cu_ac_mw: f64,
    #[serde(default)]
    pub rac_rdc: f64,
    pub p_total_mw: f64,
    pub dt_c: f64,
    /// Core temperature: ambient + temperature rise [C].
    pub t_core_c: f64,
    pub j_a_mm2: f64,
    pub energy_uj: f64,
    /// Values at the OCP threshold.
    pub h_ocp_oe: f64,
    pub mu_ocp_pct: f64,
    pub l_ocp_uh: f64,
    pub skin_depth_mm: f64,
}

fn eval_step(d: &Design, el: &Electrical, l0_uh: f64, le_cm: f64, ipk: f64, iter: u32) -> Step {
    let n = d.turns as f64;
    let h = h_oe(n, ipk, le_cm);
    let mu_pct = d.mu_pct_at_h(h);
    let l_uh = l0_uh * mu_pct / 100.0;
    let di = if l_uh > 0.0 { el.vton / (l_uh * 1e-6) } else { f64::INFINITY };
    let k = if el.il > 0.0 { di / el.il } else { f64::INFINITY };
    Step {
        iter,
        ipk,
        h_oe: h,
        mu_pct,
        mu_eff: d.material.mu_i * mu_pct / 100.0,
        l_uh,
        di,
        k,
        ipk_next: el.il + di / 2.0,
        rel_change: None,
    }
}

pub fn solve(d: &Design, conv: &Converter, op: &OperatingPoint, opts: &SolveOptions) -> Solution {
    let el = conv.electrical(op);
    let ec = d.effective_core();
    let l0 = d.l0_uh();
    let seed = match opts.seed {
        Seed::TargetK => el.il * (1.0 + el.k_target / 2.0),
        Seed::L0 => el.il + if l0 > 0.0 { el.vton / (l0 * 1e-6) / 2.0 } else { 0.0 },
        Seed::Ipk { value } => value,
    };

    let mut steps = Vec::new();
    let mut ipk = seed;
    let mut converged = false;
    let max_iter = if opts.iterate { opts.max_iter.max(1) } else { 1 };
    for it in 1..=max_iter {
        let mut s = eval_step(d, &el, l0, ec.le_cm, ipk, it);
        if let Some(prev) = steps.last() {
            let prev: &Step = prev;
            s.rel_change = Some(((s.l_uh - prev.l_uh) / s.l_uh).abs());
        }
        ipk = s.ipk_next;
        let done = s.rel_change.map(|r| r < opts.tol).unwrap_or(false);
        steps.push(s);
        if done {
            converged = true;
            break;
        }
    }
    if !opts.iterate {
        converged = false;
    }
    let last = *steps.last().unwrap();

    // Final peak: for the first-step method keep the assumed Ipk (as in the report);
    // for the iterated solution use the self-consistent IL + dI/2.
    let (ipk_f, h_f, mu_f, l_f) = if opts.iterate {
        let ipk_c = last.ipk_next;
        let h = h_oe(d.turns as f64, ipk_c, ec.le_cm);
        (ipk_c, h, last.mu_pct, last.l_uh)
    } else {
        (last.ipk, last.h_oe, last.mu_pct, last.l_uh)
    };
    let di = last.di;
    let irms = (el.il * el.il + di * di / 12.0).sqrt();

    let n = d.turns as f64;
    let delta_b = if n > 0.0 { el.vton * 1e8 / (n * ec.ae_cm2) } else { 0.0 };
    let bpk = delta_b / 2.0;
    let pv = if d.ac_loss {
        d.material.core_loss.density_triangle(bpk, conv.fsw_hz, el.duty)
    } else {
        d.material.core_loss.density_mw_cm3(bpk, conv.fsw_hz)
    };
    let p_core = pv * ec.ve_cm3;
    let w = d.winding();
    let (cu_temp, rdc, p_cu, dt) = copper_and_rise(d, &w, conv, (el.il, di), p_core, ec.sa_cm2);
    let p_total = p_core + p_cu;
    let rac = if d.ac_loss { rac_ratio(d, &w, conv.fsw_hz, cu_temp) } else { 1.0 };
    let h_ocp = h_oe(n, conv.ocp_a, ec.le_cm);
    let mu_ocp = d.mu_pct_at_h(h_ocp);

    Solution {
        op: *op,
        mode: el.mode,
        valid: el.valid,
        duty: el.duty,
        iout: el.iout,
        pout: el.pout,
        il: el.il,
        vton_vs: el.vton,
        k_target: el.k_target,
        al_nh: ec.al_nh,
        l0_uh: l0,
        steps,
        converged,
        ipk: ipk_f,
        ivalley: el.il - di / 2.0,
        di,
        k: last.k,
        h_oe: h_f,
        mu_pct: mu_f,
        mu_eff: d.material.mu_i * mu_f / 100.0,
        l_uh: l_f,
        irms,
        delta_b_g: delta_b,
        bpk_g: bpk,
        core_loss_mw_cm3: pv,
        p_core_mw: p_core,
        cu_temp_c: cu_temp,
        rdc_ohm: rdc,
        p_cu_mw: p_cu,
        p_cu_ac_mw: di * di / 12.0 * rdc * rac * 1e3,
        rac_rdc: rac,
        p_total_mw: p_total,
        dt_c: dt,
        t_core_c: conv.t_amb_c + dt,
        j_a_mm2: if w.area_mm2 > 0.0 { irms / w.area_mm2 } else { f64::INFINITY },
        energy_uj: 0.5 * l_f * ipk_f * ipk_f,
        h_ocp_oe: h_ocp,
        mu_ocp_pct: mu_ocp,
        l_ocp_uh: l0 * mu_ocp / 100.0,
        skin_depth_mm: skin_depth_mm(conv.fsw_hz, cu_temp),
    }
}

/// Copper temperature [C], Rdc at it [ohm], copper loss [mW] and temperature rise [C] of a point.
///
/// With the copper at the operating temperature, Rdc depends on the rise and the rise on the
/// copper loss: a fixed-point iteration T = ambient + rise(T) from the copper at ambient. The
/// rise grows with T, but slower than T for a rise exponent below 1 (catalog: 0.833), so the
/// iteration climbs to the fixed point; near it each step shrinks the change by about
/// exponent * (P_cu / P) * rise / (234.5 C + T), a factor near 0.1 for usual designs. It stops when
/// the temperature changes less than 0.001 C. A point whose rise is not finite (no copper area, a
/// current that did not converge, or a runaway with a rise exponent above 1 that overflows) or that
/// has not settled after 100 steps (only for a rise of the order of 1e5 C or more) has no steady
/// state in the model: it gets an infinite temperature, Rdc, copper loss and rise, so the rise check
/// fails instead of reporting an unsettled number.
fn copper_and_rise(
    d: &Design,
    w: &Winding,
    conv: &Converter,
    (il, di): (f64, f64),
    p_core: f64,
    sa_cm2: f64,
) -> (f64, f64, f64, f64) {
    let t_amb = conv.t_amb_c;
    let at = |t: f64| {
        let rdc = w.rdc_at(t);
        let rac = if d.ac_loss { rac_ratio(d, w, conv.fsw_hz, t) } else { 1.0 };
        let p_cu = (il * il + di * di / 12.0 * rac) * rdc * 1e3;
        (t, rdc, p_cu, d.material.thermal.rise_c(p_core + p_cu, sa_cm2))
    };
    if !d.cu_temp_auto {
        return at(d.cu_temp_c);
    }
    let mut r = at(t_amb);
    for step in 0..=100 {
        let next = t_amb + r.3;
        if !next.is_finite() {
            break;
        }
        if (next - r.0).abs() < 1e-3 {
            return r;
        }
        if step == 100 {
            break;
        }
        r = at(next);
    }
    let inf = f64::INFINITY;
    (inf, inf, inf, inf)
}
