//! Core finder: smallest turn count per candidate core that meets the K limits,
//! with losses and acceptance evaluated at that turn count.

use crate::analysis::{envelope, Envelope, Grid, ModeEnvelope, CHECK_REL_TOL};
use crate::converter::{Converter, Topology};
use crate::design::Design;
use crate::model::{CoreShape, Material};
use crate::solve::{solve, SolveOptions};
use serde::{Deserialize, Serialize};

/// Search settings for [`find_cores`].
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FinderSpec {
    /// Stack counts to try (e.g. [1, 2]).
    pub stacks: Vec<u32>,
    /// Largest turn count to consider.
    pub n_max: u32,
    /// Optional size limits of the stack (coated maximum where known).
    #[serde(default)]
    pub max_od_mm: Option<f64>,
    #[serde(default)]
    pub max_ht_mm: Option<f64>,
    /// Coarse grid used while searching N.
    #[serde(default = "finder_grid")]
    pub grid: Grid,
}

fn finder_grid() -> Grid {
    Grid { n_vin: 10, n_vout: 16 }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FinderRow {
    pub core_id: String,
    pub shape: String,
    pub material: String,
    pub stack: u32,
    /// Smallest N meeting both K limits (0 when none up to n_max).
    pub turns: u32,
    pub feasible: bool,
    pub al_nh: f64,
    pub l0_uh: f64,
    pub k_buck: f64,
    pub k_boost: f64,
    pub ipk_max: f64,
    pub l_at_ipk_uh: f64,
    pub mu_min_pct: f64,
    pub p_core_max_mw: f64,
    pub p_cu_max_mw: f64,
    pub p_total_max_mw: f64,
    pub dt_max_c: f64,
    pub j_a_mm2: f64,
    pub passes: u32,
    pub full_capacity: Option<f64>,
    pub inner_capacity: u32,
    pub od_mm: f64,
    pub ht_mm: f64,
    pub ve_cm3: f64,
    /// All acceptance checks pass (K, OCP, %mu, dT, J, full-winding fit).
    pub all_pass: bool,
    pub fails: Vec<String>,
}

fn k_ok(e: &Envelope, conv: &Converter) -> bool {
    let tol = 1.0 + CHECK_REL_TOL;
    e.buck.as_ref().map(|b| b.k_mode <= conv.k_buck_max * tol).unwrap_or(true)
        && e.boost.as_ref().map(|b| b.k_mode <= conv.k_boost_max * tol).unwrap_or(true)
}

/// For every candidate core and stack count, finds the smallest N meeting the
/// K limits (bisection; K falls with N) and evaluates losses and acceptance at
/// that N on the default grid. Wire, AL tolerance, %mu multiplier and copper
/// temperature come from `base`.
pub fn find_cores(
    base: &Design,
    cores: &[CoreShape],
    materials: &[Material],
    conv: &Converter,
    opts: &SolveOptions,
    spec: &FinderSpec,
) -> Vec<FinderRow> {
    let mut rows = Vec::new();
    for core in cores {
        let Some(mat) = materials.iter().find(|m| m.id == core.material) else { continue };
        for &stack in &spec.stacks {
            let stack = stack.max(1);
            let od = core.od_max_coated_mm.unwrap_or(core.od_mm);
            let ht = core.ht_max_coated_mm.unwrap_or(core.ht_mm) * stack as f64;
            if spec.max_od_mm.map(|m| od > m).unwrap_or(false) || spec.max_ht_mm.map(|m| ht > m).unwrap_or(false) {
                continue;
            }
            let mut d = base.clone();
            d.name = if stack > 1 { format!("{stack}x{}", core.id) } else { core.id.clone() };
            d.material = mat.clone();
            d.core = core.clone();
            d.stack = stack;
            d.al_override_nh = None;
            if d.material.dc_bias.iter().all(|f| f.id != d.bias_fit) {
                d.bias_fit = d.material.dc_bias[0].id.clone();
            }
            let ok_at = |n: u32| {
                let mut dn = d.clone();
                dn.turns = n;
                k_ok(&envelope(&dn, conv, opts, &spec.grid), conv)
            };
            let n_max = spec.n_max.max(1);
            let feasible = ok_at(n_max);
            let turns = if !feasible {
                n_max
            } else if ok_at(1) {
                1
            } else {
                let (mut lo, mut hi) = (1u32, n_max);
                while hi - lo > 1 {
                    let mid = (lo + hi) / 2;
                    if ok_at(mid) {
                        hi = mid;
                    } else {
                        lo = mid;
                    }
                }
                hi
            };
            d.turns = turns;
            let env = envelope(&d, conv, opts, &Grid::default());
            let both: Vec<&ModeEnvelope> = [env.buck.as_ref(), env.boost.as_ref()].into_iter().flatten().collect();
            let fmax = |f: &dyn Fn(&ModeEnvelope) -> f64| both.iter().map(|e| f(e)).fold(f64::NAN, f64::max);
            let fmin = |f: &dyn Fn(&ModeEnvelope) -> f64| both.iter().map(|e| f(e)).fold(f64::NAN, f64::min);
            let ipk_max = fmax(&|e| e.ipk_max.value);
            let w = d.winding();
            let ec = d.effective_core();
            let r = conv.reference_points();
            let jp = if conv.topology == Topology::Buck { r.buck_ripple } else { r.boost_current };
            let j = solve(&d, conv, &jp, opts).j_a_mm2;
            let full = w.table_full_winding;
            let mu_min = fmin(&|e| e.mu_min.value);
            let dt = fmax(&|e| e.dt_max.value);
            let mut fails = Vec::new();
            if !feasible || !k_ok(&env, conv) {
                fails.push("K".to_string());
            }
            if !(ipk_max < conv.ocp_a) {
                fails.push("OCP".into());
            }
            if mu_min < conv.mu_min_pct * (1.0 - CHECK_REL_TOL) {
                fails.push("%mu".into());
            }
            if dt > conv.dt_max_c * (1.0 + CHECK_REL_TOL) {
                fails.push("dT".into());
            }
            if j > conv.j_max_a_mm2 * (1.0 + CHECK_REL_TOL) {
                fails.push("J".into());
            }
            let fits = full
                .map(|f| w.passes as f64 <= (f + 1e-6).floor())
                .unwrap_or(w.passes <= w.inner_capacity);
            if !fits {
                fails.push("fit".into());
            }
            rows.push(FinderRow {
                core_id: core.id.clone(),
                shape: core.shape.clone(),
                material: core.material.clone(),
                stack,
                turns: if feasible { turns } else { 0 },
                feasible,
                al_nh: ec.al_nh,
                l0_uh: d.l0_uh(),
                k_buck: env.buck.as_ref().map(|e| e.k_mode).unwrap_or(f64::NAN),
                k_boost: env.boost.as_ref().map(|e| e.k_mode).unwrap_or(f64::NAN),
                ipk_max,
                l_at_ipk_uh: d.l_at_i_uh(ipk_max),
                mu_min_pct: mu_min,
                p_core_max_mw: fmax(&|e| e.p_core_max.value),
                p_cu_max_mw: fmax(&|e| e.p_cu_max.value),
                p_total_max_mw: fmax(&|e| e.p_total_max.value),
                dt_max_c: dt,
                j_a_mm2: j,
                passes: w.passes,
                full_capacity: full,
                inner_capacity: w.inner_capacity,
                od_mm: od,
                ht_mm: ht,
                ve_cm3: ec.ve_cm3,
                all_pass: fails.is_empty(),
                fails,
            });
        }
    }
    rows
}
