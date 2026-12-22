//! Material and core data models, loaded from JSON files under `data/`.
//!
//! Units follow the Micrometals catalog convention (mixed CGS):
//! H in oersted, B in gauss, lengths in cm/mm as noted per field,
//! AL in nH/N^2, core loss in mW/cm^3.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::f64::consts::PI;

/// Magnetizing force H [Oe] = 0.4 * pi * N * I / le[cm].
pub fn h_oe(turns: f64, current_a: f64, le_cm: f64) -> f64 {
    0.4 * PI * turns * current_a / le_cm
}

/// Inverse of [`h_oe`]: current [A] that produces `h` [Oe].
pub fn current_for_h(turns: f64, h: f64, le_cm: f64) -> f64 {
    h * le_cm / (0.4 * PI * turns)
}

/// Curve fit for percent initial permeability versus DC bias H [Oe].
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "model", rename_all = "snake_case")]
pub enum DcBiasModel {
    /// %mu = sqrt((a + c*H + e*H^2) / (1 + b*H + d*H^2))  (catalog form)
    RationalSqrt { a: f64, b: f64, c: f64, d: f64, e: f64 },
    /// %mu = 1 / (a + b*H^c) + d  (single-part datasheet form)
    InversePower { a: f64, b: f64, c: f64, d: f64 },
}

impl DcBiasModel {
    /// Percent of initial permeability at DC bias `h` [Oe].
    pub fn mu_pct(&self, h: f64) -> f64 {
        let h = h.abs();
        match *self {
            DcBiasModel::RationalSqrt { a, b, c, d, e } => {
                ((a + c * h + e * h * h) / (1.0 + b * h + d * h * h)).sqrt()
            }
            DcBiasModel::InversePower { a, b, c, d } => 1.0 / (a + b * h.powf(c)) + d,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DcBiasFit {
    pub id: String,
    #[serde(default)]
    pub label: String,
    #[serde(flatten)]
    pub model: DcBiasModel,
    #[serde(default)]
    pub source: String,
}

/// Datasheet check point for the DC bias curve (e.g. 50 Oe -> 55.2 % nominal).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DcBiasCheck {
    pub h_oe: f64,
    pub nominal_pct: f64,
    #[serde(default)]
    pub min_pct: Option<f64>,
    #[serde(default)]
    pub source: String,
}

/// Core loss model. Result in mW/cm^3, B = peak AC flux density [G], f [Hz].
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "model", rename_all = "snake_case")]
pub enum CoreLossModel {
    /// P = f / (a/B^3 + b/B^2.3 + c/B^1.65) + d * B^2 * f^2
    Micrometals {
        a: f64,
        b: f64,
        c: f64,
        d: f64,
        #[serde(default)]
        source: String,
    },
    /// P = k * f^alpha * B^beta
    Steinmetz {
        k: f64,
        alpha: f64,
        beta: f64,
        #[serde(default)]
        source: String,
    },
}

impl CoreLossModel {
    pub fn density_mw_cm3(&self, bpk_g: f64, f_hz: f64) -> f64 {
        let b = bpk_g.abs();
        if b <= 0.0 || f_hz <= 0.0 {
            return 0.0;
        }
        match *self {
            CoreLossModel::Micrometals { a, b: kb, c, d, .. } => {
                f_hz / (a / b.powi(3) + kb / b.powf(2.3) + c / b.powf(1.65)) + d * b * b * f_hz * f_hz
            }
            CoreLossModel::Steinmetz { k, alpha, beta, .. } => k * f_hz.powf(alpha) * b.powf(beta),
        }
    }

