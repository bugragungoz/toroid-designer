//! Validation against the hand calculations of the design report
//! (bobinTasarim, "Endüktans hesabı ve nüve seçimi") and the datasheets.
//! Tolerance: 0.5 % relative.

use toroid_core::analysis::{envelope, li_curves, Grid};
use toroid_core::library::{data_checks, Library};
use toroid_core::{solve, Converter, Design, OperatingPoint, Solution, SolveOptions, Wire};

const TOL: f64 = 0.005;

fn close(name: &str, got: f64, want: f64) {
    let rel = ((got - want) / want).abs();
    assert!(rel <= TOL, "{name}: got {got:.5}, expected {want:.5} (rel err {:.3} %)", rel * 100.0);
}

fn design(stack: u32, turns: u32, al_override: Option<f64>) -> Design {
    let lib = Library::builtin();
    assert!(lib.errors.is_empty(), "{:?}", lib.errors);
    Design {
        name: String::new(),
        material: lib.materials.iter().find(|m| m.id == "26").unwrap().clone(),
        core: lib.cores.iter().find(|c| c.id == "T90-26").unwrap().clone(),
        stack,
        turns,
        al_override_nh: al_override,
        al_tol_pct: 0.0,
        bias_fit: "catalog".into(),
        mu_factor: 1.0,
        wire: Wire { diameter_mm: 0.8, strands: 2, build_mm: 0.06 },
        cu_temp_c: 20.0,
        mlt_override_cm: None,
        sa_override_cm2: None,
    }
}

fn buck() -> OperatingPoint {
    OperatingPoint { vin: 16.8, vout: 8.4, iout: 2.0 }
}
fn boost() -> OperatingPoint {
    OperatingPoint { vin: 10.0, vout: 30.0, iout: 2.0 }
}

fn first(d: &Design, op: OperatingPoint) -> Solution {
    solve(d, &Converter::default(), &op, &SolveOptions::first_step())
}
fn conv(d: &Design, op: OperatingPoint) -> Solution {
    let s = solve(d, &Converter::default(), &op, &SolveOptions::default());
    assert!(s.converged, "iteration did not converge");
    s
}

#[test]
fn single_35_turns_buck_first_step() {
    let d = design(1, 35, None);
    let s = first(&d, buck());
    close("Ipk", s.ipk, 2.5);
    close("L0", s.l0_uh, 85.75);
    close("H", s.h_oe, 19.02);
    close("%mu", s.mu_pct, 82.52);
    close("mu_eff", s.mu_eff, 61.89);
    close("Leff", s.l_uh, 70.76);
    close("dI", s.di, 1.187);
    close("K", s.k, 0.594);
}

#[test]
fn single_44_turns_buck_first_step() {
    let d = design(1, 44, None);
    let s = first(&d, buck());
    close("L0", s.l0_uh, 135.52);
    close("H", s.h_oe, 23.92);
    close("%mu", s.mu_pct, 76.28);
    close("Leff", s.l_uh, 103.37);
    close("dI", s.di, 0.813);
    close("K", s.k, 0.406);
}

#[test]
fn single_44_turns_boost() {
    let d = design(1, 44, None);
    let s = first(&d, boost());
    close("IL", s.il, 6.667);
    close("Ipk", s.ipk, 8.0);
    close("H", s.h_oe, 76.53);
    close("%mu", s.mu_pct, 36.90);
    close("Leff", s.l_uh, 50.0);
    close("K", s.k, 0.400);
    // Already self-consistent: the iterated result is the same.
    let c = conv(&d, boost());
    close("Leff conv", c.l_uh, 50.0);
    close("K conv", c.k, 0.400);
}

#[test]
fn stack_26_turns_al140_buck() {
    let d = design(2, 26, None);
    assert!((d.effective_core().al_nh - 140.0).abs() < 1e-9);
    let s = first(&d, buck());
    close("L0", s.l0_uh, 94.64);
    close("H", s.h_oe, 14.1317);
    close("%mu", s.mu_pct, 88.75);
    close("Leff", s.l_uh, 83.99);
    close("K", s.k, 0.500);
}

#[test]
fn stack_26_turns_al140_boost() {
    let d = design(2, 26, None);
    let s1 = first(&d, boost());
    close("H step1", s1.h_oe, 45.22);
    close("%mu step1", s1.mu_pct, 54.43);
    close("Leff step1", s1.l_uh, 51.51);
    close("K step1", s1.k, 0.388);
    let c = conv(&d, boost());
    close("Leff step1 (iteration log)", c.steps[0].l_uh, 51.51);
    close("Leff conv", c.l_uh, 51.69);
    close("K conv", c.k, 0.387);
    close("Ipk conv", c.ipk, 7.96);
}

