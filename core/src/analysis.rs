//! Multi-point analyses: mode envelopes (TPS55289 K definition), Vin-Vout maps,
//! turns sweeps, L-I curves and the loss / acceptance summary.

use crate::converter::{Converter, Mode, OperatingPoint, ReferencePoints};
use crate::design::{Design, Winding};
use crate::model::{current_for_h, h_oe};
use crate::solve::{solve, Solution, SolveOptions};
use serde::{Deserialize, Serialize};

pub fn linspace(a: f64, b: f64, n: usize) -> Vec<f64> {
    if n <= 1 {
        return vec![a];
    }
    (0..n).map(|i| a + (b - a) * i as f64 / (n - 1) as f64).collect()
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Grid {
    pub n_vin: usize,
    pub n_vout: usize,
}

impl Default for Grid {
    fn default() -> Self {
        Self { n_vin: 35, n_vout: 59 }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct At {
    pub vin: f64,
    pub vout: f64,
    pub value: f64,
}

impl At {
    fn none() -> Self {
        At { vin: f64::NAN, vout: f64::NAN, value: f64::NEG_INFINITY }
    }
    fn max(&mut self, s: &Solution, v: f64) {
        if v > self.value {
            *self = At { vin: s.op.vin, vout: s.op.vout, value: v };
        }
    }
    fn min(&mut self, s: &Solution, v: f64) {
        if self.value == f64::NEG_INFINITY || v < self.value {
            *self = At { vin: s.op.vin, vout: s.op.vout, value: v };
        }
    }
}

/// Worst-case summary of one mode over the operating area.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ModeEnvelope {
    pub mode: Mode,
    pub points: usize,
    pub il_max: At,
    pub di_max: At,
    /// TPS55289 definition: K = dI_max / IL_max of this mode.
    pub k_mode: f64,
    pub k_point_max: At,
    pub ipk_max: At,
    pub h_max: At,
    pub mu_min: At,
    pub l_min: At,
    pub p_core_max: At,
    pub p_cu_max: At,
    pub p_total_max: At,
    pub dt_max: At,
    /// Highest RMS current density (DC plus ripple) per copper area of all strands.
    pub j_max: At,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Envelope {
    pub buck: Option<ModeEnvelope>,
    pub boost: Option<ModeEnvelope>,
}

/// Operating points covering the converter range at full load, plus the
/// analytic worst-case reference points.
pub fn operating_points(conv: &Converter, grid: &Grid) -> Vec<OperatingPoint> {
    let mut pts = Vec::new();
    for vin in linspace(conv.vin_min, conv.vin_max, grid.n_vin) {
        for vout in linspace(conv.vout_min, conv.vout_max, grid.n_vout) {
            pts.push(OperatingPoint { vin, vout, iout: conv.iout_max });
        }
    }
    let r = conv.reference_points();
    pts.extend([r.buck_ripple, r.boost_current, r.boost_ripple]);
    pts
}

pub fn envelope(d: &Design, conv: &Converter, opts: &SolveOptions, grid: &Grid) -> Envelope {
    envelope_of(&solve_points(d, conv, opts, grid))
}

fn solve_points(d: &Design, conv: &Converter, opts: &SolveOptions, grid: &Grid) -> Vec<Solution> {
    operating_points(conv, grid).iter().map(|op| solve(d, conv, op, opts)).collect()
}

fn envelope_of(sols: &[Solution]) -> Envelope {
    Envelope { buck: mode_envelope(sols, Mode::Buck), boost: mode_envelope(sols, Mode::Boost) }
}

/// A point that counts for the envelope: running and loaded. Vin == Vout has zero ripple in this
/// model; it belongs to the buck-boost transition region and is skipped.
fn counts(s: &Solution) -> bool {
    s.valid && s.il > 0.0 && (s.op.vin - s.op.vout).abs() >= 1e-9
}

pub fn mode_envelope(sols: &[Solution], mode: Mode) -> Option<ModeEnvelope> {
    let mut e = ModeEnvelope {
        mode,
        points: 0,
        il_max: At::none(),
        di_max: At::none(),
        k_mode: f64::NAN,
        k_point_max: At::none(),
        ipk_max: At::none(),
        h_max: At::none(),
        mu_min: At::none(),
        l_min: At::none(),
        p_core_max: At::none(),
        p_cu_max: At::none(),
        p_total_max: At::none(),
        dt_max: At::none(),
        j_max: At::none(),
    };
    for s in sols.iter().filter(|s| s.mode == mode && counts(s)) {
        e.points += 1;
        e.il_max.max(s, s.il);
        e.di_max.max(s, s.di);
        e.k_point_max.max(s, s.k);
        e.ipk_max.max(s, s.ipk);
        e.h_max.max(s, s.h_oe);
        e.mu_min.min(s, s.mu_pct);
        e.l_min.min(s, s.l_uh);
        e.p_core_max.max(s, s.p_core_mw);
        e.p_cu_max.max(s, s.p_cu_mw);
        e.p_total_max.max(s, s.p_total_mw);
        e.dt_max.max(s, s.dt_c);
        e.j_max.max(s, s.j_a_mm2);
    }
    if e.points == 0 {
        return None;
    }
    e.k_mode = e.di_max.value / e.il_max.value;
    Some(e)
}

/// Vin x Vout map. Arrays are row-major: index = i_vout * n_vin + i_vin.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MapResult {
    pub vin: Vec<f64>,
    pub vout: Vec<f64>,
    pub iout: f64,
    pub valid: Vec<bool>,
    pub boost: Vec<bool>,
    pub il: Vec<f64>,
    pub k: Vec<f64>,
    pub di: Vec<f64>,
    pub ipk: Vec<f64>,
    pub h_oe: Vec<f64>,
    pub mu_pct: Vec<f64>,
    pub l_uh: Vec<f64>,
    pub bpk_g: Vec<f64>,
    pub p_core_mw: Vec<f64>,
    pub p_cu_mw: Vec<f64>,
    pub p_total_mw: Vec<f64>,
    pub dt_c: Vec<f64>,
}

pub fn map(d: &Design, conv: &Converter, opts: &SolveOptions, grid: &Grid, iout: f64) -> MapResult {
    let vin = linspace(conv.vin_min, conv.vin_max, grid.n_vin);
    let vout = linspace(conv.vout_min, conv.vout_max, grid.n_vout);
    let cap = vin.len() * vout.len();
    let mut m = MapResult {
        vin: vin.clone(),
        vout: vout.clone(),
        iout,
        valid: Vec::with_capacity(cap),
        boost: Vec::with_capacity(cap),
        il: Vec::with_capacity(cap),
        k: Vec::with_capacity(cap),
        di: Vec::with_capacity(cap),
        ipk: Vec::with_capacity(cap),
        h_oe: Vec::with_capacity(cap),
        mu_pct: Vec::with_capacity(cap),
        l_uh: Vec::with_capacity(cap),
        bpk_g: Vec::with_capacity(cap),
        p_core_mw: Vec::with_capacity(cap),
        p_cu_mw: Vec::with_capacity(cap),
        p_total_mw: Vec::with_capacity(cap),
        dt_c: Vec::with_capacity(cap),
    };
    for &vo in &vout {
        for &vi in &vin {
            let s = solve(d, conv, &OperatingPoint { vin: vi, vout: vo, iout }, opts);
            m.valid.push(s.valid);
            m.boost.push(s.mode == Mode::Boost);
            m.il.push(s.il);
            m.k.push(s.k);
            m.di.push(s.di);
            m.ipk.push(s.ipk);
            m.h_oe.push(s.h_oe);
            m.mu_pct.push(s.mu_pct);
            m.l_uh.push(s.l_uh);
            m.bpk_g.push(s.bpk_g);
            m.p_core_mw.push(s.p_core_mw);
            m.p_cu_mw.push(s.p_cu_mw);
            m.p_total_mw.push(s.p_total_mw);
            m.dt_c.push(s.dt_c);
        }
    }
    m
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SweepRow {
    pub turns: u32,
    pub l0_uh: f64,
    /// TPS55289 K per mode (dI_max / IL_max over the operating area).
    pub k_buck: f64,
    pub k_boost: f64,
    /// Point K at the reference points.
    pub k_buck_ref: f64,
    pub k_boost_ref: f64,
    pub k_boost_ripple_ref: f64,
    pub ipk_max: f64,
    pub l_at_ipk_max_uh: f64,
    pub h_max: f64,
    pub mu_min_pct: f64,
    pub p_total_max_mw: f64,
    pub dt_max_c: f64,
    pub passes: u32,
    pub rdc_ohm: f64,
}

pub fn sweep_turns(
    d: &Design,
    conv: &Converter,
    opts: &SolveOptions,
    grid: &Grid,
    n_min: u32,
    n_max: u32,
) -> Vec<SweepRow> {
    let r = conv.reference_points();
    (n_min.max(1)..=n_max.max(n_min.max(1)))
        .map(|n| {
            let mut dn = d.clone();
            dn.turns = n;
            let env = envelope(&dn, conv, opts, grid);
            let kb = buck_reference(&dn, conv, &r, opts);
            let kc = boost_reference(&dn, conv, &r.boost_current, opts);
            let kr = boost_reference(&dn, conv, &r.boost_ripple, opts);
            let both = [env.buck.as_ref(), env.boost.as_ref()];
            let fmax = |f: &dyn Fn(&ModeEnvelope) -> f64| {
                both.iter().flatten().map(|e| f(e)).fold(f64::NAN, f64::max)
            };
            let fmin = |f: &dyn Fn(&ModeEnvelope) -> f64| {
                both.iter().flatten().map(|e| f(e)).fold(f64::NAN, f64::min)
            };
            let ipk_max = fmax(&|e| e.ipk_max.value);
            let w = dn.winding();
            SweepRow {
                turns: n,
                l0_uh: dn.l0_uh(),
                k_buck: env.buck.as_ref().map(|e| e.k_mode).unwrap_or(f64::NAN),
                k_boost: env.boost.as_ref().map(|e| e.k_mode).unwrap_or(f64::NAN),
                k_buck_ref: if kb.valid { kb.k } else { f64::NAN },
                k_boost_ref: if kc.valid { kc.k } else { f64::NAN },
                k_boost_ripple_ref: if kr.valid { kr.k } else { f64::NAN },
                ipk_max,
                l_at_ipk_max_uh: dn.l_at_i_uh(ipk_max),
                h_max: fmax(&|e| e.h_max.value),
                mu_min_pct: fmin(&|e| e.mu_min.value),
                p_total_max_mw: fmax(&|e| e.p_total_max.value),
                dt_max_c: fmax(&|e| e.dt_max.value),
                passes: w.passes,
                rdc_ohm: w.rdc_ohm,
            }
        })
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LiCurve {
    pub name: String,
    pub l0_uh: f64,
    pub i: Vec<f64>,
    pub h_oe: Vec<f64>,
    pub mu_pct: Vec<f64>,
    pub l_uh: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Crossing {
    pub a: usize,
    pub b: usize,
    pub i: f64,
    pub l_uh: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LiResult {
    pub curves: Vec<LiCurve>,
    pub crossings: Vec<Crossing>,
}

pub fn li_curves(designs: &[Design], i_max: f64, n: usize) -> LiResult {
    let i = linspace(0.0, i_max, n.max(2));
    let curves = designs
        .iter()
        .map(|d| {
            let le = d.effective_core().le_cm;
            let h: Vec<f64> = i.iter().map(|&x| h_oe(d.turns as f64, x, le)).collect();
            let mu: Vec<f64> = h.iter().map(|&x| d.mu_pct_at_h(x)).collect();
            let l0 = d.l0_uh();
            LiCurve {
                name: d.name.clone(),
                l0_uh: l0,
                i: i.clone(),
                l_uh: mu.iter().map(|m| l0 * m / 100.0).collect(),
                h_oe: h,
                mu_pct: mu,
            }
        })
        .collect();
    let mut crossings = Vec::new();
    for a in 0..designs.len() {
        for b in (a + 1)..designs.len() {
            let scale = designs[a].l0_uh().max(designs[b].l0_uh()).max(1e-12);
            // Differences below 1e-9 of L0 count as equal (identical curves never cross).
            let f = |x: f64| {
                let v = designs[a].l_at_i_uh(x) - designs[b].l_at_i_uh(x);
                if v.abs() < 1e-9 * scale { 0.0 } else { v }
            };
            for w in i.windows(2) {
                let (x0, x1) = (w[0], w[1]);
                let (f0, f1) = (f(x0), f(x1));
                if f0 != 0.0 && f1 != 0.0 && f0.signum() != f1.signum() {
                    let (mut lo, mut hi) = (x0, x1);
                    for _ in 0..80 {
                        let m = 0.5 * (lo + hi);
                        if f(lo).signum() == f(m).signum() {
                            lo = m;
                        } else {
                            hi = m;
                        }
                    }
                    let x = 0.5 * (lo + hi);
                    crossings.push(Crossing { a, b, i: x, l_uh: designs[a].l_at_i_uh(x) });
                }
            }
        }
    }
    LiResult { curves, crossings }
}

/// %mu versus H for every fit of the material, for verification plots.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MuCurve {
    pub id: String,
    pub label: String,
    pub h_oe: Vec<f64>,
    pub mu_pct: Vec<f64>,
}

pub fn mu_curves(d: &Design, h_min: f64, h_max: f64, n: usize) -> Vec<MuCurve> {
    let (a, b) = (h_min.max(1e-3).ln(), h_max.max(h_min * 1.01).ln());
    let h: Vec<f64> = linspace(a, b, n.max(2)).into_iter().map(f64::exp).collect();
    d.material
        .dc_bias
        .iter()
        .map(|f| MuCurve {
            id: f.id.clone(),
            label: f.label.clone(),
            mu_pct: h.iter().map(|&x| f.model.mu_pct(x)).collect(),
            h_oe: h.clone(),
        })
        .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Check {
    pub id: String,
    pub label: String,
    pub value: f64,
    pub limit: f64,
    pub unit: String,
    /// "le" means value <= limit passes, "ge" means value >= limit passes, "lt" value < limit;
    /// "info" is information only and always passes.
    pub rule: String,
    pub pass: bool,
    pub at: String,
    /// Remark for the user, set by an information check whose value reaches its threshold.
    #[serde(default)]
    pub note: String,
}

/// Relative tolerance for limit checks, so a value that rounds to the limit at
/// three significant digits (e.g. K = 0.50005 vs 0.5) is not reported as a failure.
pub const CHECK_REL_TOL: f64 = 5e-4;

fn check(id: &str, label: &str, value: f64, rule: &str, limit: f64, unit: &str, at: String) -> Check {
    let tol = CHECK_REL_TOL * limit.abs();
    let pass = match rule {
        "ge" => value >= limit - tol,
        "lt" => value < limit,
        "info" => true,
        _ => value <= limit + tol,
    };
    Check {
        id: id.into(),
        label: label.into(),
        value,
        limit,
        unit: unit.into(),
        rule: rule.into(),
        pass: pass && value.is_finite(),
        at,
        note: String::new(),
    }
}

fn at_str(a: &At) -> String {
    if a.vin.is_finite() && a.vout.is_finite() {
        format!("Vin {:.2} V, Vout {:.2} V", a.vin, a.vout)
    } else {
        "no operating point in the range".into()
    }
}

/// The buck reference point (Vin max, Vout = Vin max / 2 within the Vout range). A range without
/// buck operation clamps it to Vout = Vin, which FSBB would run as a buck point with zero ripple;
/// it is marked as not running, as the envelope skips Vin = Vout.
fn buck_reference(d: &Design, conv: &Converter, r: &ReferencePoints, opts: &SolveOptions) -> Solution {
    let mut s = solve(d, conv, &r.buck_ripple, opts);
    if r.buck_ripple.vout >= r.buck_ripple.vin {
        s.valid = false;
    }
    s
}

/// A boost reference point (`boost_current` or `boost_ripple`). A range without boost operation
/// leaves it at Vin >= Vout, which FSBB runs as a buck point (with zero ripple at Vin = Vout) and
/// a buck converter as a buck point; it is marked as not running, like the buck reference.
fn boost_reference(d: &Design, conv: &Converter, op: &OperatingPoint, opts: &SolveOptions) -> Solution {
    let mut s = solve(d, conv, op, opts);
    if s.mode != Mode::Boost {
        s.valid = false;
    }
    s
}

fn at_op(s: &Solution) -> String {
    format!("Vin {:.2} V, Vout {:.2} V", s.op.vin, s.op.vout)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LossSummary {
    pub reference: ReferencePoints,
    pub buck_ripple: Solution,
    pub boost_current: Solution,
    pub boost_ripple: Solution,
    pub custom: Solution,
    pub envelope: Envelope,
    pub winding: Winding,
    pub checks: Vec<Check>,
}

pub fn losses(
    d: &Design,
    conv: &Converter,
    opts: &SolveOptions,
    grid: &Grid,
    custom: &OperatingPoint,
) -> LossSummary {
    let r = conv.reference_points();
    let sols = solve_points(d, conv, opts, grid);
    let env = envelope_of(&sols);
    let mut w = d.winding();
    w.skin_depth_mm = crate::design::skin_depth_mm(conv.fsw_hz, w.rdc_temp_c);
    let mut checks = Vec::new();
    if let Some(e) = &env.buck {
        checks.push(check("k_buck", "Buck K = dI_max / IL_max", e.k_mode, "le", conv.k_buck_max, "", at_str(&e.di_max)));
    }
    if let Some(e) = &env.boost {
        checks.push(check("k_boost", "Boost K = dI_max / IL_max", e.k_mode, "le", conv.k_boost_max, "", at_str(&e.di_max)));
    }
    let all: Vec<&ModeEnvelope> = [env.buck.as_ref(), env.boost.as_ref()].into_iter().flatten().collect();
    let worst = |f: &dyn Fn(&ModeEnvelope) -> &At, lowest: bool| -> At {
        let mut best = At::none();
        for e in &all {
            let a = f(e);
            let better = if lowest {
                best.value == f64::NEG_INFINITY || a.value < best.value
            } else {
                a.value > best.value
            };
            if better {
                best = *a;
            }
        }
        best
    };
    let ipk = worst(&|e| &e.ipk_max, false);
    checks.push(check("ipk_ocp", "Peak current below OCP", ipk.value, "lt", conv.ocp_a, "A", at_str(&ipk)));
    let mu = worst(&|e| &e.mu_min, true);
    checks.push(check("mu_min", "Minimum %mu at peak current", mu.value, "ge", conv.mu_min_pct, "%", at_str(&mu)));
    let dt = worst(&|e| &e.dt_max, false);
    let mut c = check("dt", "Temperature rise", dt.value, "le", conv.dt_max_c, "C", at_str(&dt));
    if dt.value == f64::INFINITY {
        c.note = "No finite temperature rise at this point: the copper loss or the copper temperature has no finite steady value in the model.".into();
    }
    checks.push(c);
    // Worst case over the operating area of the topology, like the other checks (the boost
    // max-current point alone misses the buck worst case and may lie outside the topology).
    let j = worst(&|e| &e.j_max, false);
    checks.push(check("j", "Current density J (worst case)", j.value, "le", conv.j_max_a_mm2, "A/mm2", at_str(&j)));
    // Information from the thermal data. The catalog asks for a thermal aging evaluation of designs
    // at or above 75 C, and advises against designs whose core loss exceeds the copper loss, since
    // aging raises the eddy-current loss, which heats the core further and can lead to thermal
    // runaway (printed p.3). The core temperature is taken at the hottest point.
    if dt.value.is_finite() {
        let th = &d.material.thermal;
        let page = if th.aging_source.is_empty() { "the material data".to_string() } else { th.aging_source.clone() };
        let t_core = conv.t_amb_c + dt.value;
        let limit = th.aging_c.unwrap_or(f64::NAN);
        let mut c = check("t_core", "Core temperature, ambient + rise (info)", t_core, "info", limit, "C", at_str(&dt));
        if t_core >= limit {
            c.note = format!("At or above {limit} °C: evaluate the thermal aging of the core ({page}).");
        }
        checks.push(c);
        if let Some(aging) = th.aging_c {
            // The advice matters where the core ages: the highest ratio over the points whose core
            // reaches the threshold. With no such point, the ratio at the hottest point, which
            // reaches it first when the ambient rises.
            let ratio = |s: &Solution| if s.p_cu_mw > 0.0 { s.p_core_mw / s.p_cu_mw } else { f64::INFINITY };
            let pts: Vec<&Solution> = sols.iter().filter(|s| counts(s)).collect();
            let aged = pts
                .iter()
                .copied()
                .filter(|s| s.t_core_c >= aging)
                .fold(None::<&Solution>, |best, s| match best {
                    Some(b) if ratio(b) >= ratio(s) => Some(b),
                    _ => Some(s),
                });
            let hottest = pts.iter().copied().find(|s| s.op.vin == dt.vin && s.op.vout == dt.vout);
            if let Some(s) = aged.or(hottest) {
                let x = ratio(s);
                let at = if aged.is_some() {
                    format!("{}, core {:.1} °C", at_op(s), s.t_core_c)
                } else {
                    format!("{}, hottest point, core {:.1} °C", at_op(s), s.t_core_c)
                };
                let mut c = check("core_cu", "Core loss / copper loss (info)", x, "info", 1.0, "", at);
                if x > 1.0 {
                    c.note = if aged.is_some() {
                        format!(
                            "Core loss above copper loss with the core at {:.1} °C, at or above {aging} °C: the data advises against it, aging raises the eddy-current loss and can lead to thermal runaway ({page}).",
                            s.t_core_c
                        )
                    } else {
                        format!(
                            "Core loss above copper loss at the hottest point, with the core below {aging} °C: the data advises against core-loss-dominated designs, as aging raises the core loss ({page})."
                        )
                    };
                }
                checks.push(c);
            }
        }
    }
    // Layers as the winding layout stacks them: each layer inward holds fewer passes.
    let lay = d.winding_layout();
    let fit_at = if w.inner_capacity > 0 {
        let n = lay.layers.len();
        if lay.fits_inside {
            format!("overall wire {:.3} mm, {} layer{}", w.overall_mm, n, if n == 1 { "" } else { "s" })
        } else {
            format!("overall wire {:.3} mm, the hole fills after {} layer{}", w.overall_mm, n, if n == 1 { "" } else { "s" })
        }
    } else {
        format!("overall wire {:.3} mm, no room on the inner circumference", w.overall_mm)
    };
    checks.push(check(
        "fit_inner",
        "Passes vs. single-layer inner circumference (info)",
        w.passes as f64,
        "info",
        w.inner_capacity as f64,
        "passes",
        fit_at,
    ));
    if let Some(full) = w.table_full_winding {
        checks.push(check(
            "fit_full",
            "Passes vs. full winding of the winding table",
            w.passes as f64,
            "le",
            (full + 1e-6).floor(),
            "passes",
            "45 % ID remaining".into(),
        ));
    }
    LossSummary {
        reference: r,
        buck_ripple: buck_reference(d, conv, &r, opts),
        boost_current: boost_reference(d, conv, &r.boost_current, opts),
        boost_ripple: boost_reference(d, conv, &r.boost_ripple, opts),
        custom: solve(d, conv, custom, opts),
        envelope: env,
        winding: w,
        checks,
    }
}

/// Current at which the inductance drops to a given %mu (for reporting swing).
pub fn current_at_mu(d: &Design, target_pct: f64) -> Option<f64> {
    let le = d.effective_core().le_cm;
    let (mut lo, mut hi) = (0.0_f64, 1.0_f64);
    if d.mu_pct_at_h(lo) < target_pct {
        return None;
    }
    while d.mu_pct_at_h(hi) > target_pct {
        hi *= 2.0;
        if hi > 1e7 {
            return None;
        }
    }
    for _ in 0..100 {
        let m = 0.5 * (lo + hi);
        if d.mu_pct_at_h(m) > target_pct {
            lo = m;
        } else {
            hi = m;
        }
    }
    Some(current_for_h(d.turns as f64, 0.5 * (lo + hi), le))
}
