use super::*;
use crate::library::Library;
use crate::model::CoreShape;
use crate::Wire;

fn dsg(stack: u32, turns: u32) -> Design {
    let lib = Library::builtin();
    let core: CoreShape = lib.cores.iter().find(|c| c.id == "T90-26").unwrap().clone();
    let material = lib.materials.iter().find(|m| m.id == "26").unwrap().clone();
    let v = serde_json::json!({ "material": material, "core": core, "stack": stack, "turns": turns, "bias_fit": "catalog" });
    let mut d: Design = serde_json::from_value(v).unwrap();
    d.wire = Wire { diameter_mm: 0.8, strands: 2, build_mm: 0.06 };
    d
}

fn near(what: &str, got: f64, want: f64, rel: f64) {
    assert!((got - want).abs() <= rel * want.abs(), "{what}: {got:e}, expected {want:e}");
}

const HERE: Pose = Pose { r: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], t: [0.0; 3] };

/// Winding in the local frame, solved panels.
fn core_with(g: &Geo, mu: f64, wire: &[V3]) -> (CoreBem, Panels, Vec<C>) {
    let bem = CoreBem::new(g, mu);
    let mut pan = Panels::new(&bem, &HERE);
    let mut hn = vec![];
    for (i, s) in bem.strips.iter().enumerate() {
        for p in 0..NPHI {
            let f = p as f64 * DPHI;
            let nn = [s.nr * f.cos(), s.nr * f.sin(), s.nz];
            let v = pan.pts[i * NPHI + p].iter().map(|x| dot(nn, h_path(wire, g.o / 2.0, *x))).sum::<f64>() / 4.0;
            hn.push(C::new(v, 0.0));
        }
    }
    let sig = bem.charge(&hn);
    pan.set(&bem, &sig);
    (bem, pan, sig)
}

/// A 1 A loop around a 2xT90 size ring against an independent axisymmetric finite element
/// solution (scikit-fem, second order, mesh refined until the values changed by less than 0.05 %;
/// docs/field_reference.py).
#[test]
fn ring_core_matches_finite_elements() {
    let g = Geo { ri: 6.985e-3, ro: 11.43e-3, h: 19.06e-3, wi: 6.3e-3, wo: 12.1e-3, wz: 10.6e-3, o: 0.2e-3, turns: 1 };
    let pts = [(2e-3, -12e-3), (25e-3, -10e-3), (16e-3, 5e-3), (15e-3, -11e-3)];
    let cases = [
        (1.0, 9.31e-3, 11e-3, [(-3.9468e-7, 3.5075e-6), (-1.1545e-6, 2.7004e-7), (-7.9521e-6, -2.7154e-6), (-1.7425e-6, 1.5567e-6)]),
        (50.0, 9.31e-3, 11e-3, [(1.3892e-7, 3.8290e-6), (-1.9781e-6, 9.5846e-8), (-7.9627e-6, -4.8876e-6), (-4.6958e-6, 2.6572e-6)]),
        (50.0, 12.5e-3, 3e-3, [(8.2561e-7, 2.1201e-5), (-9.0849e-6, -2.2904e-6), (4.2352e-5, -5.0696e-5), (-2.8602e-5, 1.2511e-5)]),
    ];
    let mut worst: f64 = 0.0;
    for (mu, a, z, want) in cases {
        let wire: Vec<V3> = (0..=720).map(|i| cyl(a, i as f64 * PI / 360.0, z)).collect();
        let t0 = std::time::Instant::now();
        let (_, pan, _) = core_with(&g, mu, &wire);
        println!("mu {mu}: core solved in {:?}, {} panels", t0.elapsed(), pan.q.len());
        for ((r, zz), (br, bz)) in pts.iter().zip(want) {
            let x = [*r, 0.0, *zz];
            let (hw, hc) = (h_path(&wire, 1e-4, x), pan.h(x));
            let (gr, gz) = (MU0 * (hw[0] + hc[0].re), MU0 * (hw[2] + hc[2].re));
            let err = (gr - br).hypot(gz - bz) / f64::hypot(br, bz);
            println!("mu {mu} loop r {a} z {z} at {x:?}: error {:.2} %", err * 100.0);
            worst = worst.max(err);
        }
    }
    assert!(worst < 0.02, "worst error {worst}");
}

