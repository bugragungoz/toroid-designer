//! Inductor design: core stack, turns, AL handling and winding / copper.

use crate::model::{h_oe, CoreShape, DcBiasFit, Material};
use serde::{Deserialize, Serialize};
use std::f64::consts::PI;

/// Annealed copper resistivity at 20 C [ohm*m] and temperature coefficient [1/C].
pub const RHO_CU_20: f64 = 1.7241e-8;
pub const ALPHA_CU: f64 = 0.00393;
/// Vacuum permeability [H/m].
pub const MU0: f64 = 4.0e-7 * PI;

/// Copper resistivity at `temp_c` [ohm*m], linear in temperature from 20 C.
pub fn rho_cu(temp_c: f64) -> f64 {
    RHO_CU_20 * (1.0 + ALPHA_CU * (temp_c - 20.0))
}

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
    /// Multiplier on %mu, e.g. 0.9 for the catalog's typical -10 % curve tolerance. (The T90-26
    /// datasheet minimum 47.4 % against its nominal 55.2 % at 50 Oe is 0.859 of the datasheet fit,
    /// but 0.932 of the catalog fit, which gives 50.8 % there.)
    #[serde(default = "one_f")]
    pub mu_factor: f64,
    #[serde(default)]
    pub wire: Wire,
    /// Copper temperature for Rdc [C] when `cu_temp_auto` is off.
    #[serde(default = "twenty")]
    pub cu_temp_c: f64,
    /// Copper at the operating temperature: Rdc of each operating point is taken at the ambient
    /// temperature plus the point's temperature rise (iterated, the rise depends on the copper
    /// loss). Off: at `cu_temp_c`.
    #[serde(default)]
    pub cu_temp_auto: bool,
    /// Losses of the real waveform: AC resistance of the winding for the ripple (skin and
    /// proximity effect, `rac_ratio`) and the eddy-current part of the core loss for a triangular
    /// flux at the actual duty cycle. Off: DC resistance and the sine-wave core-loss fit.
    #[serde(default)]
    pub ac_loss: bool,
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

    pub fn winding_layout(&self) -> WindingLayout {
        winding_layout(self)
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
    /// DC resistance at `rdc_temp_c` [ohm].
    pub rdc_ohm: f64,
    /// Copper temperature of `rdc_ohm` [C]: the design's copper temperature, or 20 C when the
    /// copper follows the operating temperature (each operating point then has its own Rdc).
    pub rdc_temp_c: f64,
    /// Skin depth in copper at the switching frequency and `rdc_temp_c` (filled by analysis).
    pub skin_depth_mm: f64,
}

impl Winding {
    /// DC resistance at the copper temperature `temp_c` [ohm] (infinite without copper).
    pub fn rdc_at(&self, temp_c: f64) -> f64 {
        if self.area_mm2 > 0.0 {
            rho_cu(temp_c) * self.length_m / (self.area_mm2 * 1e-6)
        } else {
            f64::INFINITY
        }
    }
}

pub fn winding(d: &Design) -> Winding {
    let ec = d.effective_core();
    let w = &d.wire;
    let passes = d.turns * w.strands.max(1);
    let o = w.overall_mm();
    let id_w = d.core.id_wind_mm();
    // Conductor centers lie on a circle of diameter (ID - o); each pass needs o of arc. As in the
    // layout, the circle needs a radius of at least o/2 (a hole of at least 2*o), or conductors on
    // opposite sides of the hole would overlap.
    let r1 = (id_w - o) / 2.0;
    let inner_capacity = if o > 0.0 && r1 >= o / 2.0 { (2.0 * PI * r1 / o).floor() as u32 } else { 0 };
    let (single, full) = match &d.core.winding_table {
        Some(t) => (
            t.interp_turns(&t.single_layer_turns, w.diameter_mm),
            t.interp_turns(&t.full_winding_turns, w.diameter_mm),
        ),
        None => (None, None),
    };
    let fill = passes as f64 * PI / 4.0 * o * o / (ec.wa_cm2 * 100.0) * 100.0;
    let length_m = d.turns as f64 * ec.mlt_cm / 100.0;
    let rdc_temp_c = if d.cu_temp_auto { 20.0 } else { d.cu_temp_c };
    let mut out = Winding {
        passes,
        overall_mm: o,
        inner_capacity,
        table_single_layer: single,
        table_full_winding: full,
        window_fill_pct: fill,
        mlt_cm: ec.mlt_cm,
        length_m,
        area_mm2: w.area_mm2(),
        rdc_ohm: 0.0,
        rdc_temp_c,
        skin_depth_mm: 0.0,
    };
    out.rdc_ohm = out.rdc_at(rdc_temp_c);
    out
}

/// One layer of conductors on the inner circumference of the core.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WindingLayer {
    /// 1 = the layer against the core.
    pub index: u32,
    /// Radius of the conductor centres [mm].
    pub radius_mm: f64,
    /// Conductors that fit side by side on this layer.
    pub capacity: u32,
    /// Conductors placed on this layer.
    pub used: u32,
}

