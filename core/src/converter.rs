//! 4-switch buck-boost (FSBB) converter model in CCM.

use serde::{Deserialize, Serialize};

/// Power-stage topology. FSBB switches between buck and boost by Vin/Vout;
/// the single-mode topologies only accept their own operating region.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum Topology {
    #[default]
    Fsbb,
    Buck,
    Boost,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Converter {
    #[serde(default)]
    pub topology: Topology,
    pub vin_min: f64,
    pub vin_max: f64,
    pub vout_min: f64,
    pub vout_max: f64,
    /// Output current limit [A].
    pub iout_max: f64,
    /// Output power limit [W].
    pub p_max: f64,
    pub fsw_hz: f64,
    /// Boost-mode efficiency used for the input (= inductor) current.
    pub eta_boost: f64,
    /// Over-current protection threshold [A].
    pub ocp_a: f64,
    /// Ripple ratio limits K = dI / IL.
    pub k_buck_max: f64,
    pub k_boost_max: f64,
    /// Acceptance limits.
    #[serde(default = "d_dt")]
    pub dt_max_c: f64,
    #[serde(default = "d_j")]
    pub j_max_a_mm2: f64,
    #[serde(default = "d_mu")]
    pub mu_min_pct: f64,
    /// Ambient temperature [C]. The core runs at ambient + temperature rise, and so does the
    /// copper when the design's copper follows the operating temperature.
    #[serde(default = "d_amb")]
    pub t_amb_c: f64,
}

fn d_dt() -> f64 {
    40.0
}
fn d_amb() -> f64 {
    25.0
}
fn d_j() -> f64 {
    8.0
}
fn d_mu() -> f64 {
    40.0
}

impl Default for Converter {
    fn default() -> Self {
        Self {
            topology: Topology::Fsbb,
            vin_min: 10.0,
            vin_max: 16.8,
            vout_min: 1.0,
            vout_max: 30.0,
            iout_max: 2.0,
            p_max: 60.0,
            fsw_hz: 50_000.0,
            eta_boost: 0.9,
            ocp_a: 10.0,
            k_buck_max: 0.5,
            k_boost_max: 0.4,
            dt_max_c: d_dt(),
            j_max_a_mm2: d_j(),
            mu_min_pct: d_mu(),
            t_amb_c: d_amb(),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct OperatingPoint {
    pub vin: f64,
    pub vout: f64,
    pub iout: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Buck,
    Boost,
}

/// Mode-dependent electrical quantities that do not depend on L.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Electrical {
    pub mode: Mode,
    pub duty: f64,
    /// Output current after the power limit [A].
    pub iout: f64,
    pub pout: f64,
    /// Average inductor current [A].
    pub il: f64,
    /// Volt-seconds across L during the on-time [V*s]; dI = vton / L.
    pub vton: f64,
    /// Ripple target for this mode.
    pub k_target: f64,
    /// False when the point is outside the topology's operating region.
    pub valid: bool,
}

impl Converter {
    /// Buck when Vin >= Vout (inductor at the output), boost otherwise
    /// (inductor at the input, current from power balance with eta_boost).
    pub fn electrical(&self, op: &OperatingPoint) -> Electrical {
        let iout_lim = if op.vout > 0.0 { op.iout.min(self.p_max / op.vout) } else { op.iout };
        let iout = iout_lim.max(0.0);
        let pout = op.vout * iout;
        let buck = match self.topology {
            Topology::Fsbb => op.vin >= op.vout,
            Topology::Buck => true,
            Topology::Boost => false,
        };
        let valid = match self.topology {
            Topology::Fsbb => op.vin > 0.0 && op.vout > 0.0,
            Topology::Buck => op.vin > op.vout && op.vout > 0.0,
            Topology::Boost => op.vin < op.vout && op.vin > 0.0,
        };
        if buck {
            let d = if op.vin > 0.0 { op.vout / op.vin } else { 0.0 };
            Electrical {
                mode: Mode::Buck,
                duty: d,
                iout,
                pout,
                il: iout,
                vton: ((op.vin - op.vout) * d / self.fsw_hz).max(0.0),
                k_target: self.k_buck_max,
                valid,
            }
        } else {
            let d = (1.0 - op.vin / op.vout).max(0.0);
            Electrical {
                mode: Mode::Boost,
                duty: d,
                iout,
                pout,
                il: pout / (self.eta_boost * op.vin),
                vton: op.vin * d / self.fsw_hz,
                k_target: self.k_boost_max,
                valid,
            }
        }
    }

    /// Worst-case reference points used in the design report.
    pub fn reference_points(&self) -> ReferencePoints {
        // max/min instead of f64::clamp: clamp panics when the bounds cross (a boost-only range
        // with Vout min above Vin max, or min and max typed the wrong way round). A point that
        // ends up outside the topology's range is marked invalid by `solve` (buck or boost only)
        // or by `losses` and `sweep_turns` (an FSBB buck point with Vout not below Vin).
        let hi = self.vout_max.min(self.vin_max);
        let buck_vout = (self.vin_max / 2.0).max(self.vout_min).min(hi);
        let boost_ripple_vin = (self.vout_max / 2.0).max(self.vin_min).min(self.vin_max);
        ReferencePoints {
            buck_ripple: OperatingPoint { vin: self.vin_max, vout: buck_vout, iout: self.iout_max },
            boost_current: OperatingPoint {
                vin: self.vin_min,
                vout: self.vout_max,
                iout: self.iout_max,
            },
            boost_ripple: OperatingPoint {
                vin: boost_ripple_vin,
                vout: self.vout_max,
                iout: self.iout_max,
            },
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct ReferencePoints {
    /// Buck: Vin max, Vout = Vin max / 2 (D = 0.5, largest volt-seconds).
    pub buck_ripple: OperatingPoint,
    /// Boost: Vin min, Vout max at full power (largest inductor current).
    pub boost_current: OperatingPoint,
    /// Boost: Vout max, Vin = Vout max / 2 (D = 0.5) clamped to the input range.
    pub boost_ripple: OperatingPoint,
}