/// The interface condition is all that is left to satisfy (the curl comes from Biot-Savart, the
/// rest is a gradient): the normal B of a real winding with a gap must be the same on both sides
/// of the core surface, also away from the collocation points.
#[test]
fn normal_flux_is_continuous_for_a_real_winding() {
    let d = dsg(2, 26);
    let g = geo(&d).unwrap();
    let s = FieldSetup { gap_deg: 60.0, ..Default::default() };
    let (wire, _) = path(&g, &s, &HERE);
    let (_, pan, _) = core_with(&g, 50.0, &wire);
    let e = 1.0e-3;
    let (mut num, mut den) = (0.0, 0.0);
    // Gaussian pillbox: net flux through a closed box that straddles the outer surface.
    for k in 0..12 {
        let phi = 0.31 + k as f64 * 0.5;
        let mut net = 0.0;
        let mut gross = 0.0;
        let n = 24;
        let (h, dph) = (6e-3, 0.4);
        let b = |r: f64, f: f64, z: f64| {
            let x = cyl(r, f, z);
            let (hw, hc) = (h_path(&wire, g.o / 2.0, x), pan.h(x));
            let mu = if r < g.ro { 50.0 } else { 1.0 };
            [0, 1, 2].map(|i| MU0 * mu * (hw[i] + hc[i].re))
        };
        let u = |i: usize| (i as f64 + 0.5) / n as f64 - 0.5;
        for i in 0..n {
            for j in 0..n {
                let (f, z) = (phi + dph * u(i), h * u(j));
                let er = [f.cos(), f.sin(), 0.0];
                for (r, sg) in [(g.ro + 2.0 * e, 1.0), (g.ro - e, -1.0)] {
                    let q = dot(b(r, f, z), er) * r * dph * h / (n * n) as f64;
                    net += sg * q;
                    gross += q.abs();
                }
                for (lo, hi) in [(g.ro - e, g.ro), (g.ro, g.ro + 2.0 * e)] {
                    let r = lo + (hi - lo) * (u(i) + 0.5);
                    let da = (hi - lo) / n as f64;
                    for sg in [1.0, -1.0] {
                        let f = phi + sg * dph / 2.0;
                        let q = dot(b(r, f, h * u(j)), [-f.sin(), f.cos(), 0.0]) * da * h / n as f64;
                        net += sg * q;
                        gross += q.abs();
                        let q = b(r, phi + dph * u(j), sg * h / 2.0)[2] * da * r * dph / n as f64;
                        net += sg * q;
                        gross += q.abs();
                    }
                }
            }
        }
        num += net.abs();
        den += gross;
    }
    println!("net / gross flux {:.3} %", num / den * 100.0);
    assert!(num / den < 0.02);
}

/// Flux linkage of the field solution against the catalog AL of two stacked T90-26 (140 nH/N^2).
#[test]
fn field_reproduces_the_catalog_inductance() {
    let d = dsg(2, 26);
    let g = geo(&d).unwrap();
    let mu = d.effective_core().mu_from_al;
    let s = FieldSetup { gap_deg: 30.0, ..Default::default() };
    let (wire, _) = path(&g, &s, &HERE);
    let (_, pan, _) = core_with(&g, mu, &wire);
    let (nr, nz) = (10, 12);
    let mut linkage = 0.0;
    for t in 0..26 {
        let f = g_turn_angle(&s, t, 26);
        for i in 0..nr {
            for j in 0..nz {
                let r = g.ri + (g.ro - g.ri) * (i as f64 + 0.5) / nr as f64;
                let x = cyl(r, f, g.h * ((j as f64 + 0.5) / nz as f64 - 0.5));
                let (hw, hc) = (h_path(&wire, g.o / 2.0, x), pan.h(x));
                let b = MU0 * mu * (-(hw[0] + hc[0].re) * f.sin() + (hw[1] + hc[1].re) * f.cos());
                linkage += b * (g.ro - g.ri) * g.h / (nr * nz) as f64;
            }
        }
    }
    let l = linkage.abs() * 1e6;
    println!("L from the field {l:.1} uH, AL*N^2 {:.1} uH", d.l0_uh());
    // The nominal section (4.445 x 19.06 mm) is 7 % larger than the catalog Ae (rounded edges).
    let ae = (g.ro - g.ri) * g.h * 1e4;
    near("L", l * d.effective_core().ae_cm2 / ae, d.l0_uh(), 0.05);
}

fn g_turn_angle(s: &FieldSetup, t: u32, n: u32) -> f64 {
    let gap = s.gap_deg.to_radians();
    gap / 2.0 + (t as f64 + 0.5) * (2.0 * PI - gap) / n as f64
}

fn j1(x: f64) -> f64 {
    let n = 200;
    (0..n).map(|i| (i as f64 + 0.5) * PI / n as f64).map(|t| (t - x * t.sin()).cos()).sum::<f64>() / n as f64
}

