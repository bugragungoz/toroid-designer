//! Inductor design: core stack, turns, AL handling and winding / copper.

use crate::model::{h_oe, CoreShape, DcBiasFit, Material};
use serde::{Deserialize, Serialize};
use std::f64::consts::PI;

/// Annealed copper resistivity at 20 C [ohm*m] and temperature coefficient [1/C].
pub const RHO_CU_20: f64 = 1.7241e-8;
pub const ALPHA_CU: f64 = 0.00393;
/// Vacuum permeability [H/m].
pub const MU0: f64 = 4.0e-7 * PI;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Wire {
    /// Bare copper diameter of one strand [mm].
    pub diameter_mm: f64,
    /// Number of parallel strands.
    pub strands: u32,
    /// Insulation build added to the bare diameter [mm] (overall = bare + build).
    #[serde(default = "default_build")]
    pub build_mm: f64,
}

fn default_build() -> f64 {
    0.06
}

impl Default for Wire {
    fn default() -> Self {
        Self { diameter_mm: 0.8, strands: 2, build_mm: default_build() }
    }
}

impl Wire {
    pub fn overall_mm(&self) -> f64 {
        self.diameter_mm + self.build_mm.max(0.0)
    }
    /// Total copper cross-section [mm^2].
    pub fn area_mm2(&self) -> f64 {
        PI / 4.0 * self.diameter_mm.powi(2) * self.strands.max(1) as f64
    }
}

/// Full inductor definition. Material and core objects are carried inline so
/// the calculation is stateless (identical on desktop and WASM).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Design {
    #[serde(default)]
    pub name: String,
    pub material: Material,
    pub core: CoreShape,
    /// Number of identical stacked cores.
    #[serde(default = "one")]
    pub stack: u32,
    pub turns: u32,
    /// Measured / user AL for the whole stack [nH/N^2]; replaces AL_core * stack.
    #[serde(default)]
    pub al_override_nh: Option<f64>,
    /// AL tolerance applied on top [%] (e.g. -10 for worst-case low AL).
    #[serde(default)]
    pub al_tol_pct: f64,
    /// Id of the DC bias fit to use.
    #[serde(default)]
    pub bias_fit: String,
    /// Multiplier on %mu (e.g. 47.4/55.2 to approximate the datasheet minimum curve).
    #[serde(default = "one_f")]
    pub mu_factor: f64,
    #[serde(default)]
    pub wire: Wire,
    /// Copper temperature for Rdc [C].
    #[serde(default = "twenty")]
    pub cu_temp_c: f64,
    /// Optional overrides for the stacked geometry.
    #[serde(default)]
    pub mlt_override_cm: Option<f64>,
    #[serde(default)]
    pub sa_override_cm2: Option<f64>,
}

fn one() -> u32 {
    1
}
fn one_f() -> f64 {
    1.0
}
fn twenty() -> f64 {
    20.0
}

/// Effective magnetic and geometric parameters of an n-core stack.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct EffectiveCore {
    pub stack: u32,
    /// AL used in calculations [nH/N^2] (override or nominal*stack, then tolerance).
    pub al_nh: f64,
    /// Nominal AL of the stack before override / tolerance.
    pub al_nominal_nh: f64,
    pub le_cm: f64,
    pub ae_cm2: f64,
    pub ve_cm3: f64,
    pub od_mm: f64,
    pub id_mm: f64,
    pub ht_mm: f64,
    pub wa_cm2: f64,
    pub mlt_cm: f64,
    pub sa_cm2: f64,
    /// Effective permeability implied by AL: AL*le / (mu0*Ae).
    pub mu_from_al: f64,
}

impl Design {
    pub fn fit(&self) -> &DcBiasFit {
        self.material.bias_fit(&self.bias_fit)
    }

    /// Percent initial permeability at DC bias H [Oe], including `mu_factor`.
    pub fn mu_pct_at_h(&self, h: f64) -> f64 {
        self.fit().model.mu_pct(h) * self.mu_factor
    }

    pub fn mu_pct_at_i(&self, i: f64) -> f64 {
        let ec = self.effective_core();
        self.mu_pct_at_h(h_oe(self.turns as f64, i, ec.le_cm))
    }