/// How the passes stack up on the inner circumference (where space runs out
/// first). Layer k holds floor(2*pi*r_k / o) conductors with
/// r_k = (ID - o)/2 - (k - 1)*o while r_k >= o/2, so layer 1 equals `Winding::inner_capacity`
/// (0 and no layer for a hole narrower than 2*o).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WindingLayout {
    pub turns: u32,
    pub strands: u32,
    pub passes: u32,
    pub bare_mm: f64,
    pub overall_mm: f64,
    /// Nominal size of one core [mm].
    pub od_mm: f64,
    pub id_mm: f64,
    pub ht_mm: f64,
    /// Coated limits of one core [mm] (nominal when the data has none).
    pub od_coated_max_mm: f64,
    pub id_coated_min_mm: f64,
    pub ht_coated_max_mm: f64,
    pub stack: u32,
    /// Nominal height of the stack [mm].
    pub stack_ht_mm: f64,
    /// Inner diameter used for winding (coated minimum) [mm].
    pub id_wind_mm: f64,
    pub layers: Vec<WindingLayer>,
    /// True when every pass found a place before the hole closed.
    pub fits_inside: bool,
    /// Clear diameter left in the hole after the inner layers [mm].
    pub hole_mm: f64,
    /// Datasheet / catalog full-winding turns for this wire, and whether the passes stay within it.
    pub table_full_winding: Option<f64>,
    pub within_full_winding: Option<bool>,
}

pub fn winding_layout(d: &Design) -> WindingLayout {
    let c = &d.core;
    let w = &d.wire;
    let strands = w.strands.max(1);
    // Saturating: a wrapped product would report a huge winding as a few passes that fit.
    let passes = d.turns.saturating_mul(strands);
    let o = w.overall_mm();
    let idw = c.id_wind_mm();
    let mut layers = Vec::new();
    let mut left = passes;
    let mut k = 0u32;
    while left > 0 && k < 200 && o > 0.0 {
        let r = (idw - o) / 2.0 - k as f64 * o;
        if r < o / 2.0 {
            break;
        }
        let capacity = (2.0 * PI * r / o).floor() as u32;
        if capacity == 0 {
            break;
        }
        let used = left.min(capacity);
        layers.push(WindingLayer { index: k + 1, radius_mm: r, capacity, used });
        left -= used;
        k += 1;
    }
    let full = c
        .winding_table
        .as_ref()
        .and_then(|t| t.interp_turns(&t.full_winding_turns, w.diameter_mm));
    let n = d.stack.max(1);
    WindingLayout {
        turns: d.turns,
        strands,
        passes,
        bare_mm: w.diameter_mm,
        overall_mm: o,
        od_mm: c.od_mm,
        id_mm: c.id_mm,
        ht_mm: c.ht_mm,
        od_coated_max_mm: c.od_max_coated_mm.unwrap_or(c.od_mm),
        id_coated_min_mm: c.id_min_coated_mm.unwrap_or(c.id_mm),
        ht_coated_max_mm: c.ht_max_coated_mm.unwrap_or(c.ht_mm),
        stack: n,
        stack_ht_mm: c.ht_mm * n as f64,
        id_wind_mm: idw,
        hole_mm: (idw - 2.0 * o * layers.len() as f64).max(0.0),
        fits_inside: left == 0,
        layers,
        table_full_winding: full,
        within_full_winding: full.map(|f| passes as f64 <= f + 1e-9),
    }
}

/// Skin depth of copper [mm] at frequency f [Hz] and temperature [C].
pub fn skin_depth_mm(f_hz: f64, temp_c: f64) -> f64 {
    if f_hz <= 0.0 {
        return f64::INFINITY;
    }
    (rho_cu(temp_c) / (PI * f_hz * MU0)).sqrt() * 1e3
}

/// Rac / Rdc of the winding at `f_hz` with the copper at `temp_c`: Dowell's equation for round
/// wire (equivalent square conductor, porosity of the layer). Taken at the inner circumference,
/// where the layers are most dense, so it is on the high side; a partly filled second layer
/// counts with its share. 1 for a winding without a place in the hole.
pub fn rac_ratio(d: &Design, w: &Winding, f_hz: f64, temp_c: f64) -> f64 {
    let delta = skin_depth_mm(f_hz, temp_c);
    if w.inner_capacity == 0 || w.passes == 0 || !delta.is_finite() || delta <= 0.0 {
        return 1.0;
    }
    let side = d.wire.diameter_mm * (PI / 4.0).sqrt();
    let radius = (d.core.id_wind_mm() - w.overall_mm) / 2.0;
    let pitch = 2.0 * PI * radius / w.passes.min(w.inner_capacity) as f64;
    let layers = (w.passes as f64 / w.inner_capacity as f64).max(1.0);
    dowell(side * (side / pitch).min(1.0).sqrt() / delta, layers)
}

/// Dowell's AC resistance factor for a conductor height of `xi` skin depths in `layers` layers.
pub fn dowell(xi: f64, layers: f64) -> f64 {
    if xi < 0.02 {
        return 1.0;
    }
    // Both ratios tend to 1; the hyperbolic functions would overflow.
    let (skin, prox) = if xi > 40.0 {
        (1.0, 1.0)
    } else {
        let x2 = 2.0 * xi;
        ((x2.sinh() + x2.sin()) / (x2.cosh() - x2.cos()), (xi.sinh() - xi.sin()) / (xi.cosh() + xi.cos()))
    };
    xi * (skin + 2.0 / 3.0 * (layers * layers - 1.0) * prox)
}