#[test]
fn stack_26_turns_measured_al126() {
    let d = design(2, 26, Some(126.0));
    let b = conv(&d, buck());
    close("buck K", b.k, 0.558);
    let o = conv(&d, boost());
    close("boost K", o.k, 0.436);
    close("boost Ipk", o.ipk, 8.12);
}

#[test]
fn li_crossing_single44_vs_stack26() {
    let mut a = design(1, 44, None);
    a.name = "single".into();
    let mut b = design(2, 26, None);
    b.name = "stack".into();
    let r = li_curves(&[a, b], 12.0, 241);
    assert_eq!(r.crossings.len(), 1, "{:?}", r.crossings);
    close("crossing current", r.crossings[0].i, 6.6);
}

#[test]
fn stacking_rules() {
    let d1 = design(1, 26, None).effective_core();
    let d2 = design(2, 26, None).effective_core();
    close("Ae x2", d2.ae_cm2, 0.79);
    close("Ve x2", d2.ve_cm3, 4.56);
    close("HT x2", d2.ht_mm, 19.06);
    assert_eq!(d1.le_cm, d2.le_cm);
    assert_eq!(d1.od_mm, d2.od_mm);
    close("MLT single", d1.mlt_cm, 3.70);
    close("MLT stack", d2.mlt_cm, 3.70 + 2.0 * 0.953);
    close("mu from AL", d1.mu_from_al, 81.5);
}

#[test]
fn datasheet_consistency() {
    let d = design(1, 44, None);
    let checks = data_checks(&d.material, &d.core);
    let get = |s: &str| checks.iter().find(|c| c.label.contains(s)).unwrap_or_else(|| panic!("{s}"));
    // Datasheet fit reproduces 55.2 % at 50 Oe; the catalog fit gives ~50.8 %.
    close("datasheet fit @50 Oe", get("fit 'datasheet'").model, 55.2);
    close("catalog fit @50 Oe", get("fit 'catalog'").model, 50.84);
    close("core loss 140 G / 100 kHz", get("Core loss").model, 83.0);
    close("Rdc 102 turns AWG20", get("102 turns").model, 0.1254);
    let t = get("1.88 W");
    assert!((t.model - 40.0).abs() < 0.5, "thermal model {}", t.model);
}

#[test]
fn winding_reference() {
    let d = design(2, 26, None);
    let w = d.winding();
    assert_eq!(w.passes, 52);
    // Datasheet: 0.8 mm (AWG20) full winding = 102 turns, single layer = 39 turns.
    close("table full", w.table_full_winding.unwrap(), 102.0);
    close("table single", w.table_single_layer.unwrap(), 39.0);
}

#[test]
fn envelope_tps_definition() {
    let d = design(2, 26, None);
    let c = Converter::default();
    let e = envelope(&d, &c, &SolveOptions::default(), &Grid::default());
    let buck = e.buck.unwrap();
    let boost = e.boost.unwrap();
    close("buck IL max", buck.il_max.value, 2.0);
    close("boost IL max", boost.il_max.value, 60.0 / (0.9 * 10.0));
    // Point K in boost grows with Vin at Vout = 30 V (IL shrinks faster than dI).
    assert!(boost.k_point_max.vin > 16.0, "{:?}", boost.k_point_max);
    // Absolute peak current is largest at Vin min.
    assert!(boost.ipk_max.vin < 10.01, "{:?}", boost.ipk_max);
}

#[test]
fn k_limit_uses_mode_k_not_point_k() {
    // TPS55289: the ripple limit is checked with dI_max / IL_max of the mode over the whole
    // Vin-Vout range. The point K = dI / IL is information only and must not decide pass / fail.
    let d = design(2, 26, None);
    let c = Converter::default();
    let grid = Grid::default();
    let custom = OperatingPoint { vin: 16.0, vout: 30.0, iout: 2.0 };
    let l = toroid_core::analysis::losses(&d, &c, &SolveOptions::default(), &grid, &custom);
    let boost = l.envelope.boost.as_ref().unwrap();
    let chk = l.checks.iter().find(|x| x.id == "k_boost").unwrap();
    close("check value = mode K", chk.value, boost.k_mode);
    close("mode K = dI_max / IL_max", boost.k_mode, boost.di_max.value / boost.il_max.value);
    assert!(chk.pass, "mode K {} should pass limit {}", boost.k_mode, c.k_boost_max);
    // At high Vin the point K is larger than the mode K, yet the check passes.
    assert!(boost.k_point_max.value > boost.k_mode, "{:?} vs {}", boost.k_point_max, boost.k_mode);
    let buck = l.checks.iter().find(|x| x.id == "k_buck").unwrap();
    close("buck check value = mode K", buck.value, l.envelope.buck.as_ref().unwrap().k_mode);
}