    /// Loss density for a triangular flux with rise time `duty` / f instead of a sine of the same
    /// peak. The mean of (dB/dt)^2 is 2 / (pi^2 D (1 - D)) times that of the sine (0.81 at
    /// D = 0.5): the eddy-current term of the Micrometals formula scales with it, the hysteresis
    /// term does not depend on the wave shape. The Steinmetz form takes the same factor as its
    /// equivalent frequency (modified Steinmetz equation).
    pub fn density_triangle(&self, bpk_g: f64, f_hz: f64, duty: f64) -> f64 {
        let sine = self.density_mw_cm3(bpk_g, f_hz);
        if !(duty > 0.0 && duty < 1.0) {
            return sine;
        }
        let k = 2.0 / (PI * PI * duty * (1.0 - duty));
        match *self {
            CoreLossModel::Micrometals { d, .. } => sine + (k - 1.0) * d * bpk_g * bpk_g * f_hz * f_hz,
            CoreLossModel::Steinmetz { alpha, .. } => sine * k.powf(alpha - 1.0),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CoreLossCheck {
    pub bpk_g: f64,
    pub f_hz: f64,
    pub nominal_mw_cm3: f64,
    #[serde(default)]
    pub max_mw_cm3: f64,
    #[serde(default)]
    pub source: String,
}

/// Temperature rise model: dT [C] = factor * (P [mW] / SA [cm^2]) ^ exponent.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ThermalModel {
    pub factor: f64,
    pub exponent: f64,
    #[serde(default)]
    pub source: String,
    /// Core temperature from which the data asks for an evaluation of thermal aging [C]
    /// (iron powder with an organic binder: 75 C, Micrometals catalog printed p.3).
    #[serde(default)]
    pub aging_c: Option<f64>,
    #[serde(default)]
    pub aging_source: String,
}

impl Default for ThermalModel {
    fn default() -> Self {
        Self { factor: 1.0, exponent: 0.833, source: String::new(), aging_c: None, aging_source: String::new() }
    }
}

impl ThermalModel {
    pub fn rise_c(&self, p_mw: f64, sa_cm2: f64) -> f64 {
        if p_mw <= 0.0 || sa_cm2 <= 0.0 {
            return 0.0;
        }
        self.factor * (p_mw / sa_cm2).powf(self.exponent)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Material {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub vendor: String,
    pub mu_i: f64,
    #[serde(default)]
    pub color_code: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub al_tolerance_pct: f64,
    pub dc_bias: Vec<DcBiasFit>,
    /// %mu check point of the material's data (for mix -26 the T90-26 datasheet).
    #[serde(default)]
    pub dc_bias_check: Option<DcBiasCheck>,
    /// %mu check point of the catalog when `dc_bias_check` comes from another document; the
    /// catalog fit is checked against this one.
    #[serde(default)]
    pub dc_bias_check_catalog: Option<DcBiasCheck>,
    pub core_loss: CoreLossModel,
    #[serde(default)]
    pub core_loss_check: Option<CoreLossCheck>,
    #[serde(default)]
    pub core_loss_checks: Vec<CoreLossCheck>,
    #[serde(default)]
    pub thermal: ThermalModel,
}

impl Material {
    /// Selects a DC bias fit by id; falls back to the first fit.
    pub fn bias_fit(&self, id: &str) -> &DcBiasFit {
        self.dc_bias
            .iter()
            .find(|f| f.id == id)
            .or_else(|| self.dc_bias.first())
            .expect("material has no dc_bias fit")
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct DimTolIn {
    pub od: f64,
    pub id: f64,
    pub ht: f64,
}

/// Datasheet winding table (turns and Rdc for single-layer and full windings).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct WindingTable {
    #[serde(default)]
    pub awg: Vec<f64>,
    pub diameter_mm: Vec<f64>,
    pub single_layer_turns: Vec<f64>,
    #[serde(default)]
    pub single_layer_rdc_ohm: Vec<f64>,
    pub full_winding_turns: Vec<f64>,
    #[serde(default)]
    pub full_winding_rdc_ohm: Vec<f64>,
    #[serde(default)]
    pub source: String,
}

impl WindingTable {
    /// Log-log interpolation of a turns column versus bare wire diameter.
    pub fn interp_turns(&self, column: &[f64], d_mm: f64) -> Option<f64> {
        let n = self.diameter_mm.len().min(column.len());
        if n < 2 || d_mm <= 0.0 {
            return None;
        }
        let mut pts: Vec<(f64, f64)> =
            (0..n).map(|i| (self.diameter_mm[i].ln(), column[i].ln())).collect();
        pts.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        let x = d_mm.ln();
        if x < pts[0].0 - 1e-12 || x > pts[n - 1].0 + 1e-12 {
            return None;
        }
        for w in pts.windows(2) {
            let (x0, y0) = w[0];
            let (x1, y1) = w[1];
            if x >= x0 - 1e-12 && x <= x1 + 1e-12 {
                let t = if (x1 - x0).abs() < 1e-15 { 0.0 } else { (x - x0) / (x1 - x0) };
                return Some((y0 + t * (y1 - y0)).exp());
            }
        }
        None
    }
}

/// A single catalog core (one piece).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CoreShape {
    pub id: String,
    #[serde(default)]
    pub shape: String,
    pub material: String,
    pub od_mm: f64,
    pub id_mm: f64,
    pub ht_mm: f64,
    #[serde(default)]
    pub od_max_coated_mm: Option<f64>,
    #[serde(default)]
    pub id_min_coated_mm: Option<f64>,
    #[serde(default)]
    pub ht_max_coated_mm: Option<f64>,
    #[serde(default)]
    pub tol_in: DimTolIn,
    pub al_nh: f64,
    #[serde(default)]
    pub al_tol_pct: f64,
    pub le_cm: f64,
    pub ae_cm2: f64,
    pub ve_cm3: f64,
    #[serde(default)]
    pub wa_cm2: Option<f64>,
    pub sa_cm2: f64,
    pub mlt_cm: f64,
    #[serde(default)]
    pub mass_g: Option<f64>,
    #[serde(default)]
    pub winding_table: Option<WindingTable>,
    #[serde(default)]
    pub sources: BTreeMap<String, String>,
}

impl CoreShape {
    /// Inner diameter usable for winding (coated minimum when known).
    pub fn id_wind_mm(&self) -> f64 {
        self.id_min_coated_mm.unwrap_or(self.id_mm)
    }
    pub fn window_cm2(&self) -> f64 {
        self.wa_cm2.unwrap_or_else(|| PI / 4.0 * (self.id_wind_mm() / 10.0).powi(2))
    }
}

/// One toroid size of a vendor family: geometry shared by every mix, AL per part.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ShapeEntry {
    pub shape: String,
    pub od_mm: f64,
    pub id_mm: f64,
    pub ht_mm: f64,
    #[serde(default)]
    pub od_max_coated_mm: Option<f64>,
    #[serde(default)]
    pub id_min_coated_mm: Option<f64>,
    #[serde(default)]
    pub ht_max_coated_mm: Option<f64>,
    #[serde(default)]
    pub tol_in: DimTolIn,
    pub le_cm: f64,
    pub ae_cm2: f64,
    pub ve_cm3: f64,
    #[serde(default)]
    pub wa_cm2: Option<f64>,
    pub sa_cm2: f64,
    pub mlt_cm: f64,
    #[serde(default)]
    pub winding_table: Option<WindingTable>,
    /// Part number -> AL [nH/N^2], e.g. "T90-26": 70, "T50-8B/90": 23.
    pub parts: BTreeMap<String, f64>,
    #[serde(default)]
    pub sources: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CoreFamily {
    pub family: String,
    #[serde(default)]
    pub vendor: String,
    #[serde(default)]
    pub source: String,
    pub shapes: Vec<ShapeEntry>,
}

/// Material id of a part number: "T90-26" -> "26", "T50-8B/90" -> "8".
pub fn material_of_part(part: &str) -> Option<String> {
    let rest = part.split_once('-')?.1;
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        None
    } else {
        Some(digits)
    }
}

impl CoreFamily {
    pub fn expand(&self) -> Vec<CoreShape> {
        let mut out = Vec::new();
        for s in &self.shapes {
            for (part, al) in &s.parts {
                let Some(mat) = material_of_part(part) else { continue };
                out.push(CoreShape {
                    id: part.clone(),
                    shape: s.shape.clone(),
                    material: mat,
                    od_mm: s.od_mm,
                    id_mm: s.id_mm,
                    ht_mm: s.ht_mm,
                    od_max_coated_mm: s.od_max_coated_mm,
                    id_min_coated_mm: s.id_min_coated_mm,
                    ht_max_coated_mm: s.ht_max_coated_mm,
                    tol_in: s.tol_in.clone(),
                    al_nh: *al,
                    al_tol_pct: 0.0,
                    le_cm: s.le_cm,
                    ae_cm2: s.ae_cm2,
                    ve_cm3: s.ve_cm3,
                    wa_cm2: s.wa_cm2,
                    sa_cm2: s.sa_cm2,
                    mlt_cm: s.mlt_cm,
                    mass_g: None,
                    winding_table: s.winding_table.clone(),
                    sources: s.sources.clone(),
                });
            }
        }
        out
    }
}
