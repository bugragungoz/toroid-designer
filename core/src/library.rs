//! Built-in material / core library and datasheet consistency checks.

use crate::model::{CoreFamily, CoreShape, Material};
use serde::{Deserialize, Serialize};

/// Built-in JSON files (compiled in so the engine works without file access).
pub const BUILTIN_MATERIALS: &[&str] = &[
    include_str!("../../data/materials/mix-2.json"),
    include_str!("../../data/materials/mix-8.json"),
    include_str!("../../data/materials/mix-14.json"),
    include_str!("../../data/materials/mix-18.json"),
    include_str!("../../data/materials/mix-19.json"),
    include_str!("../../data/materials/mix-26.json"),
    include_str!("../../data/materials/mix-30.json"),
    include_str!("../../data/materials/mix-34.json"),
    include_str!("../../data/materials/mix-35.json"),
    include_str!("../../data/materials/mix-40.json"),
    include_str!("../../data/materials/mix-45.json"),
    include_str!("../../data/materials/mix-52.json"),
];
/// Family files first; single-part datasheet files after them replace family entries.
pub const BUILTIN_CORES: &[&str] = &[
    include_str!("../../data/cores/micrometals-t-series.json"),
    include_str!("../../data/cores/T90-26.json"),
];

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Library {
    pub materials: Vec<Material>,
    pub cores: Vec<CoreShape>,
    /// Non-fatal problems found while loading user files.
    #[serde(default)]
    pub errors: Vec<String>,
}

impl Library {
    /// The built-in materials and cores, ready to use.
    pub fn builtin() -> Self {
        let mut lib = Self::builtin_files();
        lib.finish();
        lib
    }

    /// The built-in files without the final pass: add user files to it, then call `finish`.
    pub fn builtin_files() -> Self {
        let mut lib = Library::default();
        for s in BUILTIN_MATERIALS {
            lib.add_material_json(s, "builtin");
        }
        for s in BUILTIN_CORES {
            lib.add_core_json(s, "builtin");
        }
        lib
    }

    /// Final pass once every file is added. A part without an AL tolerance of its own (the parts
    /// of a catalog family) takes the tolerance of its material: the catalog gives it per
    /// material (printed p.4).
    pub fn finish(&mut self) {
        let materials = &self.materials;
        for c in self.cores.iter_mut().filter(|c| !(c.al_tol_pct > 0.0)) {
            if let Some(m) = materials.iter().find(|m| m.id == c.material) {
                c.al_tol_pct = m.al_tolerance_pct;
            }
        }
    }

    /// Adds or replaces (by id) a material from JSON text.
    pub fn add_material_json(&mut self, text: &str, origin: &str) {
        match serde_json::from_str::<Material>(text) {
            Ok(m) if m.dc_bias.is_empty() => {
                self.errors.push(format!("{origin}: material '{}' has no dc_bias fit", m.id))
            }
            Ok(m) => {
                self.materials.retain(|x| x.id != m.id);
                self.materials.push(m);
            }
            Err(e) => self.errors.push(format!("{origin}: {e}")),
        }
    }

