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
        cu_temp_auto: false,
        ac_loss: false,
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
fn winding_layout_matches_winding() {
    // 2xT90-26, 26 turns of 2 x 0.8 mm (0.86 mm overall): 52 passes on a 13.46 mm coated ID.
    let d = design(2, 26, None);
    let w = d.winding();
    let l = d.winding_layout();
    assert_eq!(l.passes, 52);
    assert_eq!(l.layers[0].capacity, w.inner_capacity, "layer 1 must equal the single-layer capacity");
    assert_eq!(l.layers[0].capacity, 46);
    assert_eq!(l.layers.len(), 2);
    assert_eq!(l.layers[0].used + l.layers[1].used, 52);
    assert_eq!(l.layers[1].capacity, 39);
    assert!(l.fits_inside);
    close("hole", l.hole_mm, 13.46 - 4.0 * 0.86);
    assert_eq!(l.within_full_winding, Some(true));
    close("stack height", l.stack_ht_mm, 2.0 * 9.53);
}

#[test]
fn waveform_matches_solution() {
    let d = design(2, 26, None);
    let c = Converter::default();
    for op in [buck(), boost(), OperatingPoint { vin: 12.0, vout: 24.0, iout: 2.0 }] {
        let w = toroid_core::waveform::waveform(&d, &c, &op, &SolveOptions::default(), 2);
        let s = &w.solution;
        assert!(w.valid);
        // Vertices: valley, peak per period plus the closing valley.
        assert_eq!(w.i_a.len(), 5);
        close("peak", w.i_a[1], s.ipk);
        close("valley", w.i_a[0], s.ivalley);
        close("ripple", w.i_a[1] - w.i_a[0], s.di);
        close("average", (w.i_a[0] + w.i_a[1]) / 2.0, s.il);
        close("ton", w.ton_us, s.duty * 20.0);
        // Volt-second balance of the ideal waveform.
        let bal = w.v_on * w.ton_us + w.v_off * (w.period_us - w.ton_us);
        assert!(bal.abs() < 1e-9 * w.period_us * w.v_on.abs().max(1.0), "volt-seconds {bal}");
        // dI = v_on * ton / L.
        close("dI from v_on", w.v_on * w.ton_us / s.l_uh, s.di);
        // Bias excursion: L falls with current.
        close("L at peak", w.peak.l_uh, s.l_uh);
        assert!(w.valley.l_uh >= w.avg.l_uh && w.avg.l_uh >= w.peak.l_uh);
    }
    // Outside the topology: no vertices.
    let buck_only = Converter { topology: toroid_core::converter::Topology::Buck, ..Converter::default() };
    let w = toroid_core::waveform::waveform(&d, &buck_only, &boost(), &SolveOptions::default(), 2);
    assert!(!w.valid && w.t_us.is_empty());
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

    // The drawing and waveform commands answer through the same JSON interface.
    let req = serde_json::json!({ "cmd": "winding_layout", "args": { "design": d } });
    let out: serde_json::Value = serde_json::from_str(&toroid_core::api::handle_json(&req.to_string())).unwrap();
    assert_eq!(out["ok"]["layers"].as_array().unwrap().len(), 2);
    let req = serde_json::json!({
        "cmd": "waveform",
        "args": { "design": d, "converter": Converter::default(), "op": boost(), "periods": 3 }
    });
    let out: serde_json::Value = serde_json::from_str(&toroid_core::api::handle_json(&req.to_string())).unwrap();
    assert_eq!(out["ok"]["periods"].as_u64(), Some(3));
    assert_eq!(out["ok"]["i_a"].as_array().unwrap().len(), 7);
    close("api waveform K", out["ok"]["solution"]["k"].as_f64().unwrap(), 0.387);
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

/// One core of the built-in library with its own material.
fn on_core(id: &str, turns: u32, wire: Wire) -> Design {
    let lib = Library::builtin();
    let core = lib.cores.iter().find(|c| c.id == id).unwrap().clone();
    let material = lib.materials.iter().find(|m| m.id == core.material).unwrap().clone();
    Design { core, material, stack: 1, wire, ..design(1, turns, None) }
}

#[test]
fn waveform_edge_cases() {
    use toroid_core::converter::Topology;
    use toroid_core::waveform::waveform;
    use toroid_core::Seed;
    let d = design(2, 26, None);
    let c = Converter::default();

    // First-step method: Ipk is only assumed to evaluate L. The triangle still has the average
    // IL and the ripple dI of the solution, so its peak is IL + dI/2.
    for seed in [Seed::TargetK, Seed::L0] {
        let opts = SolveOptions { seed, ..SolveOptions::first_step() };
        for op in [buck(), boost()] {
            let w = waveform(&d, &c, &op, &opts, 2);
            let s = &w.solution;
            assert!(w.valid);
            assert_eq!(w.i_a.len(), 5);
            close("first-step ripple", w.i_a[1] - w.i_a[0], s.di);
            close("first-step average", (w.i_a[0] + w.i_a[1]) / 2.0, s.il);
            close("first-step peak", w.ipk, s.il + s.di / 2.0);
            assert_eq!(w.i_a[1], w.ipk);
            assert_eq!(w.peak.i_a, w.ipk);
            close("dI from v_on", w.v_on * w.ton_us / s.l_uh, s.di);
        }
    }

    // Vin = Vout: buck at D = 1, no off-time and no ripple. Only the on level (0 V) is drawn,
    // no zero-length step down to the off level at the period ends.
    let w = waveform(&d, &c, &OperatingPoint { vin: 12.0, vout: 12.0, iout: 2.0 }, &SolveOptions::default(), 2);
    assert!(w.valid);
    assert_eq!(w.duty, 1.0);
    assert_eq!(w.tv_us.len(), 4);
    assert!(w.v_v.iter().all(|&v| v == w.v_on && v == 0.0), "{:?}", w.v_v);
    assert!(w.i_a.iter().all(|&i| (i - w.il).abs() < 1e-12), "{:?}", w.i_a);
    // Both levels present otherwise: two vertices per level, two levels per period.
    let w = waveform(&d, &c, &buck(), &SolveOptions::default(), 3);
    assert_eq!(w.tv_us.len(), 12);
    assert!(w.tv_us.windows(2).all(|p| p[1] >= p[0]));

    // Periods are kept between 1 and 10.
    assert_eq!(waveform(&d, &c, &buck(), &SolveOptions::default(), 0).i_a.len(), 3);
    let w = waveform(&d, &c, &buck(), &SolveOptions::default(), 1000);
    assert_eq!((w.periods, w.i_a.len(), w.tv_us.len()), (10, 21, 40));

    // No finite ripple: no switching frequency, or no turns (L = 0). No vertices, so no null
    // values in the JSON.
    for fsw in [0.0, -1.0] {
        let w = waveform(&d, &Converter { fsw_hz: fsw, ..Converter::default() }, &buck(), &SolveOptions::default(), 2);
        assert!(w.t_us.is_empty() && w.i_a.is_empty() && w.tv_us.is_empty() && w.v_v.is_empty());
    }
    let w = waveform(&design(2, 0, None), &c, &buck(), &SolveOptions::default(), 2);
    assert!(w.t_us.is_empty() && w.i_a.is_empty() && w.tv_us.is_empty());
    let json = serde_json::to_value(&w).unwrap();
    assert_eq!(json["i_a"].as_array().map(|a| a.len()), Some(0));

    // Boost-only converter: boost points draw, buck points do not.
    let boost_only = Converter { topology: Topology::Boost, ..Converter::default() };
    let w = waveform(&d, &boost_only, &boost(), &SolveOptions::default(), 2);
    assert!(w.valid && w.i_a.len() == 5);
    let w = waveform(&d, &boost_only, &buck(), &SolveOptions::default(), 2);
    assert!(!w.valid && w.t_us.is_empty() && w.tv_us.is_empty());
}

#[test]
fn winding_layout_edge_cases() {
    // Layer k sits at r = (ID - o)/2 - (k - 1) o and holds floor(2 pi r / o) conductors.
    let l = design(1, 60, None).winding_layout();
    assert!(l.layers.len() >= 2);
    for (k, layer) in l.layers.iter().enumerate() {
        let r = (l.id_wind_mm - l.overall_mm) / 2.0 - k as f64 * l.overall_mm;
        close("layer radius", layer.radius_mm, r);
        assert_eq!(layer.capacity, (2.0 * std::f64::consts::PI * r / l.overall_mm).floor() as u32);
    }

    // Overfull: 120 turns of 1.0 mm on a T50-26 do not fit. Every layer is full and the hole
    // left is too small for one more layer.
    let l = on_core("T50-26", 120, Wire { diameter_mm: 1.0, strands: 1, build_mm: 0.06 }).winding_layout();
    assert!(!l.fits_inside);
    assert!(!l.layers.is_empty() && l.layers.len() < 200);
    assert!(l.layers.iter().map(|x| x.used).sum::<u32>() < l.passes);
    assert!(l.layers.iter().all(|x| x.used == x.capacity));
    assert!(l.hole_mm < 2.0 * l.overall_mm, "hole {} mm", l.hole_mm);

    // No conductor size (zero or negative diameter, no build): nothing placed, hole open.
    for dia in [0.0, -1.0] {
        let l = on_core("T50-26", 10, Wire { diameter_mm: dia, strands: 1, build_mm: 0.0 }).winding_layout();
        assert!(l.layers.is_empty() && !l.fits_inside);
        assert_eq!(l.hole_mm, l.id_wind_mm);
    }

    // No turns: nothing to place, so it fits and the hole is the full winding diameter.
    let l = design(1, 0, None).winding_layout();
    assert!(l.layers.is_empty() && l.fits_inside && l.passes == 0);
    assert_eq!(l.hole_mm, l.id_wind_mm);

    // Stack 0 counts as one core.
    let l = design(0, 26, None).winding_layout();
    assert_eq!(l.stack, 1);
    assert_eq!(l.stack_ht_mm, l.ht_mm);

    // Huge N: 2^31 turns x 2 strands saturates instead of wrapping to 0 passes that "fit".
    let l = design(1, 1 << 31, None).winding_layout();
    assert_eq!(l.passes, u32::MAX);
    assert!(!l.fits_inside);
    assert_eq!(l.within_full_winding, Some(false));
}

#[test]
fn api_shapes_and_limits() {
    let call = |req: serde_json::Value| -> serde_json::Value {
        serde_json::from_str(&toroid_core::api::handle_json(&req.to_string())).unwrap()
    };
    let keys = |v: &serde_json::Value| {
        let mut k: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
        k.sort();
        k
    };
    let want = |s: &[&str]| {
        let mut k: Vec<String> = s.iter().map(|x| x.to_string()).collect();
        k.sort();
        k
    };
    let d = design(2, 26, None);
    let conv = Converter::default();

    // Default: two periods. Field names as ui/src/lib/types.ts reads them.
    let out = call(serde_json::json!({ "cmd": "waveform", "args": { "design": d, "converter": conv, "op": buck() } }));
    assert_eq!(out["ok"]["periods"].as_u64(), Some(2));
    assert_eq!(out["ok"]["i_a"].as_array().unwrap().len(), 5);
    assert_eq!(
        keys(&out["ok"]),
        want(&[
            "mode", "valid", "periods", "fsw_hz", "period_us", "duty", "ton_us", "il", "ipk", "ivalley", "di", "l_uh",
            "v_on", "v_off", "t_us", "i_a", "tv_us", "v_v", "valley", "avg", "peak", "solution",
        ])
    );
    for b in ["valley", "avg", "peak"] {
        assert_eq!(keys(&out["ok"][b]), want(&["i_a", "h_oe", "mu_pct", "l_uh"]));
    }
    let out = call(serde_json::json!({ "cmd": "winding_layout", "args": { "design": d } }));
    assert_eq!(
        keys(&out["ok"]),
        want(&[
            "turns", "strands", "passes", "bare_mm", "overall_mm", "od_mm", "id_mm", "ht_mm", "od_coated_max_mm",
            "id_coated_min_mm", "ht_coated_max_mm", "stack", "stack_ht_mm", "id_wind_mm", "layers", "fits_inside",
            "hole_mm", "table_full_winding", "within_full_winding",
        ])
    );
    assert_eq!(keys(&out["ok"]["layers"][0]), want(&["index", "radius_mm", "capacity", "used"]));

    // Grids: a count of 0 still solves one point; an oversized grid is refused instead of run.
    let out = call(serde_json::json!({
        "cmd": "map", "args": { "design": d, "converter": conv, "grid": { "n_vin": 0, "n_vout": 0 } }
    }));
    assert_eq!(out["ok"]["il"].as_array().unwrap().len(), 1);
    let big = [serde_json::json!({ "n_vin": 1_000_000, "n_vout": 1_000_000 }), serde_json::json!({ "n_vin": u64::MAX, "n_vout": 2 })];
    for grid in &big {
        for (cmd, extra) in [
            ("map", serde_json::json!({})),
            ("envelope", serde_json::json!({})),
            ("losses", serde_json::json!({ "op": buck() })),
            ("sweep_turns", serde_json::json!({ "n_min": 20, "n_max": 21 })),
        ] {
            let mut args = serde_json::json!({ "design": d, "converter": conv, "grid": grid });
            args.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            let out = call(serde_json::json!({ "cmd": cmd, "args": args }));
            assert!(out["err"].as_str().unwrap_or("").contains("grid too large"), "{cmd}: {out}");
        }
    }
    let lib = Library::builtin();
    let cores: Vec<_> = lib.cores.iter().filter(|c| c.id == "T90-26").cloned().collect();
    let out = call(serde_json::json!({
        "cmd": "find_cores",
        "args": {
            "design": d, "converter": conv, "cores": cores, "materials": lib.materials,
            "spec": { "stacks": [1], "n_max": 50, "grid": { "n_vin": 1000, "n_vout": 1000 } }
        }
    }));
    assert!(out["err"].as_str().unwrap_or("").contains("grid too large"), "{out}");
}

#[test]
fn every_request_answers() {
    // Boost-only converter with Vout min above Vin max (a normal boost range), and ranges typed
    // the wrong way round. Whatever the engine does with them, each request must answer with a
    // result or an error: a panic would leave a desktop request without an answer.
    use toroid_core::converter::Topology;
    let d = design(2, 26, None);
    let convs = [
        Converter { topology: Topology::Boost, vin_min: 5.0, vin_max: 12.0, vout_min: 15.0, vout_max: 30.0, ..Converter::default() },
        Converter { vin_min: 20.0, vin_max: 10.0, ..Converter::default() },
        Converter { topology: Topology::Buck, vout_min: 8.0, vout_max: 5.0, ..Converter::default() },
    ];
    for conv in &convs {
        for cmd in ["reference_points", "losses", "envelope", "waveform", "solve"] {
            let args = serde_json::json!({ "design": d, "converter": conv, "op": boost() });
            let v: serde_json::Value = toroid_core::api::dispatch(cmd, &args).map_or_else(|e| serde_json::json!({ "err": e }), |v| serde_json::json!({ "ok": v }));
            assert!(v.get("ok").is_some() || v["err"].is_string(), "{cmd}: {v}");
        }
    }
}

#[test]
fn reference_points_never_panic() {
    // f64::clamp panics when its bounds cross. A boost-only FSBB range (Vout min above Vin max),
    // a buck spec above its input and reversed ranges must still give reference points and a
    // full loss summary.
    use toroid_core::analysis::losses;
    use toroid_core::converter::Topology;
    let d = design(2, 26, None);
    let cases = [
        Converter { vin_min: 5.0, vin_max: 10.0, vout_min: 12.0, vout_max: 20.0, ..Converter::default() },
        Converter { topology: Topology::Boost, vin_min: 5.0, vin_max: 12.0, vout_min: 15.0, vout_max: 30.0, ..Converter::default() },
        Converter { topology: Topology::Buck, vin_min: 3.0, vin_max: 5.0, vout_min: 8.0, vout_max: 12.0, ..Converter::default() },
        Converter { vin_min: 20.0, vin_max: 10.0, ..Converter::default() },
        Converter { vout_min: 30.0, vout_max: 5.0, ..Converter::default() },
    ];
    for c in &cases {
        let r = c.reference_points();
        assert!(r.buck_ripple.vout.is_finite() && r.boost_ripple.vin.is_finite(), "{r:?}");
        let l = losses(&d, c, &SolveOptions::default(), &Grid::default(), &boost());
        assert!(l.checks.iter().any(|x| x.id == "j"), "{:?}", l.checks);
    }
    // FSBB Vin 5-10 V, Vout 12-20 V only boosts: the boost checks hold real numbers.
    let l = losses(&d, &cases[0], &SolveOptions::default(), &Grid::default(), &boost());
    assert!(l.envelope.buck.is_none() && l.envelope.boost.is_some());
    let j = l.checks.iter().find(|x| x.id == "j").unwrap();
    assert!(j.value.is_finite() && j.value > 0.0, "{j:?}");
    // Its buck reference point is clamped to Vin = Vout: no buck operation, marked as not running.
    assert!(!l.buck_ripple.valid, "{:?}", l.buck_ripple.op);
    let normal = losses(&d, &Converter::default(), &SolveOptions::default(), &Grid::default(), &boost());
    assert!(normal.buck_ripple.valid);
    // A buck converter whose output is above its input has no operating point: the checks fail
    // and say so instead of naming a NaN voltage.
    let l = losses(&d, &cases[2], &SolveOptions::default(), &Grid::default(), &boost());
    let j = l.checks.iter().find(|x| x.id == "j").unwrap();
    assert!(!j.pass && j.at == "no operating point in the range", "{j:?}");
    assert!(l.checks.iter().all(|x| !x.at.contains("NaN")), "{:?}", l.checks);
}

#[test]
fn j_check_is_envelope_worst_case() {
    // The J check takes the highest RMS current density (DC plus ripple) over the operating area
    // of the topology, like the other checks, and names where it occurs.
    use toroid_core::analysis::losses;
    use toroid_core::converter::Topology;
    let d = design(2, 26, None);
    for topology in [Topology::Fsbb, Topology::Buck, Topology::Boost] {
        let c = Converter { topology, ..Converter::default() };
        let l = losses(&d, &c, &SolveOptions::default(), &Grid::default(), &boost());
        let j = l.checks.iter().find(|x| x.id == "j").unwrap();
        let modes: Vec<_> = [l.envelope.buck.as_ref(), l.envelope.boost.as_ref()].into_iter().flatten().collect();
        let worst = modes.iter().map(|e| e.j_max.value).fold(f64::NEG_INFINITY, f64::max);
        close("J check = envelope worst", j.value, worst);
        let at = modes.iter().map(|e| e.j_max).max_by(|a, b| a.value.total_cmp(&b.value)).unwrap();
        assert_eq!(j.at, format!("Vin {:.2} V, Vout {:.2} V", at.vin, at.vout), "{topology:?}");
        // Never below the old single-point value when that point is inside the topology.
        let bc = &l.boost_current;
        if bc.valid && (bc.op.vin - bc.op.vout).abs() > 1e-9 {
            assert!(j.value >= bc.j_a_mm2 * (1.0 - 1e-12), "{topology:?}: {} < {}", j.value, bc.j_a_mm2);
        }
        // Each envelope J is the largest J of its mode's points.
        for e in &modes {
            assert!(e.j_max.value >= e.il_max.value / d.winding().area_mm2 * (1.0 - 1e-12), "{topology:?}");
        }
    }
}

fn t106_n40() -> Design {
    let mut d = on_core("T106-26", 40, Wire { diameter_mm: 0.8, strands: 2, build_mm: 0.06 });
    d.cu_temp_auto = false;
    d
}

#[test]
fn copper_temperature_follows_the_rise() {
    // T106-26, N 40, 2 x 0.8 mm at 10 -> 30 V, 2 A. Copper fixed at 20 C (0.1.0 report): Rdc
    // 30.80 mOhm, rise 30.40 C. Copper at ambient + rise, ambient 25 C: T = 25 + rise(T) gives
    // 58.18 C, Rdc 35.42 mOhm and a rise of 33.18 C; at 45 C ambient the rise is 34.73 C.
    let d = t106_n40();
    let c = Converter::default();
    let fixed = conv(&d, boost());
    assert_eq!(fixed.cu_temp_c, 20.0);
    close("Rdc 20 C", fixed.rdc_ohm, 0.030801);
    close("dT copper 20 C", fixed.dt_c, 30.40);
    close("core temperature", fixed.t_core_c, c.t_amb_c + fixed.dt_c);
    let auto = Design { cu_temp_auto: true, ..d.clone() };
    let s = conv(&auto, boost());
    close("dT coupled", s.dt_c, 33.18);
    close("Rdc coupled", s.rdc_ohm, 0.035423);
    assert!((s.cu_temp_c - (c.t_amb_c + s.dt_c)).abs() < 2e-3, "{} vs 25 + {}", s.cu_temp_c, s.dt_c);
    close("core = copper temperature", s.t_core_c, s.cu_temp_c);
    let hot = solve(&auto, &Converter { t_amb_c: 45.0, ..c.clone() }, &boost(), &SolveOptions::default());
    close("dT coupled at 45 C", hot.dt_c, 34.73);
    // The fixed setting ignores the ambient for Rdc; the winding reports where its Rdc is taken.
    // With the copper following the rise, the copper field is not used: the winding Rdc stays at
    // 20 C and the points do not change.
    let auto100 = Design { cu_temp_auto: true, cu_temp_c: 100.0, ..d.clone() };
    let w = auto100.winding();
    assert_eq!(w.rdc_temp_c, 20.0);
    assert_eq!(w.rdc_ohm, w.rdc_at(20.0));
    assert_eq!(conv(&auto100, boost()).dt_c, s.dt_c);
    assert_eq!(Design { cu_temp_c: 100.0, ..d.clone() }.winding().rdc_temp_c, 100.0);
}

#[test]
fn files_without_the_new_fields_still_load() {
    // Projects and requests of 0.1.x have no ambient and no copper-temperature mode.
    let mut v = serde_json::to_value(Converter::default()).unwrap();
    v.as_object_mut().unwrap().remove("t_amb_c");
    let c: Converter = serde_json::from_value(v).unwrap();
    assert_eq!(c.t_amb_c, 25.0);
    let mut v = serde_json::to_value(t106_n40()).unwrap();
    v.as_object_mut().unwrap().remove("cu_temp_auto");
    let d: Design = serde_json::from_value(v).unwrap();
    assert!(!d.cu_temp_auto);
    // A user material file of 0.1.x: no aging threshold, no aging source, no catalog check point.
    let lib = Library::builtin();
    let mut m = serde_json::to_value(lib.materials.iter().find(|m| m.id == "26").unwrap()).unwrap();
    {
        let o = m.as_object_mut().unwrap();
        o.remove("dc_bias_check_catalog");
        o.insert("id".into(), "old-26".into());
        let th = o.get_mut("thermal").unwrap().as_object_mut().unwrap();
        assert!(th.remove("aging_c").is_some() && th.remove("aging_source").is_some());
    }
    let mut lib = Library::builtin_files();
    let before = lib.errors.clone();
    lib.add_material_json(&m.to_string(), "user");
    assert_eq!(lib.errors, before);
    let old = lib.materials.iter().find(|x| x.id == "old-26").expect("the 0.1.x material loads");
    assert!(old.thermal.aging_c.is_none() && old.thermal.aging_source.is_empty() && old.dc_bias_check_catalog.is_none());
}

#[test]
fn catalog_parts_take_the_material_al_tolerance() {
    // The catalog gives the AL tolerance per material (printed p.4): +-10 %, mix -2 +-5 %.
    let lib = Library::builtin();
    let tol = |id: &str| lib.cores.iter().find(|c| c.id == id).unwrap().al_tol_pct;
    assert_eq!(tol("T50-26"), 10.0);
    assert_eq!(tol("T50-2"), 5.0);
    assert_eq!(tol("T90-26"), 10.0);
    assert!(lib.cores.iter().all(|c| c.al_tol_pct > 0.0));
    // A user part without a tolerance of its own, added before `finish`, gets its material's.
    let mut lib = Library::builtin_files();
    let mut c = lib.cores.iter().find(|c| c.id == "T50-2").unwrap().clone();
    c.id = "USER-T50-2".into();
    c.al_tol_pct = 0.0;
    lib.add_core_json(&serde_json::to_string(&c).unwrap(), "user");
    lib.finish();
    assert_eq!(lib.cores.iter().find(|c| c.id == "USER-T50-2").unwrap().al_tol_pct, 5.0);
}

#[test]
fn aging_and_core_loss_notes() {
    // Catalog printed p.3: evaluate thermal aging at or above 75 C; avoid designs whose core loss
    // exceeds the copper loss, as aging raises the eddy-current loss. Both are information with a
    // note: the core temperature at the hottest point, the loss ratio where the core ages.
    use toroid_core::analysis::{losses, LossSummary};
    let get = |l: &LossSummary, id: &str| l.checks.iter().find(|x| x.id == id).unwrap_or_else(|| panic!("{id}")).clone();
    let d = Design { cu_temp_auto: true, ..t106_n40() };
    let c = Converter::default();
    let l = losses(&d, &c, &SolveOptions::default(), &Grid::default(), &boost());
    let t = get(&l, "t_core");
    assert!(t.rule == "info" && t.pass && t.limit == 75.0, "{t:?}");
    close("core temperature = ambient + worst rise", t.value, c.t_amb_c + get(&l, "dt").value);
    assert!(t.value < 75.0 && t.note.is_empty(), "{t:?}");
    // No point reaches 75 C: the ratio at the hottest point (VERIFICATION note 9: 0.309).
    let r = get(&l, "core_cu");
    close("core / copper at the hottest point", r.value, 0.309);
    assert!(r.at.starts_with(&t.at) && r.at.contains("hottest point") && r.note.is_empty(), "{r:?}");
    // 45 C ambient: the core passes 75 C; the ratio is the highest of the points at 75 C or more.
    let l = losses(&d, &Converter { t_amb_c: 45.0, ..c.clone() }, &SolveOptions::default(), &Grid::default(), &boost());
    let t = get(&l, "t_core");
    assert!(t.value >= 75.0 && t.pass && t.note.contains("aging") && t.note.contains("p.3"), "{t:?}");
    let r = get(&l, "core_cu");
    assert!(!r.at.contains("hottest point") && r.pass, "{r:?}");
    assert_eq!(r.note.is_empty(), r.value <= 1.0, "{r:?}");
    // At 0.5 A the copper loss falls with the square of the current while the core loss stays; the
    // core stays cool, so the note says the threshold is not reached.
    let l = losses(&d, &Converter { iout_max: 0.5, ..c.clone() }, &SolveOptions::default(), &Grid::default(), &boost());
    let r = get(&l, "core_cu");
    assert!(r.value > 1.0 && r.pass && r.note.contains("core loss") && r.note.contains("below 75"), "{r:?}");
    // 2 x T90-26, N 26 at 50 C ambient: the hottest point (boost, highest current) is dominated by
    // copper loss, but points at 75 C or more are dominated by core loss. The row looks there.
    let d = Design { cu_temp_auto: true, ..design(2, 26, None) };
    let l = losses(&d, &Converter { t_amb_c: 50.0, ..c.clone() }, &SolveOptions::default(), &Grid::default(), &boost());
    let t = get(&l, "t_core");
    let r = get(&l, "core_cu");
    assert!(t.value >= 75.0 && r.value > 1.0 && !r.at.starts_with(&t.at), "{t:?} {r:?}");
    assert!(r.note.contains("thermal runaway") && r.note.contains("p.3"), "{r:?}");
}

#[test]
fn boost_reference_points_need_boost_operation() {
    // A range without boost operation leaves the boost reference points at Vin >= Vout: a buck
    // converter runs them as buck points, FSBB as a buck point with zero ripple at Vin = Vout. They
    // are not running boost points, so the sweep and the loss summary give no boost K there.
    use toroid_core::analysis::{losses, sweep_turns};
    use toroid_core::converter::Topology;
    let d = Design { cu_temp_auto: true, ..design(2, 26, None) };
    let cases = [
        Converter { topology: Topology::Buck, vin_min: 20.0, vin_max: 30.0, vout_min: 5.0, vout_max: 12.0, ..Converter::default() },
        Converter { vin_min: 12.0, vin_max: 30.0, vout_min: 5.0, vout_max: 12.0, ..Converter::default() },
    ];
    for c in &cases {
        let row = &sweep_turns(&d, c, &SolveOptions::default(), &Grid::default(), 26, 26)[0];
        assert!(row.k_boost_ref.is_nan() && row.k_boost_ripple_ref.is_nan(), "{row:?}");
        assert!(row.k_buck_ref > 0.0, "{row:?}");
        let l = losses(&d, c, &SolveOptions::default(), &Grid::default(), &buck());
        assert!(!l.boost_current.valid && !l.boost_ripple.valid, "{:?}", l.boost_current.op);
        assert!(l.buck_ripple.valid);
    }
    // The default FSBB range boosts: its boost reference points run.
    let row = &sweep_turns(&d, &Converter::default(), &SolveOptions::default(), &Grid::default(), 26, 26)[0];
    assert!(row.k_boost_ref > 0.0 && row.k_boost_ripple_ref > 0.0, "{row:?}");
}

#[test]
fn unsettled_copper_temperature_fails_the_rise_check() {
    // T20-26, 60 turns of 0.2 mm at the default converter: the copper iteration has not settled
    // after 100 steps (the rise is of the order of 1e11 C). The point has no steady state in the
    // model: infinite rise, so the rise check fails without a number.
    use toroid_core::analysis::losses;
    let d = Design { cu_temp_auto: true, ..on_core("T20-26", 60, Wire { diameter_mm: 0.2, strands: 1, build_mm: 0.04 }) };
    let s = solve(&d, &Converter::default(), &boost(), &SolveOptions::default());
    assert!(s.dt_c == f64::INFINITY && s.cu_temp_c == f64::INFINITY && s.t_core_c == f64::INFINITY, "{} {}", s.dt_c, s.cu_temp_c);
    let l = losses(&d, &Converter::default(), &SolveOptions::default(), &Grid::default(), &boost());
    let dt = l.checks.iter().find(|x| x.id == "dt").unwrap();
    assert!(!dt.pass && dt.value == f64::INFINITY && dt.at.starts_with("Vin") && dt.note.contains("no finite steady value"), "{dt:?}");
    // No thermal information rows without a finite rise.
    assert!(l.checks.iter().all(|x| x.id != "t_core" && x.id != "core_cu"), "{:?}", l.checks);
    // The same design with the copper at a fixed temperature has a finite (failing) rise.
    let fixed = solve(&Design { cu_temp_auto: false, ..d.clone() }, &Converter::default(), &boost(), &SolveOptions::default());
    assert!(fixed.dt_c.is_finite() && fixed.dt_c > 40.0, "{}", fixed.dt_c);
}

#[test]
fn large_rises_settle_and_runaways_do_not() {
    // The step limit stops only points without a steady state. 2 x T90-26, 26 turns of
    // 2 x 0.12 mm, copper at ambient + rise, boost 10 -> 30 V: the rise settles near 9700 C, far
    // outside the model's range but a fixed point (some 80 steps), so it stays finite.
    let c = Converter::default();
    let thin = Design { cu_temp_auto: true, wire: Wire { diameter_mm: 0.12, strands: 2, build_mm: 0.02 }, ..design(2, 26, None) };
    let s = solve(&thin, &c, &boost(), &SolveOptions::default());
    assert!(s.dt_c.is_finite() && s.dt_c > 5000.0, "{}", s.dt_c);
    assert!((s.cu_temp_c - (c.t_amb_c + s.dt_c)).abs() < 2e-3, "{} vs {} + {}", s.cu_temp_c, c.t_amb_c, s.dt_c);
    // A rise exponent above 1 (a user material) runs away until the iteration overflows. No
    // steady state: infinite copper temperature, Rdc, copper loss and rise, not the last step.
    let mut hot = Design { cu_temp_auto: true, ..design(2, 26, None) };
    hot.material.thermal.exponent = 1.5;
    let s = solve(&hot, &c, &boost(), &SolveOptions::default());
    for (name, v) in [("T copper", s.cu_temp_c), ("Rdc", s.rdc_ohm), ("P copper", s.p_cu_mw), ("rise", s.dt_c), ("T core", s.t_core_c)] {
        assert_eq!(v, f64::INFINITY, "{name}");
    }
    // No copper area: no finite rise and no copper temperature. A fixed copper temperature stays
    // the input.
    let bare = Design { cu_temp_auto: true, wire: Wire { diameter_mm: 0.0, strands: 1, build_mm: 0.0 }, ..design(2, 26, None) };
    let s = solve(&bare, &c, &boost(), &SolveOptions::default());
    assert!(s.cu_temp_c == f64::INFINITY && s.dt_c == f64::INFINITY, "{} {}", s.cu_temp_c, s.dt_c);
    let s = solve(&Design { cu_temp_auto: false, ..bare }, &c, &boost(), &SolveOptions::default());
    assert!(s.cu_temp_c == 20.0 && s.dt_c == f64::INFINITY, "{} {}", s.cu_temp_c, s.dt_c);
}

#[test]
fn inner_fit_counts_layers_like_the_layout() {
    // T106-26, 89 turns of 1 x 0.8 mm: 47 + 41 + 1 passes, 3 layers (the inner layers hold fewer).
    use toroid_core::analysis::losses;
    let d = on_core("T106-26", 89, Wire { diameter_mm: 0.8, strands: 1, build_mm: 0.06 });
    let lay = d.winding_layout();
    let used: Vec<u32> = lay.layers.iter().map(|l| l.used).collect();
    assert_eq!(used, vec![47, 41, 1]);
    let l = losses(&d, &Converter::default(), &SolveOptions::default(), &Grid::default(), &boost());
    let f = l.checks.iter().find(|x| x.id == "fit_inner").unwrap();
    assert!(f.at.ends_with(", 3 layers"), "{}", f.at);

    // The single-layer capacity is layer 1 of the layout on every part, 0 when no layer fits.
    let lib = Library::builtin();
    let wound = |id: &str, turns: u32, dia: f64| {
        let core = lib.cores.iter().find(|c| c.id == id).unwrap().clone();
        let material = lib.materials.iter().find(|m| m.id == core.material).unwrap().clone();
        Design { core, material, stack: 1, turns, wire: Wire { diameter_mm: dia, strands: 2, build_mm: 0.06 }, ..design(1, turns, None) }
    };
    for core in &lib.cores {
        for dia in [0.3, 0.8, 1.0, 1.6] {
            let d = wound(&core.id, 40, dia);
            let first = d.winding_layout().layers.first().map(|l| l.capacity).unwrap_or(0);
            assert_eq!(d.winding().inner_capacity, first, "{} {dia} mm", core.id);
        }
    }
    let fit = |d: &Design| {
        let l = losses(d, &Converter::default(), &SolveOptions::default(), &Grid::default(), &boost());
        l.checks.into_iter().find(|x| x.id == "fit_inner").unwrap()
    };
    // A hole narrower than two overall diameters holds no layer: T14-26A (coated ID 1.448 mm)
    // with 2 x 0.8 mm (o 0.86 mm).
    let f = fit(&wound("T14-26A", 26, 0.8));
    assert!(f.limit == 0.0 && f.at.ends_with("no room on the inner circumference"), "{f:?}");
    // One layer, then the hole closes: one layer, not "1 layers".
    let one = lib
        .cores
        .iter()
        .map(|c| wound(&c.id, 40, 0.8))
        .find(|d| {
            let lay = d.winding_layout();
            lay.layers.len() == 1 && !lay.fits_inside
        })
        .expect("a part with room for one layer");
    let f = fit(&one);
    assert!(f.at.ends_with("the hole fills after 1 layer"), "{}: {}", one.core.id, f.at);
}

#[test]
fn ac_losses_of_the_ripple() {
    use toroid_core::design::{dowell, rac_ratio};
    // Dowell: series for thin layers, 1 + (5 p^2 - 1)/45 xi^4; skin limit xi for one thick layer.
    for p in [1.0, 2.0, 4.0] {
        close("thin", dowell(0.3, p), 1.0 + (5.0 * p * p - 1.0) / 45.0 * 0.3f64.powi(4));
    }
    assert!((dowell(12.0, 1.0) / 12.0 - 1.0).abs() < 1e-6 && dowell(1e4, 3.0).is_finite());

    let d = design(2, 26, None);
    let ac = Design { ac_loss: true, ..d.clone() };
    let c = Converter::default();
    let (a, b) = (solve(&d, &c, &boost(), &SolveOptions::default()), solve(&ac, &c, &boost(), &SolveOptions::default()));
    assert_eq!(a.rac_rdc, 1.0);
    assert!(b.rac_rdc > 1.5 && b.rac_rdc < 6.0, "{}", b.rac_rdc);
    close("copper", b.p_cu_mw, (b.il * b.il + b.di * b.di / 12.0 * b.rac_rdc) * b.rdc_ohm * 1e3);
    assert_eq!(b.rac_rdc, rac_ratio(&ac, &ac.winding(), c.fsw_hz, b.cu_temp_c));
    // The inductance side does not change.
    assert_eq!((a.l_uh, a.di, a.bpk_g), (b.l_uh, b.di, b.bpk_g));

    // Eddy term by integration of (dB/dt)^2 over a sine and a triangle of the same peak.
    let m = &d.material.core_loss;
    let toroid_core::model::CoreLossModel::Micrometals { d: kd, .. } = *m else { panic!() };
    for duty in [0.1, 0.5, 0.667] {
        let tri = duty * (2.0f64 / duty).powi(2) + (1.0 - duty) * (2.0f64 / (1.0 - duty)).powi(2);
        let sine = 2.0 * std::f64::consts::PI.powi(2);
        let eddy = kd * 300.0f64.powi(2) * 5e4f64.powi(2);
        close("triangle", m.density_triangle(300.0, 5e4, duty) - m.density_mw_cm3(300.0, 5e4), eddy * (tri / sine - 1.0));
    }
}