    /// Stacking rules: AL, Ae, Ve and HT scale with n; le, OD, ID stay.
    /// MLT grows by 2*HT per added core; SA grows by the added side wall
    /// pi*(OD+ID)*HT per added core. Both may be overridden.
    pub fn effective_core(&self) -> EffectiveCore {
        let c = &self.core;
        let n = self.stack.max(1) as f64;
        let al_nominal = c.al_nh * n;
        let al_base = self.al_override_nh.filter(|v| *v > 0.0).unwrap_or(al_nominal);
        let al = al_base * (1.0 + self.al_tol_pct / 100.0);
        let ae = c.ae_cm2 * n;
        let ht = c.ht_mm * n;
        let mlt = self
            .mlt_override_cm
            .filter(|v| *v > 0.0)
            .unwrap_or(c.mlt_cm + 2.0 * (c.ht_mm / 10.0) * (n - 1.0));
        let sa = self.sa_override_cm2.filter(|v| *v > 0.0).unwrap_or(
            c.sa_cm2 + (n - 1.0) * PI * ((c.od_mm + c.id_mm) / 10.0) * (c.ht_mm / 10.0),
        );
        let mu_from_al = al * 1e-9 * (c.le_cm * 1e-2) / (MU0 * ae * 1e-4);
        EffectiveCore {
            stack: self.stack.max(1),
            al_nh: al,
            al_nominal_nh: al_nominal,
            le_cm: c.le_cm,
            ae_cm2: ae,
            ve_cm3: c.ve_cm3 * n,
            od_mm: c.od_mm,
            id_mm: c.id_mm,
            ht_mm: ht,
            wa_cm2: c.window_cm2(),
            mlt_cm: mlt,
            sa_cm2: sa,
            mu_from_al,
        }
    }

    /// Zero-bias inductance [uH].
    pub fn l0_uh(&self) -> f64 {
        self.effective_core().al_nh * (self.turns as f64).powi(2) * 1e-3
    }

    /// Effective inductance [uH] at current `i` [A].
    pub fn l_at_i_uh(&self, i: f64) -> f64 {
        self.l0_uh() * self.mu_pct_at_i(i) / 100.0
    }

    pub fn winding(&self) -> Winding {
        winding(self)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Winding {
    /// Conductor passes through the window: turns * strands.
    pub passes: u32,
    pub overall_mm: f64,
    /// Geometric single-layer capacity on the (coated) inner circumference.
    pub inner_capacity: u32,
    /// Datasheet single-layer turns for this bare diameter (log-log interpolated).
    pub table_single_layer: Option<f64>,
    /// Datasheet full-winding turns (45 % ID remaining) for this diameter.
    pub table_full_winding: Option<f64>,
    /// Copper + insulation area of all passes relative to the window [%].
    pub window_fill_pct: f64,
    pub mlt_cm: f64,
    pub length_m: f64,
    pub area_mm2: f64,
    pub rdc_ohm: f64,
    /// Skin depth in copper at the switching frequency (filled by analysis).
    pub skin_depth_mm: f64,
}

pub fn winding(d: &Design) -> Winding {
    let ec = d.effective_core();
    let w = &d.wire;
    let passes = d.turns * w.strands.max(1);
    let o = w.overall_mm();
    let id_w = d.core.id_wind_mm();
    // Conductor centers lie on a circle of diameter (ID - o); each pass needs o of arc.
    let inner_capacity = if o > 0.0 && id_w > o { (PI * (id_w - o) / o).floor() as u32 } else { 0 };
    let (single, full) = match &d.core.winding_table {
        Some(t) => (
            t.interp_turns(&t.single_layer_turns, w.diameter_mm),
            t.interp_turns(&t.full_winding_turns, w.diameter_mm),
        ),
        None => (None, None),
    };
    let fill = passes as f64 * PI / 4.0 * o * o / (ec.wa_cm2 * 100.0) * 100.0;
    let length_m = d.turns as f64 * ec.mlt_cm / 100.0;
    let area = w.area_mm2();
    let rho = RHO_CU_20 * (1.0 + ALPHA_CU * (d.cu_temp_c - 20.0));
    let rdc = if area > 0.0 { rho * length_m / (area * 1e-6) } else { f64::INFINITY };
    Winding {
        passes,
        overall_mm: o,
        inner_capacity,
        table_single_layer: single,
        table_full_winding: full,
        window_fill_pct: fill,
        mlt_cm: ec.mlt_cm,
        length_m,
        area_mm2: area,
        rdc_ohm: rdc,
        skin_depth_mm: 0.0,
    }
}

/// Skin depth of copper [mm] at frequency f [Hz] and temperature [C].
pub fn skin_depth_mm(f_hz: f64, temp_c: f64) -> f64 {
    let rho = RHO_CU_20 * (1.0 + ALPHA_CU * (temp_c - 20.0));
    if f_hz <= 0.0 {
        return f64::INFINITY;
    }
    (rho / (PI * f_hz * MU0)).sqrt() * 1e3
}