/// Small loop above a large sheet: shielding against the exact solution of an infinite thin sheet.
#[test]
fn sheet_matches_the_infinite_plane() {
    let g = geo(&dsg(1, 10)).unwrap();
    let (a, h) = (8e-3, 6e-3);
    for f in [5e3, 50e3, 500e3] {
        let s = FieldSetup { board_w_mm: 120.0, board_h_mm: 120.0, plane_depth_mm: 0.2, ..Default::default() };
        let sh = Sheet::new(&s, &g, 2.0 * PI * f);
        let c = 60e-3;
        let zl = sh.z + h;
        let wire: Vec<V3> = (0..=360).map(|i| (i as f64).to_radians()).map(|t| [c + a * t.cos(), c + a * t.sin(), zl]).collect();
        let bz: Vec<C> = (0..NG * NG).map(|i| C::new(MU0 * h_path(&wire, 1e-5, sh.node(i))[2], 0.0)).collect();
        let spec = sh.spectrum(&sh.solve(&bz, bz.iter().map(|b| b.norm2()).sum::<f64>().sqrt()));
        let kap = sh.wst * MU0 / 2.0;
        for (r, z) in [(0.0, sh.z + 1e-4), (12e-3, sh.z + 1e-4), (0.0, sh.z + 3e-3), (0.0, sh.z - 4e-3)] {
            // Bz = mu0*a/2 * int k J1(ka) J0(kr) e^(-k(h+dz)) * (-j kap/(k + j kap)) dk.
            let dz = (z - sh.z).abs();
            let mut want = C::ZERO;
            let (n, kmax) = (3000, 6000.0);
            for i in 0..n {
                let k = (i as f64 + 0.5) * kmax / n as f64;
                let j0 = (0..100).map(|q| (k * r * ((q as f64 + 0.5) * PI / 100.0).sin()).cos()).sum::<f64>() / 100.0;
                let amp = MU0 * a / 2.0 * k * j1(k * a) * j0 * (-k * (h + dz)).exp() * kmax / n as f64;
                want += C::new(0.0, -kap).div(C::new(k, kap)).scale(amp);
            }
            let got = sh.field_at(&spec, z, &[[c + r, c]])[0][2];
            let src = MU0 * h_path(&wire, 1e-5, [c + r, c, z])[2];
            let (tot, exact) = (got + C::new(src, 0.0), want + C::new(src, 0.0));
            println!("f {f} r {r} z {z:.4}: total {:.4e} exact {:.4e} source {src:.4e}", tot.abs(), exact.abs());
            // Against the source field on the axis: the field off the axis passes through zero.
            let axis = MU0 * h_path(&wire, 1e-5, [c, c, z])[2].abs();
            assert!((tot - exact).abs() < 0.015 * axis, "{tot:?} {exact:?}");
        }
    }
}

/// A plane lowers the pick-up on the board; an opening below the inductor gives part of it back.
/// The return turn over the face cancels the axial dipole.
#[test]
fn design_measures_have_the_expected_direction() {
    let d = dsg(2, 26);
    let conv = Converter::default();
    let op = OperatingPoint { vin: 10.0, vout: 30.0, iout: 2.0 };
    let base = FieldSetup { plane: false, ..Default::default() };
    let run = |s: FieldSetup| field(&d, &conv, &op, &SolveOptions::default(), &s).unwrap();
    let open = run(base.clone());
    let plane = run(FieldSetup { plane: true, ..base.clone() });
    let cut = run(FieldSetup { plane: true, keepout: true, ..base.clone() });
    let face = run(FieldSetup { return_turn: ReturnTurn::Face, ..base.clone() });
    for (n, r) in [("open", &open), ("plane", &plane), ("cut", &cut), ("face", &face)] {
        println!("{n}: {:?} mu {:.1}", r.coupling, r.mu_r);
    }
    assert!(plane.coupling.v_mv < 0.5 * open.coupling.v_mv);
    assert!(cut.coupling.v_mv > plane.coupling.v_mv);
    assert!(face.coupling.v_mv < 0.5 * open.coupling.v_mv);
    assert!(open.board.b_ut.iter().chain(&open.section.b_ut).all(|b| b.is_finite()));
    // Fundamental of the ripple: at D = 0.5 a triangle has 4/pi^2 of its p-p value.
    let half = run_at(&d, &conv, OperatingPoint { vin: 16.8, vout: 8.4, iout: 2.0 }, &base);
    near("fundamental", half.i1_a / half.di_a, 4.0 / (PI * PI), 1e-9);
}

fn run_at(d: &Design, c: &Converter, op: OperatingPoint, s: &FieldSetup) -> FieldResult {
    field(d, c, &op, &SolveOptions::default(), s).unwrap()
}

