//! Ideal CCM waveforms of one operating point, built from its solution.
//!
//! The current is piecewise linear with the inductance of the solution
//! (L at Ipk), so ripple, peak and valley are exactly the operating-point
//! results. This is a picture of the solution, not a time-domain simulation:
//! the change of L over the ripple is shown separately as the bias excursion
//! (valley, average and peak current on the DC-bias curve).
//!
//! The current rises by dI over the on-time: valley IL - dI/2, peak IL + dI/2.
//! For the iterated solution the peak is the solution's Ipk; for the first-step
//! method (Ipk assumed to evaluate L) it is the peak that step's ripple implies,
//! so the triangle always keeps the average IL and the ripple dI of the solution.

use crate::converter::{Converter, Mode, OperatingPoint};
use crate::design::Design;
use crate::model::h_oe;
use crate::solve::{solve, Solution, SolveOptions};
use serde::{Deserialize, Serialize};

/// One current on the DC-bias curve.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct BiasPoint {
    pub i_a: f64,
    pub h_oe: f64,
    pub mu_pct: f64,
    pub l_uh: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Waveform {
    pub mode: Mode,
    pub valid: bool,
    pub periods: u32,
    pub fsw_hz: f64,
    pub period_us: f64,
    pub duty: f64,
    pub ton_us: f64,
    /// Average, peak and valley inductor current, ripple [A] and L used [uH].
    pub il: f64,
    pub ipk: f64,
    pub ivalley: f64,
    pub di: f64,
    pub l_uh: f64,
    /// Inductor voltage during the on-time and the off-time [V] (ideal switches).
    pub v_on: f64,
    pub v_off: f64,
    /// Current vertices: valley, peak, valley, ... over `periods` periods. Empty when the
    /// point is invalid or has no finite ripple (no switching frequency, no turns).
    pub t_us: Vec<f64>,
    pub i_a: Vec<f64>,
    /// Voltage as a step function (two vertices per edge); a level that lasts no time
    /// (no off-time at D = 1) is left out.
    pub tv_us: Vec<f64>,
    pub v_v: Vec<f64>,
    /// Operating excursion on the DC-bias curve over one ripple cycle.
    pub valley: BiasPoint,
    pub avg: BiasPoint,
    pub peak: BiasPoint,
    pub solution: Solution,
}

fn bias_point(d: &Design, i: f64) -> BiasPoint {
    let ec = d.effective_core();
    let h = h_oe(d.turns as f64, i.abs(), ec.le_cm);
    let mu = d.mu_pct_at_h(h);
    BiasPoint { i_a: i, h_oe: h, mu_pct: mu, l_uh: d.l0_uh() * mu / 100.0 }
}

pub fn waveform(d: &Design, conv: &Converter, op: &OperatingPoint, opts: &SolveOptions, periods: u32) -> Waveform {
    let s = solve(d, conv, op, opts);
    let periods = periods.clamp(1, 10);
    let fsw = conv.fsw_hz;
    let period_us = if fsw > 0.0 { 1e6 / fsw } else { 0.0 };
    let duty = s.duty.clamp(0.0, 1.0);
    let ton_us = duty * period_us;
    // Equal to s.ipk for the iterated solution (see the module notes).
    let ivalley = s.ivalley;
    let ipk = s.il + s.di / 2.0;
    let (v_on, v_off) = match s.mode {
        Mode::Buck => (op.vin - op.vout, -op.vout),
        Mode::Boost => (op.vin, op.vin - op.vout),
    };
    let mut t_us = Vec::new();
    let mut i_a = Vec::new();
    let mut tv_us = Vec::new();
    let mut v_v = Vec::new();
    // Without a finite ripple (fsw <= 0, no turns) there is no waveform to draw; JSON would
    // carry the non-finite currents as null.
    if s.valid && period_us > 0.0 && period_us.is_finite() && ipk.is_finite() && ivalley.is_finite() {
        for k in 0..periods {
            let t0 = k as f64 * period_us;
            t_us.push(t0);
            i_a.push(ivalley);
            t_us.push(t0 + ton_us);
            i_a.push(ipk);
            // On level for ton, off level for the rest of the period. A level that lasts no
            // time is left out: at D = 1 (Vin = Vout) the off level would show as a spike.
            let mut level = |a: f64, b: f64, v: f64| {
                if b > a {
                    tv_us.extend([a, b]);
                    v_v.extend([v, v]);
                }
            };
            level(t0, t0 + ton_us, v_on);
            level(t0 + ton_us, t0 + period_us, v_off);
        }
        t_us.push(periods as f64 * period_us);
        i_a.push(ivalley);
    }
    Waveform {
        mode: s.mode,
        valid: s.valid,
        periods,
        fsw_hz: fsw,
        period_us,
        duty,
        ton_us,
        il: s.il,
        ipk,
        ivalley,
        di: s.di,
        l_uh: s.l_uh,
        v_on,
        v_off,
        t_us,
        i_a,
        tv_us,
        v_v,
        valley: bias_point(d, ivalley),
        avg: bias_point(d, s.il),
        peak: bias_point(d, ipk),
        solution: s,
    }
}