    /// Adds or replaces (by id) a core, or every part of a core family, from JSON text.
    pub fn add_core_json(&mut self, text: &str, origin: &str) {
        let is_family = serde_json::from_str::<serde_json::Value>(text)
            .map(|v| v.get("shapes").is_some())
            .unwrap_or(false);
        if is_family {
            match serde_json::from_str::<CoreFamily>(text) {
                Ok(f) => {
                    for c in f.expand() {
                        self.cores.retain(|x| x.id != c.id);
                        self.cores.push(c);
                    }
                }
                Err(e) => self.errors.push(format!("{origin}: {e}")),
            }
            return;
        }
        match serde_json::from_str::<CoreShape>(text) {
            Ok(c) => {
                self.cores.retain(|x| x.id != c.id);
                self.cores.push(c);
            }
            Err(e) => self.errors.push(format!("{origin}: {e}")),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DataCheck {
    pub label: String,
    pub model: f64,
    pub reference: f64,
    pub unit: String,
    pub deviation_pct: f64,
    pub source: String,
}

fn dc(label: &str, model: f64, reference: f64, unit: &str, source: &str) -> DataCheck {
    DataCheck {
        label: label.into(),
        model,
        reference,
        unit: unit.into(),
        deviation_pct: (model - reference) / reference * 100.0,
        source: source.into(),
    }
}

/// Source of a core value: the first of `keys` in the part's sources, else `fallback`.
fn core_source(c: &CoreShape, keys: &[&str], fallback: &str) -> String {
    keys.iter()
        .find_map(|k| c.sources.get(*k).filter(|s| !s.trim().is_empty()).cloned())
        .unwrap_or_else(|| fallback.to_string())
}

/// Compares the model equations against the check points printed in the data.
pub fn data_checks(m: &Material, c: &CoreShape) -> Vec<DataCheck> {
    let mut out = Vec::new();
    // Each fit against the check point of its own document: the catalog fit against the catalog
    // value when the material has one apart (mix -26: catalog p.1 51 %, T90-26 datasheet 55.2 %).
    for f in &m.dc_bias {
        let chk = if f.id == "catalog" { m.dc_bias_check_catalog.as_ref().or(m.dc_bias_check.as_ref()) } else { m.dc_bias_check.as_ref() };
        if let Some(chk) = chk {
            out.push(dc(
                &format!("%mu at {} Oe, fit '{}' vs nominal", chk.h_oe, f.id),
                f.model.mu_pct(chk.h_oe),
                chk.nominal_pct,
                "%",
                &chk.source,
            ));
        }
    }
    for chk in m.core_loss_check.iter().chain(m.core_loss_checks.iter()) {
        out.push(dc(
            &format!("Core loss at {} G, {} kHz", chk.bpk_g, chk.f_hz / 1e3),
            m.core_loss.density_mw_cm3(chk.bpk_g, chk.f_hz),
            chk.nominal_mw_cm3,
            "mW/cm3",
            &chk.source,
        ));
    }
    // Ve = le * Ae consistency.
    let geometry = core_source(c, &["le_ae_ve", "geometry_al", "geometry"], "core data");
    out.push(dc("Ve vs le*Ae", c.le_cm * c.ae_cm2, c.ve_cm3, "cm3", &geometry));
    // AL implied by mu_i and geometry; the listed AL rules (cores are made to AL).
    let al = m.mu_i * crate::design::MU0 * (c.ae_cm2 * 1e-4) / (c.le_cm * 1e-2) * 1e9;
    let al_src = core_source(c, &["al_nh", "geometry_al"], "core data");
    out.push(dc("AL from mu_i*mu0*Ae/le vs listed AL (cores are made to AL)", al, c.al_nh, "nH/N2", &al_src));
    // Rdc of the winding table using MLT and the bare diameter.
    if let Some(t) = &c.winding_table {
        let table_src = if t.source.trim().is_empty() { core_source(c, &["winding_table", "mlt_sa"], "winding table") } else { t.source.clone() };
        for (i, d) in t.diameter_mm.iter().enumerate() {
            if !t.full_winding_rdc_ohm.is_empty() && ((d - 0.8).abs() < 0.05 || (d - 0.5).abs() < 0.01) {
                if let (Some(n), Some(r)) = (t.full_winding_turns.get(i), t.full_winding_rdc_ohm.get(i)) {
                    // Table uses AWG nominal diameters; AWG n -> 0.127 * 92^((36-n)/39) mm.
                    let dia = t.awg.get(i).map(|a| 0.127 * 92f64.powf((36.0 - a) / 39.0)).unwrap_or(*d);
                    let area = std::f64::consts::PI / 4.0 * dia * dia * 1e-6;
                    let rdc = crate::design::RHO_CU_20 * n * c.mlt_cm / 100.0 / area;
                    out.push(dc(
                        &format!("Rdc full winding, {} turns AWG {:.0}", n, t.awg.get(i).copied().unwrap_or(0.0)),
                        rdc,
                        *r,
                        "ohm",
                        &table_src,
                    ));
                }
            }
        }
    }
    // Temperature rise model of the material vs the catalog dissipation column (T90 row: 1.88 W
    // for a 40 C rise on SA 22.4 cm2); the same check for every part.
    out.push(dc(
        "dT for 1.88 W on 22.4 cm2 (catalog T90 row, material model)",
        m.thermal.rise_c(1880.0, 22.4),
        40.0,
        "C",
        "Micrometals T-series catalog, winding tables printed p.64-65 (PDF p.66-67)",
    ));
    out
}