#[test]
fn odd_inputs_give_an_error_not_a_panic() {
    let d = dsg(1, 10);
    let c = Converter::default();
    let op = OperatingPoint { vin: 12.0, vout: 24.0, iout: 2.0 };
    let o = SolveOptions::default();
    let bad = |s: FieldSetup| assert!(field(&d, &c, &op, &o, &s).is_err());
    bad(FieldSetup { board_w_mm: f64::NAN, ..Default::default() });
    bad(FieldSetup { gap_deg: 360.0, ..Default::default() });
    assert!(field(&Design { turns: 0, ..d.clone() }, &c, &op, &o, &Default::default()).is_err());
    assert!(field(&d, &c, &OperatingPoint { vin: 12.0, vout: 12.0, iout: 2.0 }, &o, &Default::default()).is_err());
    // Opening that reaches the board edge, inductor half off the board, one turn.
    let s = FieldSetup { x_mm: 2.0, keepout: true, mount: Mount::Upright, return_turn: ReturnTurn::Outside, ..Default::default() };
    let r = field(&Design { turns: 1, ..d.clone() }, &c, &op, &o, &s).unwrap();
    assert!(r.board.b_ut.iter().all(|b| b.is_finite()));
}

#[test]
fn core_profile_follows_ampere_and_the_bias_curve() {
    let d = dsg(1, 26);
    let p = core_profile(&d, 8.0);
    // Ampere at the outer edge in SI: H = N I / (2 pi r), 1 Oe = 79.577 A/m.
    near("H", p.h_oe[40], 26.0 * 8.0 / (2.0 * PI * 11.43e-3) / 79.57747, 1e-6);
    assert!(p.b_mt[0] > p.b_mt[40] && p.mu_pct[0] < p.mu_pct[40]);
    // Small current: B = mu0 mu H.
    let q = core_profile(&d, 0.01);
    near("B", q.b_mt[20], d.effective_core().mu_from_al * q.h_oe[20] * 0.1, 0.01);
}

/// Coupling of the complete inductor (26 turns, gap, leads, core) into six loops on the board,
/// against an independent finite volume solution: docs/winding_reference.py. The plane there is
/// ideal and infinite, here thick copper at 5 MHz on a large board.
#[test]
fn whole_inductor_matches_the_finite_volume_solution() {
    let d = dsg(2, 26);
    let op = OperatingPoint { vin: 10.0, vout: 30.0, iout: 2.0 };
    let loops = [(62., 30., 10., 5.), (60., 15., 10., 5.), (30., 52., 10., 5.), (50., 50., 6., 6.), (8., 8., 10., 5.), (30., 30., 6., 6.)];
    use {Mount::*, ReturnTurn::*};
    let cases = [
        (Flat, None, false, [84.73, 68.12, 513.99, 247.06, 64.09, 1698.56]),
        (Flat, Face, false, [3.46, 118.69, 582.59, 236.89, 50.63, 1417.79]),
        (Flat, Outside, false, [62.10, 187.14, 497.28, 161.48, 166.99, 639.86]),
        (Upright, None, false, [131.26, 120.51, 310.18, 91.14, 127.96, 2568.13]),
        (Flat, None, true, [4.53, 9.66, 21.90, 0.11, 12.61, 521.65]),
        (Flat, Face, true, [0.01, 6.59, 17.56, 3.56, 5.46, 498.55]),
    ];
    for (mount, return_turn, plane, want) in cases {
        let (off, w) = if plane { (50.0, 160.0) } else { (0.0, 80.0) };
        let s = FieldSetup {
            board_w_mm: w, board_h_mm: w, x_mm: 30.0 + off, y_mm: 30.0 + off, mount, return_turn, plane,
            plane_depth_mm: 1.6, plane_cu_um: 140.0, ..Default::default()
        };
        let g = geo(&d).unwrap();
        let conv = Converter::default();
        let mu = excitation(&d, &conv, &op, &SolveOptions::default()).unwrap().mu_r;
        near("mu of the reference", mu, 49.73, 1e-3);
        let sc = Scene::new(&g, &CoreBem::new(&g, mu), mu, &s, 5e6);
        for ((x, y, w_mm, h_mm), want) in loops.iter().zip(want) {
            let m = sc.victim(&Victim { x_mm: x + off, y_mm: y + off, w_mm: *w_mm, h_mm: *h_mm }, 0.0).0 * 1e12;
            let tol = if plane { 0.07 } else { 0.025 } * want + 0.2;
            println!("{mount:?} {return_turn:?} plane {plane} ({x}, {y}): {m:.2} pH, reference {want}");
            assert!((m - want).abs() < tol, "{mount:?} {return_turn:?} plane {plane} ({x}, {y}): {m} pH, reference {want}");
        }
    }
}