#[test]
fn api_roundtrip() {
    let d = design(2, 26, None);
    let req = serde_json::json!({
        "cmd": "solve",
        "args": { "design": d, "converter": Converter::default(), "op": boost() }
    });
    let out: serde_json::Value = serde_json::from_str(&toroid_core::api::handle_json(&req.to_string())).unwrap();
    let k = out["ok"]["k"].as_f64().unwrap();
    close("api K", k, 0.387);
}

#[test]
fn catalog_library() {
    let lib = Library::builtin();
    assert!(lib.errors.is_empty(), "{:?}", lib.errors);
    assert_eq!(lib.materials.len(), 12);
    assert!(lib.cores.len() >= 377, "{} cores", lib.cores.len());
    // The T90-26 datasheet file replaces the family entry (MLT 3.70 instead of 3.64).
    let t90 = lib.cores.iter().find(|c| c.id == "T90-26").unwrap();
    assert!((t90.mlt_cm - 3.70).abs() < 1e-9);
    let t106 = lib.cores.iter().find(|c| c.id == "T106-52").unwrap();
    assert_eq!(t106.material, "52");
    close("T106-52 AL", t106.al_nh, 95.0);
    let t50 = lib.cores.iter().find(|c| c.id == "T50-8B/90").unwrap();
    assert_eq!(t50.material, "8");
    // Every part references a known material and has le*Ae close to Ve.
    for c in &lib.cores {
        assert!(lib.materials.iter().any(|m| m.id == c.material), "{}", c.id);
        let r = c.le_cm * c.ae_cm2 / c.ve_cm3;
        assert!((r - 1.0).abs() < 0.05, "{} le*Ae/Ve = {r}", c.id);
    }
}

#[test]
fn catalog_material_checks() {
    // Curve fits reproduce the catalog comparison table (p.1) within rounding.
    let lib = Library::builtin();
    for m in &lib.materials {
        for chk in &m.core_loss_checks {
            let v = m.core_loss.density_mw_cm3(chk.bpk_g, chk.f_hz);
            let rel = (v - chk.nominal_mw_cm3) / chk.nominal_mw_cm3;
            assert!(rel.abs() < 0.03, "mix -{} loss {v:.1} vs {}", m.id, chk.nominal_mw_cm3);
        }
        if m.id != "26" {
            let chk = m.dc_bias_check.as_ref().unwrap();
            let v = m.dc_bias[0].model.mu_pct(chk.h_oe);
            assert!((v - chk.nominal_pct).abs() < 1.0, "mix -{} %mu {v:.2} vs {}", m.id, chk.nominal_pct);
        }
    }
}

#[test]
fn topology_regions() {
    use toroid_core::converter::Topology;
    let d = design(2, 26, None);
    let mut c = Converter::default();
    c.topology = Topology::Buck;
    let s = solve(&d, &c, &boost(), &SolveOptions::default());
    assert!(!s.valid);
    let s = solve(&d, &c, &buck(), &SolveOptions::default());
    assert!(s.valid);
    close("buck-only K", s.k, 0.5);
    c.topology = Topology::Boost;
    assert!(!solve(&d, &c, &buck(), &SolveOptions::default()).valid);
    let e = envelope(&d, &c, &SolveOptions::default(), &Grid::default());
    assert!(e.buck.is_none() && e.boost.is_some());
}

#[test]
fn core_finder_t90() {
    use toroid_core::finder::{find_cores, FinderSpec};
    let lib = Library::builtin();
    let base = design(1, 1, None);
    let cores: Vec<_> = lib.cores.iter().filter(|c| c.id == "T90-26").cloned().collect();
    let spec = FinderSpec {
        stacks: vec![1, 2],
        n_max: 120,
        max_od_mm: None,
        max_ht_mm: None,
        grid: Grid { n_vin: 10, n_vout: 16 },
    };
    let rows = find_cores(&base, &cores, &lib.materials, &Converter::default(), &SolveOptions::default(), &spec);
    assert_eq!(rows.len(), 2);
    eprintln!("single N={} K {:.4}/{:.4}; stack N={} K {:.4}/{:.4}",
        rows[0].turns, rows[0].k_buck, rows[0].k_boost, rows[1].turns, rows[1].k_buck, rows[1].k_boost);
    // Report: 44 turns on a single core, 26 turns on the 2-core stack.
    assert!((42..=44).contains(&rows[0].turns), "{}", rows[0].turns);
    assert_eq!(rows[1].turns, 26);
}

#[test]
fn identical_curves_do_not_cross() {
    let a = design(2, 26, None);
    let b = design(2, 26, None);
    let r = li_curves(&[a, b], 12.0, 241);
    assert!(r.crossings.is_empty(), "{:?}", r.crossings.len());
}
