//! Quasi-static magnetic near field of the wound toroid on its PCB.
//!
//! What is solved (SI units inside, linear, single frequency):
//! 1. The winding is one filament per turn along its real path (inner legs, radial runs, outer
//!    legs, the gap between the ends, the two leads to the board): Biot-Savart.
//! 2. The core is a ring with a rectangular section and a uniform permeability (the incremental
//!    permeability at the average current). Its magnetisation is found with a boundary element
//!    method: surface magnetic charge that makes the normal B continuous.
//! 3. A copper plane of the board is a thin conducting sheet of finite size, optionally with an
//!    opening below the inductor: eddy currents from a stream function on a grid.
//! 4. The field of the eddy currents acts back on the core (iterated).
//!
//! Not in the model: the switching loops and traces of the converter, electric (capacitive)
//! coupling of the switch nodes, other components, radiation. See docs/VERIFICATION.md.

use crate::converter::{Converter, OperatingPoint};
use crate::design::{rho_cu, Design, MU0};
use crate::model::h_oe;
use crate::solve::{solve, SolveOptions};
use serde::{Deserialize, Serialize};
use std::f64::consts::PI;

// ---- Small math --------------------------------------------------------------------------------

type V3 = [f64; 3];

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn norm(a: V3) -> f64 {
    dot(a, a).sqrt()
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct C {
    pub re: f64,
    pub im: f64,
}

impl C {
    const ZERO: C = C { re: 0.0, im: 0.0 };
    fn new(re: f64, im: f64) -> C {
        C { re, im }
    }
    fn conj(self) -> C {
        C::new(self.re, -self.im)
    }
    fn scale(self, k: f64) -> C {
        C::new(self.re * k, self.im * k)
    }
    fn norm2(self) -> f64 {
        self.re * self.re + self.im * self.im
    }
    pub fn abs(self) -> f64 {
        self.norm2().sqrt()
    }
    fn div(self, o: C) -> C {
        (self * o.conj()).scale(1.0 / o.norm2())
    }
}
impl std::ops::Add for C {
    type Output = C;
    fn add(self, o: C) -> C {
        C::new(self.re + o.re, self.im + o.im)
    }
}
impl std::ops::Sub for C {
    type Output = C;
    fn sub(self, o: C) -> C {
        C::new(self.re - o.re, self.im - o.im)
    }
}
impl std::ops::Mul for C {
    type Output = C;
    fn mul(self, o: C) -> C {
        C::new(self.re * o.re - self.im * o.im, self.re * o.im + self.im * o.re)
    }
}
impl std::ops::AddAssign for C {
    fn add_assign(&mut self, o: C) {
        self.re += o.re;
        self.im += o.im;
    }
}

/// Complex field vector.
type CV3 = [C; 3];

/// Largest instantaneous length of a complex (elliptically rotating) field vector: the peak |B|.
fn peak(b: &CV3) -> f64 {
    let s: f64 = b.iter().map(|c| c.norm2()).sum();
    let q = b.iter().fold(C::ZERO, |a, c| a + *c * *c).abs();
    ((s + q) / 2.0).sqrt()
}

// ---- Setup and results -------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Mount {
    /// Lying on the board, core axis vertical.
    Flat,
    /// Standing on its edge, core axis parallel to the board.
    Upright,
}

/// How the wire ends leave the winding.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ReturnTurn {
    /// Single pass around the core: the winding advance is one turn around the core axis.
    None,
    /// The finish end goes back around the core over the face away from the board.
    Face,
    /// The finish end goes back around the outside of the core.
    Outside,
}

/// Rectangular victim loop on the top side of the board, centred at (x, y).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Victim {
    pub x_mm: f64,
    pub y_mm: f64,
    pub w_mm: f64,
    pub h_mm: f64,
}

/// Board, placement and winding details. The board spans 0..board_w by 0..board_h; z = 0 is its
/// top side, where the inductor sits.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FieldSetup {
    pub board_w_mm: f64,
    pub board_h_mm: f64,
    /// Centre of the inductor.
    pub x_mm: f64,
    pub y_mm: f64,
    /// Rotation about the board normal [deg]. At 0 the gap between the winding ends of a flat
    /// core faces +x, and the axis of an upright core lies along y.
    pub rot_deg: f64,
    pub mount: Mount,
    /// Clearance between the winding and the board.
    pub standoff_mm: f64,
    /// Angle of the core left free between the two ends of the winding [deg].
    pub gap_deg: f64,
    pub return_turn: ReturnTurn,
    /// Copper plane below the inductor.
    pub plane: bool,
    /// Depth of the plane below the top side.
    pub plane_depth_mm: f64,
    pub plane_cu_um: f64,
    /// Opening in the plane below the inductor, `keepout_mm` larger than it on each side.
    pub keepout: bool,
    pub keepout_mm: f64,
    pub victim: Victim,
    /// Height of the board map above the top side.
    pub map_z_mm: f64,
}

impl Default for FieldSetup {
    fn default() -> Self {
        Self {
            board_w_mm: 80.0,
            board_h_mm: 60.0,
            x_mm: 30.0,
            y_mm: 30.0,
            rot_deg: 0.0,
            mount: Mount::Flat,
            standoff_mm: 1.0,
            gap_deg: 30.0,
            return_turn: ReturnTurn::None,
            plane: true,
            plane_depth_mm: 0.2,
            plane_cu_um: 35.0,
            keepout: false,
            keepout_mm: 1.0,
            victim: Victim { x_mm: 60.0, y_mm: 30.0, w_mm: 10.0, h_mm: 5.0 },
            map_z_mm: 1.0,
        }
    }
}

impl FieldSetup {
    fn check(&self) -> Result<(), String> {
        let range = |v: f64, lo: f64, hi: f64, what: &str| {
            if v.is_finite() && v >= lo && v <= hi {
                Ok(())
            } else {
                Err(format!("{what} must be from {lo} to {hi}"))
            }
        };
        range(self.board_w_mm, 10.0, 500.0, "Board width [mm]")?;
        range(self.board_h_mm, 10.0, 500.0, "Board height [mm]")?;
        range(self.x_mm, -500.0, 1000.0, "Inductor x [mm]")?;
        range(self.y_mm, -500.0, 1000.0, "Inductor y [mm]")?;
        range(self.rot_deg, -3600.0, 3600.0, "Rotation [deg]")?;
        range(self.standoff_mm, 0.0, 50.0, "Standoff [mm]")?;
        range(self.gap_deg, 1.0, 300.0, "Winding gap [deg]")?;
        range(self.plane_depth_mm, 0.02, 10.0, "Plane depth [mm]")?;
        range(self.plane_cu_um, 1.0, 1000.0, "Plane copper [um]")?;
        range(self.keepout_mm, 0.0, 100.0, "Opening margin [mm]")?;
        range(self.victim.x_mm, -500.0, 1000.0, "Victim x [mm]")?;
        range(self.victim.y_mm, -500.0, 1000.0, "Victim y [mm]")?;
        range(self.victim.w_mm, 0.1, 200.0, "Victim width [mm]")?;
        range(self.victim.h_mm, 0.1, 200.0, "Victim height [mm]")?;
        range(self.map_z_mm, 0.0, 100.0, "Map height [mm]")
    }
}

/// A field picture: values row by row (`v[iy * nx + ix]`), positions in mm.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FieldGrid {
    pub nx: usize,
    pub ny: usize,
    pub x0_mm: f64,
    pub y0_mm: f64,
    pub dx_mm: f64,
    pub dy_mm: f64,
    /// Peak |B| at fsw [uT].
    pub b_ut: Vec<f32>,
    /// Peak |Bz| (normal to the board) at fsw [uT]; what loops on the board pick up.
    pub bz_ut: Vec<f32>,
}

/// Coupling figures of one arrangement.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct Coupling {
    /// Mutual inductance between the inductor current and the victim loop at fsw [nH] (magnitude).
    pub m_nh: f64,
    /// Voltage induced in the victim loop by the fundamental of the ripple [mV peak].
    pub v_mv: f64,
    /// Peak |B| over the victim loop at the map height [uT] (mean over the loop area).
    pub b_victim_ut: f64,
    /// Radius around the inductor centre beyond which |B| at the map height stays below 10 uT
    /// [mm]; None when it is still exceeded at the board edge.
    pub r10_mm: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FieldResult {
    pub op: OperatingPoint,
    pub f_hz: f64,
    /// Ripple p-p and the amplitude of its fundamental [A].
    pub di_a: f64,
    pub i1_a: f64,
    /// Relative permeability of the core used (incremental, at the average current).
    pub mu_r: f64,
    /// Skin depth of copper at fsw and 20 C, for comparison with the plane thickness [mm].
    pub skin_mm: f64,
    pub coupling: Coupling,
    /// Field over the board at the map height.
    pub board: FieldGrid,
    /// Vertical section through the inductor centre along the board x axis; y is the height.
    pub section: FieldGrid,
    /// Outline for the drawing [mm].
    pub outline: Outline,
    /// Highest |B| over direction against distance from the inductor centre, at the map height.
    pub r_mm: Vec<f64>,
    pub b_r_ut: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Outline {
    pub od_mm: f64,
    pub id_mm: f64,
    pub ht_mm: f64,
    /// Outside of the winding.
    pub wound_od_mm: f64,
    pub wound_id_mm: f64,
    pub wound_ht_mm: f64,
    /// Height of the inductor centre above the board.
    pub zc_mm: f64,
    /// Wire path projected on the board, as polylines of (x, y).
    pub pads: [[f64; 2]; 2],
}

/// One row of the arrangement comparison.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FieldVariant {
    pub mount: Mount,
    pub return_turn: ReturnTurn,
    pub plane: bool,
    pub coupling: Coupling,
}

// ---- Winding path ------------------------------------------------------------------------------

/// Rigid placement: board = r * local + t.
#[derive(Debug, Clone, Copy)]
struct Pose {
    r: [V3; 3],
    t: V3,
}

impl Pose {
    fn dir(&self, p: V3) -> V3 {
        [dot(self.r[0], p), dot(self.r[1], p), dot(self.r[2], p)]
    }
    fn at(&self, p: V3) -> V3 {
        let d = self.dir(p);
        [d[0] + self.t[0], d[1] + self.t[1], d[2] + self.t[2]]
    }
    fn inv(&self, p: V3) -> V3 {
        let d = sub(p, self.t);
        [0, 1, 2].map(|j| self.r[0][j] * d[0] + self.r[1][j] * d[1] + self.r[2][j] * d[2])
    }
}

/// Core and winding dimensions [m].
#[derive(Debug, Clone, Copy)]
struct Geo {
    ri: f64,
    ro: f64,
    h: f64,
    /// Conductor centres of the inner legs, outer legs and faces.
    wi: f64,
    wo: f64,
    wz: f64,
    /// Overall wire diameter.
    o: f64,
    turns: u32,
}

fn geo(d: &Design) -> Result<Geo, String> {
    let l = d.winding_layout();
    let o = l.overall_mm * 1e-3;
    if d.turns == 0 || o.is_nan() || o <= 0.0 {
        return Err("The field needs at least one turn and a wire diameter above 0".into());
    }
    if d.turns > 1000 {
        return Err("The field model takes at most 1000 turns".into());
    }
    let used: u32 = l.layers.iter().map(|x| x.used).sum();
    if used == 0 {
        return Err("The wire does not fit through the core".into());
    }
    let wi = l.layers.iter().map(|x| x.radius_mm * x.used as f64).sum::<f64>() / used as f64 * 1e-3;
    let g = Geo {
        ri: l.id_mm / 2e3,
        ro: l.od_mm / 2e3,
        h: l.stack_ht_mm * 1e-3,
        wi,
        wo: l.od_coated_max_mm.max(l.od_mm) / 2e3 + o / 2.0,
        wz: l.ht_coated_max_mm.max(l.ht_mm) * l.stack as f64 / 2e3 + o / 2.0,
        o,
        turns: d.turns,
    };
    if !(g.ri > 0.0 && g.ro > g.ri && g.h > 0.0) {
        return Err("The core dimensions are not valid".into());
    }
    Ok(g)
}

fn pose(g: &Geo, s: &FieldSetup) -> Pose {
    let (sn, cs) = s.rot_deg.to_radians().sin_cos();
    // The return turn adds one wire on the outside only where it runs.
    let extra = if s.return_turn == ReturnTurn::Outside { g.o } else { 0.0 };
    let so = s.standoff_mm * 1e-3;
    let (r0, zc) = match s.mount {
        Mount::Flat => ([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], so + g.wz + g.o / 2.0),
        // Local x (the winding gap) down, local y along board x, local z (the core axis) along -y.
        Mount::Upright => ([[0.0, 1.0, 0.0], [0.0, 0.0, -1.0], [-1.0, 0.0, 0.0]], so + g.wo + g.o / 2.0 + extra),
    };
    let row = |a: f64, b: f64| [0, 1, 2].map(|j| a * r0[0][j] + b * r0[1][j]);
    Pose { r: [row(cs, -sn), row(sn, cs), r0[2]], t: [s.x_mm * 1e-3, s.y_mm * 1e-3, zc] }
}

fn cyl(r: f64, phi: f64, z: f64) -> V3 {
    [r * phi.cos(), r * phi.sin(), z]
}

/// Mean-square radius of a radial run: a return wire at this radius encloses the same area as the
/// advance of the winding, which steps from turn to turn along the radial runs.
fn balance_radius(g: &Geo) -> f64 {
    ((g.wi * g.wi + g.wi * g.wo + g.wo * g.wo) / 3.0).sqrt()
}

/// Closed current path of the inductor in board coordinates [m], and the two pads. The pads are
/// joined by a straight line on the board top side: the current has to close somewhere, and the
/// real path through the switches is not part of this model.
fn path(g: &Geo, s: &FieldSetup, ps: &Pose) -> (Vec<V3>, [[f64; 2]; 2]) {
    let gap = s.gap_deg.to_radians();
    let n = g.turns as f64;
    let span = 2.0 * PI - gap;
    let step = span / n;
    let mut p: Vec<V3> = Vec::new();
    for k in 0..g.turns {
        let a = gap / 2.0 + k as f64 * step;
        // Long steps between turns follow the core in short chords.
        let sub = ((step / 2.0 / 0.12).ceil() as usize).max(1);
        p.push(cyl(g.wo, a, -g.wz));
        for i in 0..=sub {
            let t = i as f64 / sub as f64;
            p.push(cyl(g.wo + (g.wi - g.wo) * t, a + step / 2.0 * t, g.wz));
        }
        for i in 0..sub {
            let t = i as f64 / sub as f64;
            p.push(cyl(g.wi + (g.wo - g.wi) * t, a + step / 2.0 * (1.0 + t), -g.wz));
        }
    }
    let end = 2.0 * PI - gap / 2.0;
    p.push(cyl(g.wo, end, -g.wz));
    let start = p[0];
    if s.return_turn != ReturnTurn::None {
        let (r, z) = match s.return_turn {
            ReturnTurn::Face => (balance_radius(g), g.wz + g.o),
            _ => (g.wo + g.o, 0.0),
        };
        let out = g.wo + g.o;
        p.push(cyl(out, end, -g.wz));
        p.push(cyl(out, end, z));
        // Back to one wire beside the start end.
        let stop = gap / 2.0 - 1.5 * g.o / out;
        let m = 72;
        for i in 0..=m {
            p.push(cyl(r, end + (stop - end) * i as f64 / m as f64, z));
        }
        p.push(cyl(out, stop, z));
        p.push(cyl(out, stop, -g.wz));
    }
    let mut w: Vec<V3> = p.iter().map(|&q| ps.at(q)).collect();
    let a = ps.at(start);
    let b = *w.last().unwrap();
    // Leads straight down to the board, then the closing line between the pads.
    w.push([b[0], b[1], 0.0]);
    w.push([a[0], a[1], 0.0]);
    w.push(a);
    (w, [[a[0] * 1e3, a[1] * 1e3], [b[0] * 1e3, b[1] * 1e3]])
}

/// H [A/m] at `x` of a polyline carrying 1 A (finite straight segments; uniform current inside
/// the wire radius `rw`).
fn h_path(p: &[V3], rw: f64, x: V3) -> V3 {
    let mut h = [0.0; 3];
    let mut a = sub(p[0], x);
    let mut na = norm(a);
    for q in &p[1..] {
        let b = sub(*q, x);
        let nb = norm(b);
        let c = cross(a, b);
        let c2 = dot(c, c);
        let l = sub(b, a);
        let l2 = dot(l, l);
        let den = na * nb * (na * nb + dot(a, b));
        if c2 > 0.0 && l2 > 0.0 {
            // Distance to the wire axis squared: c2 / l2.
            let d2 = c2 / l2;
            let k = if d2 < rw * rw {
                // den -> 0 beside the segment; written with c2 to stay finite: (na+nb)/den =
                // (na+nb)(na*nb - a.b)/(na*nb*c2).
                (na + nb) * (na * nb - dot(a, b)) / (na * nb * c2) * (d2 / (rw * rw))
            } else {
                (na + nb) / den
            } / (4.0 * PI);
            for i in 0..3 {
                h[i] += k * c[i];
            }
        }
        a = b;
        na = nb;
    }
    h
}

// ---- Core: boundary element method ---------------------------------------------------------------

/// Azimuthal panels (even).
const NPHI: usize = 96;
/// Panels across the radial build and per side of the height.
const NSEC: usize = 7;

/// One panel strip of the rectangular core section: midpoint, normal, length, half vector.
#[derive(Debug, Clone, Copy)]
struct Strip {
    r: f64,
    z: f64,
    nr: f64,
    nz: f64,
    len: f64,
    dr: f64,
    dz: f64,
}

struct CoreBem {
    strips: Vec<Strip>,
    /// LU factors of the block of each azimuthal harmonic (real by symmetry).
    lu: Vec<Lu>,
    lambda: f64,
}

struct Lu {
    n: usize,
    a: Vec<f64>,
    piv: Vec<usize>,
}

impl Lu {
    fn new(n: usize, mut a: Vec<f64>) -> Lu {
        let mut piv = vec![0; n];
        for k in 0..n {
            let p = (k..n).max_by(|&i, &j| a[i * n + k].abs().total_cmp(&a[j * n + k].abs())).unwrap();
            piv[k] = p;
            if p != k {
                for j in 0..n {
                    a.swap(k * n + j, p * n + j);
                }
            }
            let d = a[k * n + k];
            for i in k + 1..n {
                let f = a[i * n + k] / d;
                a[i * n + k] = f;
                for j in k + 1..n {
                    a[i * n + j] -= f * a[k * n + j];
                }
            }
        }
        Lu { n, a, piv }
    }
    fn solve(&self, b: &mut [C]) {
        let n = self.n;
        for k in 0..n {
            b.swap(k, self.piv[k]);
        }
        for i in 1..n {
            for j in 0..i {
                b[i] = b[i] - b[j].scale(self.a[i * n + j]);
            }
        }
        for i in (0..n).rev() {
            for j in i + 1..n {
                b[i] = b[i] - b[j].scale(self.a[i * n + j]);
            }
            b[i] = b[i].scale(1.0 / self.a[i * n + i]);
        }
    }
}

fn strips(ri: f64, ro: f64, h: f64) -> Vec<Strip> {
    // Finer towards the edges, where the charge density peaks.
    let grade = |i: usize, n: usize| 0.5 * (1.0 - (PI * i as f64 / n as f64).cos());
    let blend = |i: usize, n: usize| 0.6 * grade(i, n) + 0.4 * i as f64 / n as f64;
    let nz = ((h / (ro - ri) * NSEC as f64).round() as usize).clamp(NSEC, 3 * NSEC);
    let mut out = Vec::new();
    let mut side = |a: (f64, f64), b: (f64, f64), nr: f64, nz_: f64, n: usize| {
        for i in 0..n {
            let (t0, t1) = (blend(i, n), blend(i + 1, n));
            let (r0, z0) = (a.0 + (b.0 - a.0) * t0, a.1 + (b.1 - a.1) * t0);
            let (r1, z1) = (a.0 + (b.0 - a.0) * t1, a.1 + (b.1 - a.1) * t1);
            out.push(Strip {
                r: (r0 + r1) / 2.0,
                z: (z0 + z1) / 2.0,
                nr,
                nz: nz_,
                len: ((r1 - r0).powi(2) + (z1 - z0).powi(2)).sqrt(),
                dr: r1 - r0,
                dz: z1 - z0,
            });
        }
    };
    let t = h / 2.0;
    side((ro, -t), (ro, t), 1.0, 0.0, nz);
    side((ri, -t), (ri, t), -1.0, 0.0, nz);
    side((ri, t), (ro, t), 0.0, 1.0, NSEC);
    side((ri, -t), (ro, -t), 0.0, -1.0, NSEC);
    out
}

const DPHI: f64 = 2.0 * PI / NPHI as f64;

impl Strip {
    fn area(&self) -> f64 {
        self.r * DPHI * self.len
    }
}

impl CoreBem {
    fn new(g: &Geo, mu_r: f64) -> CoreBem {
        let st = strips(g.ri, g.ro, g.h);
        let n = st.len();
        // k[m][i][j]: normal field at strip i, azimuth 0, from unit charge density on strip j at
        // azimuth m (principal value).
        let mut k = vec![vec![0.0; n * n]; NPHI];
        // Averaged over the target strip (Gauss points), so that fluxes, not point values, match.
        const GAUSS: [(f64, f64); 3] = [(-0.387298334620741, 5.0 / 18.0), (0.0, 8.0 / 18.0), (0.387298334620741, 5.0 / 18.0)];
        for (i, t) in st.iter().enumerate() {
            let nn = [t.nr, 0.0, t.nz];
            for (j, s) in st.iter().enumerate() {
                let size = s.len.max(s.r * DPHI);
                for m in 0..=NPHI / 2 {
                    let phi = m as f64 * DPHI;
                    let far = norm(sub([t.r, 0.0, t.z], cyl(s.r, phi, s.z))) > 5.0 * (size + t.len);
                    let mut v = 0.0;
                    for (gu, gw) in GAUSS {
                        if far && gu != 0.0 {
                            continue;
                        }
                        let x = [t.r + t.dr * gu, 0.0, t.z + t.dz * gu];
                        let dist = norm(sub(x, cyl(s.r, phi, s.z)));
                        // Midpoint rule, refined for near panels. Even counts: no point falls on
                        // the target, where only the integrable curvature term is left.
                        let q = if far { 1 } else { 2 * ((2.5 * size / dist.max(0.1 * size)).ceil() as usize).clamp(1, 10) };
                        let mut w = 0.0;
                        for a in 0..q {
                            let u = (a as f64 + 0.5) / q as f64 - 0.5;
                            let (r, z) = (s.r + s.dr * u, s.z + s.dz * u);
                            for b in 0..q {
                                let e = sub(x, cyl(r, phi + DPHI * ((b as f64 + 0.5) / q as f64 - 0.5), z));
                                let d2 = dot(e, e);
                                w += dot(nn, e) / (d2 * d2.sqrt()) * r;
                            }
                        }
                        v += w / (q * q) as f64 * if far { 1.0 } else { gw };
                    }
                    v *= s.len * DPHI / (4.0 * PI);
                    k[m][i * n + j] = v;
                    if m > 0 && m < NPHI / 2 {
                        k[NPHI - m][i * n + j] = v;
                    }
                }
            }
        }
        // Gauss's law: half of the flux of a surface charge goes inward, so the principal-value
        // flux of every panel through the whole surface is half its charge. The rest of the
        // quadrature error is spread over the surface; without this, the high permeability would
        // amplify it into a net charge on the core.
        let total: f64 = st.iter().map(|s| s.area()).sum::<f64>() * NPHI as f64;
        for j in 0..n {
            let mut flux = 0.0;
            for km in &k {
                for i in 0..n {
                    flux += st[i].area() * km[i * n + j];
                }
            }
            let fix = (0.5 * st[j].area() - flux) / total;
            for km in k.iter_mut() {
                for i in 0..n {
                    km[i * n + j] += fix;
                }
            }
        }
        let lambda = (mu_r - 1.0) / (mu_r + 1.0);
        let lu = (0..=NPHI / 2)
            .map(|h| {
                let mut a = vec![0.0; n * n];
                for (m, km) in k.iter().enumerate() {
                    let c = (h as f64 * m as f64 * DPHI).cos();
                    for (x, y) in a.iter_mut().zip(km) {
                        *x -= lambda * c * y;
                    }
                }
                for i in 0..n {
                    a[i * n + i] += 0.5;
                }
                Lu::new(n, a)
            })
            .collect();
        CoreBem { strips: st, lu, lambda }
    }

    /// Surface charge density for the applied normal field `hn[strip * NPHI + azimuth]`.
    fn charge(&self, hn: &[C]) -> Vec<C> {
        let n = self.strips.len();
        let tw: Vec<C> = (0..NPHI).map(|i| C::new((i as f64 * DPHI).cos(), -(i as f64 * DPHI).sin())).collect();
        let mut spec = vec![C::ZERO; n * NPHI];
        for i in 0..n {
            for h in 0..NPHI {
                let mut s = C::ZERO;
                for p in 0..NPHI {
                    s += hn[i * NPHI + p] * tw[h * p % NPHI];
                }
                spec[i * NPHI + h] = s;
            }
        }
        // The applied field has no net flux through the closed surface. The panel sampling leaves
        // a small one, which the high permeability would amplify into a net charge.
        let total: f64 = self.strips.iter().map(|s| s.area()).sum();
        let net = (0..n).fold(C::ZERO, |a, i| a + spec[i * NPHI].scale(self.strips[i].area())).scale(1.0 / total);
        for i in 0..n {
            spec[i * NPHI] = spec[i * NPHI] - net;
        }
        let mut col = vec![C::ZERO; n];
        for h in 0..NPHI {
            for i in 0..n {
                col[i] = spec[i * NPHI + h].scale(self.lambda);
            }
            self.lu[h.min(NPHI - h)].solve(&mut col);
            for i in 0..n {
                spec[i * NPHI + h] = col[i];
            }
        }
        let mut out = vec![C::ZERO; n * NPHI];
        for i in 0..n {
            for p in 0..NPHI {
                let mut s = C::ZERO;
                for h in 0..NPHI {
                    s += spec[i * NPHI + h] * tw[h * p % NPHI].conj();
                }
                out[i * NPHI + p] = s.scale(1.0 / NPHI as f64);
            }
        }
        out
    }
}

/// Charge panels of the core in board coordinates.
struct Panels {
    /// Four quarter-panel points each: position, and charge per point [A*m].
    pts: Vec<[V3; 4]>,
    mid: Vec<V3>,
    q: Vec<C>,
    /// Panel size squared, for the choice between one and four points and the softening.
    s2: Vec<f64>,
    clusters: Vec<Cluster>,
}

/// Neighbouring panels, seen from afar as one charge and one dipole.
struct Cluster {
    ids: Vec<usize>,
    c: V3,
    /// Radius squared.
    r2: f64,
    q: C,
    p: CV3,
}

/// Panels per cluster: around the core and along the section.
const CLUSTER: (usize, usize) = (6, 4);

impl Panels {
    fn new(b: &CoreBem, ps: &Pose) -> Panels {
        let mut out = Panels { pts: vec![], mid: vec![], q: vec![], s2: vec![], clusters: vec![] };
        for s in &b.strips {
            for p in 0..NPHI {
                let phi = p as f64 * DPHI;
                let at = |u: f64, w: f64| ps.at(cyl(s.r + s.dr * u, phi + DPHI * w, s.z + s.dz * u));
                out.pts.push([at(-0.25, -0.25), at(-0.25, 0.25), at(0.25, -0.25), at(0.25, 0.25)]);
                out.mid.push(at(0.0, 0.0));
                out.q.push(C::ZERO);
                out.s2.push(s.len.max(s.r * DPHI).powi(2));
            }
        }
        // Strips of one side of the section are consecutive and share their normal.
        let mut i = 0;
        while i < b.strips.len() {
            let same = |k: usize| k < b.strips.len() && b.strips[k].nr == b.strips[i].nr && b.strips[k].nz == b.strips[i].nz;
            let mut e = i + 1;
            while e < i + CLUSTER.1 && same(e) {
                e += 1;
            }
            for a in (0..NPHI).step_by(CLUSTER.0) {
                let ids: Vec<usize> = (i..e).flat_map(|k| (a..a + CLUSTER.0).map(move |p| k * NPHI + p)).collect();
                let n = ids.len() as f64;
                let c = [0, 1, 2].map(|j| ids.iter().map(|&k| out.mid[k][j]).sum::<f64>() / n);
                let r = ids.iter().map(|&k| norm(sub(out.mid[k], c)) + 0.5 * out.s2[k].sqrt()).fold(0.0, f64::max);
                out.clusters.push(Cluster { ids, c, r2: r * r, q: C::ZERO, p: [C::ZERO; 3] });
            }
            i = e;
        }
        out
    }

    fn set(&mut self, b: &CoreBem, sigma: &[C]) {
        for (i, s) in b.strips.iter().enumerate() {
            for p in 0..NPHI {
                self.q[i * NPHI + p] = sigma[i * NPHI + p].scale(s.area());
            }
        }
        for c in &mut self.clusters {
            c.q = C::ZERO;
            c.p = [C::ZERO; 3];
            for &k in &c.ids {
                let e = sub(self.mid[k], c.c);
                c.q += self.q[k];
                for j in 0..3 {
                    c.p[j] += self.q[k].scale(e[j]);
                }
            }
        }
    }

    /// H [A/m] at `x`.
    fn h(&self, x: V3) -> CV3 {
        let mut h = [C::ZERO; 3];
        for c in &self.clusters {
            let e = sub(x, c.c);
            let d2 = dot(e, e);
            if d2 > 25.0 * c.r2 {
                // q e/d^3 + 3 (p.e) e/d^5 - p/d^3.
                let k3 = 1.0 / (d2 * d2.sqrt());
                let pe = c.p[0].scale(e[0]) + c.p[1].scale(e[1]) + c.p[2].scale(e[2]);
                let m = (c.q + pe.scale(3.0 / d2)).scale(k3);
                for j in 0..3 {
                    h[j] += m.scale(e[j]) - c.p[j].scale(k3);
                }
                continue;
            }
            for &i in &c.ids {
                let q = self.q[i];
                let mut add = |p: V3, w: f64, soft: f64| {
                    let e = sub(x, p);
                    let d2 = dot(e, e) + soft;
                    let k = w / (d2 * d2.sqrt());
                    for j in 0..3 {
                        h[j] += q.scale(k * e[j]);
                    }
                };
                let e = sub(x, self.mid[i]);
                if dot(e, e) > 16.0 * self.s2[i] {
                    add(self.mid[i], 1.0, 0.0);
                } else {
                    // Close to the surface: a softened kernel, so the points do not show.
                    for p in &self.pts[i] {
                        add(*p, 0.25, 0.04 * self.s2[i]);
                    }
                }
            }
        }
        h.map(|c| c.scale(1.0 / (4.0 * PI)))
    }
}

// ---- Copper plane: eddy currents of a finite thin sheet -----------------------------------------

/// Grid nodes per side inside the board; the FFT grid is twice (NG + 1).
const NG: usize = 127;
const NF: usize = 2 * (NG + 1);

/// Factors exp(-j 2 pi i / NF) of the forward transform.
fn twiddles() -> Vec<C> {
    (0..NF / 2).map(|i| 2.0 * PI * i as f64 / NF as f64).map(|a| C::new(a.cos(), -a.sin())).collect()
}

/// Radix-2 FFT of length NF.
fn fft(a: &mut [C], tw: &[C], inv: bool) {
    let n = a.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            a.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let step = n / len;
        for c in a.chunks_mut(len) {
            let (lo, hi) = c.split_at_mut(len / 2);
            for ((x, y), t) in lo.iter_mut().zip(hi.iter_mut()).zip(tw.iter().step_by(step)) {
                let v = *y * if inv { t.conj() } else { *t };
                *y = *x - v;
                *x += v;
            }
        }
        len <<= 1;
    }
    if inv {
        a.iter_mut().for_each(|x| *x = x.scale(1.0 / n as f64));
    }
}

fn fft2(a: &mut [C], inv: bool) {
    fft2_rows(a, inv, NF);
}

/// 2D FFT. Empty rows of the input are skipped (forward); the inverse gives the first `rows` rows.
fn fft2_rows(a: &mut [C], inv: bool, rows: usize) {
    let tw = twiddles();
    if !inv {
        for r in a.chunks_mut(NF) {
            if r.iter().any(|c| c.re != 0.0 || c.im != 0.0) {
                fft(r, &tw, false);
            }
        }
    }
    // Columns in blocks, to stay in the cache.
    const W: usize = 8;
    let mut col = vec![C::ZERO; NF * W];
    for i in (0..NF).step_by(W) {
        for j in 0..NF {
            for w in 0..W {
                col[w * NF + j] = a[j * NF + i + w];
            }
        }
        for c in col.chunks_mut(NF) {
            fft(c, &tw, inv);
        }
        for j in 0..NF {
            for w in 0..W {
                a[j * NF + i + w] = col[w * NF + j];
            }
        }
    }
    if inv {
        for r in a.chunks_mut(NF).take(rows) {
            fft(r, &tw, true);
        }
    }
}

/// Thin conducting sheet. Stream function psi [A] on the grid nodes, zero on the edge of the
/// board; the nodes of an opening share one value (no current crosses it, a current can circle
/// it). Faraday's law with the sheet field: -lap(psi) + j*kap*|k|psi = -j*w*s*t*Bz_source, with
/// kap = w*mu0*s*t/2 and Bz_sheet = mu0/2*|k|psi in the plane.
struct Sheet {
    dx: f64,
    dy: f64,
    z: f64,
    /// w * sigma * t [S*rad/s].
    wst: f64,
    /// Node index -> opening (true).
    hole: Vec<bool>,
    n_hole: usize,
    kx: Vec<f64>,
    ky: Vec<f64>,
    kk: Vec<f64>,
}

impl Sheet {
    fn new(s: &FieldSetup, g: &Geo, w: f64) -> Sheet {
        let dx = s.board_w_mm * 1e-3 / (NG + 1) as f64;
        let dy = s.board_h_mm * 1e-3 / (NG + 1) as f64;
        let wave = |d: f64| -> Vec<f64> {
            (0..NF)
                .map(|i| {
                    let m = if i <= NF / 2 { i as f64 } else { i as f64 - NF as f64 };
                    2.0 * PI * m / (NF as f64 * d)
                })
                .collect()
        };
        let (kx, ky) = (wave(dx), wave(dy));
        let kk = (0..NF * NF).map(|i| (kx[i % NF].powi(2) + ky[i / NF].powi(2)).sqrt()).collect();
        let mut hole = vec![false; NG * NG];
        let mut edge = false;
        if s.keepout {
            let (sn, cs) = s.rot_deg.to_radians().sin_cos();
            let m = s.keepout_mm * 1e-3;
            let ro = g.wo + g.o / 2.0 + if s.return_turn == ReturnTurn::Outside { g.o } else { 0.0 };
            for (i, h) in hole.iter_mut().enumerate() {
                let x = (i % NG + 1) as f64 * dx - s.x_mm * 1e-3;
                let y = (i / NG + 1) as f64 * dy - s.y_mm * 1e-3;
                *h = match s.mount {
                    Mount::Flat => x.hypot(y) <= ro + m,
                    Mount::Upright => {
                        (x * cs + y * sn).abs() <= ro + m && (y * cs - x * sn).abs() <= g.wz + g.o * 1.5 + m
                    }
                };
                let (ix, iy) = (i % NG, i / NG);
                edge |= *h && (ix == 0 || iy == 0 || ix == NG - 1 || iy == NG - 1);
            }
        }
        // An opening that reaches the board edge has the value of the edge: zero.
        let n_hole = if edge { 0 } else { hole.iter().filter(|h| **h).count() };
        Sheet {
            dx,
            dy,
            z: -s.plane_depth_mm * 1e-3,
            wst: w * s.plane_cu_um * 1e-6 / rho_cu(20.0),
            hole,
            n_hole,
            kx,
            ky,
            kk,
        }
    }

    fn node(&self, i: usize) -> V3 {
        [(i % NG + 1) as f64 * self.dx, (i / NG + 1) as f64 * self.dy, self.z]
    }

    /// Orthogonal projection on the admissible stream functions: one value over the opening.
    fn tie(&self, v: &mut [C]) {
        let m = if self.n_hole > 0 {
            let s = v.iter().zip(&self.hole).filter(|(_, h)| **h).fold(C::ZERO, |a, (x, _)| a + *x);
            s.scale(1.0 / self.n_hole as f64)
        } else {
            C::ZERO
        };
        for (x, h) in v.iter_mut().zip(&self.hole) {
            if *h {
                *x = m;
            }
        }
    }

    fn spectrum(&self, v: &[C]) -> Vec<C> {
        let mut a = vec![C::ZERO; NF * NF];
        for j in 0..NG {
            a[(j + 1) * NF + 1..(j + 1) * NF + 1 + NG].copy_from_slice(&v[j * NG..(j + 1) * NG]);
        }
        fft2(&mut a, false);
        a
    }

    fn filter(&self, v: &[C], f: impl Fn(f64) -> C) -> Vec<C> {
        let mut a = self.spectrum(v);
        for (x, k) in a.iter_mut().zip(&self.kk) {
            *x = *x * f(*k);
        }
        fft2_rows(&mut a, true, NG + 1);
        let mut out = Vec::with_capacity(NG * NG);
        for j in 0..NG {
            out.extend_from_slice(&a[(j + 1) * NF + 1..(j + 1) * NF + 1 + NG]);
        }
        out
    }

    /// The operator, projected on the admissible stream functions.
    fn apply(&self, v: &[C]) -> Vec<C> {
        let kap = self.wst * MU0 / 2.0;
        let mut out = self.filter(v, |k| C::new(0.0, kap * k));
        let (cx, cy) = (1.0 / (self.dx * self.dx), 1.0 / (self.dy * self.dy));
        for j in 0..NG {
            for i in 0..NG {
                let c = v[j * NG + i];
                let g = |di: isize, dj: isize| {
                    let (a, b) = (i as isize + di, j as isize + dj);
                    if a < 0 || b < 0 || a >= NG as isize || b >= NG as isize {
                        C::ZERO
                    } else {
                        v[b as usize * NG + a as usize]
                    }
                };
                out[j * NG + i] += c.scale(2.0 * (cx + cy)) - (g(-1, 0) + g(1, 0)).scale(cx) - (g(0, -1) + g(0, 1)).scale(cy);
            }
        }
        self.tie(&mut out);
        out
    }

    fn precondition(&self, v: &[C]) -> Vec<C> {
        let kap = self.wst * MU0 / 2.0;
        let k0 = self.kx[1].min(self.ky[1]);
        let mut out = self.filter(v, |k| {
            let k = k.max(k0);
            C::new(1.0, 0.0).div(C::new(k * k, kap * k))
        });
        self.tie(&mut out);
        out
    }

    /// Stream function for the source field `bz` [T] on the nodes (GMRES, right preconditioned), to
    /// a residual of 1e-4 of the field `scale` (root sum of squares over the nodes).
    fn solve(&self, bz: &[C], scale: f64) -> Vec<C> {
        let n = NG * NG;
        let mut r: Vec<C> = bz.iter().map(|b| *b * C::new(0.0, -self.wst)).collect();
        self.tie(&mut r);
        let nrm = |v: &[C]| v.iter().map(|x| x.norm2()).sum::<f64>().sqrt();
        let beta = nrm(&r);
        let mut x = vec![C::ZERO; n];
        if beta.is_nan() || beta <= 0.0 {
            return x;
        }
        let stop = 1e-4 * scale * self.wst;
        if beta < stop {
            return x;
        }
        const MAX: usize = 60;
        let mut v: Vec<Vec<C>> = vec![r.iter().map(|c| c.scale(1.0 / beta)).collect()];
        let mut h: Vec<Vec<C>> = Vec::new();
        let mut rot: Vec<(C, C)> = Vec::new();
        let mut g = vec![C::new(beta, 0.0)];
        for j in 0..MAX {
            let mut w = self.apply(&self.precondition(&v[j]));
            let mut col = Vec::with_capacity(j + 2);
            for vi in &v {
                let d = vi.iter().zip(&w).fold(C::ZERO, |a, (p, q)| a + p.conj() * *q);
                for (q, p) in w.iter_mut().zip(vi) {
                    *q = *q - *p * d;
                }
                col.push(d);
            }
            let nw = nrm(&w);
            for (i, (c, s)) in rot.iter().enumerate() {
                let (a, b) = (col[i], col[i + 1]);
                col[i] = c.conj() * a + s.conj() * b;
                col[i + 1] = *c * b - *s * a;
            }
            let d = (col[j].norm2() + nw * nw).sqrt();
            let (c, s) = (col[j].scale(1.0 / d), C::new(nw / d, 0.0));
            col[j] = C::new(d, 0.0);
            rot.push((c, s));
            let gj = g[j];
            g[j] = c.conj() * gj;
            g.push(C::ZERO - s * gj);
            h.push(col);
            if g[j + 1].abs() < stop || nw < 1e-14 * beta {
                break;
            }
            v.push(w.iter().map(|c| c.scale(1.0 / nw)).collect());
        }
        let m = h.len();
        let mut y = vec![C::ZERO; m];
        for i in (0..m).rev() {
            let mut s = g[i];
            for k in i + 1..m {
                s = s - h[k][i] * y[k];
            }
            y[i] = s.div(h[i][i]);
        }
        for (yi, vi) in y.iter().zip(&v) {
            for (a, b) in x.iter_mut().zip(vi) {
                *a += *b * *yi;
            }
        }
        self.precondition(&x)
    }

    /// Spectrum of B [T] of the sheet currents at the height `z`:
    /// Bz = mu0/2 |k| psi e^(-|k| dz); Bx, By = -+ j k/|k| Bz above / below (in the plane itself,
    /// where the tangential field jumps, the top side).
    fn b_spectrum(&self, i: usize, s: C, z: f64) -> CV3 {
        let k = self.kk[i];
        let b = s.scale(MU0 / 2.0 * k * (-k * (z - self.z).abs()).exp());
        let sg = if z >= self.z { -1.0 } else { 1.0 };
        let t = |q: f64| if k > 0.0 { b * C::new(0.0, sg * q / k) } else { C::ZERO };
        [t(self.kx[i % NF]), t(self.ky[i / NF]), b]
    }

    /// True inside the padded domain, where the sheet field is known (elsewhere it is far away
    /// and nothing is added).
    fn covers(&self, p: &[f64; 2]) -> bool {
        let m = NG as f64 / 2.0 + 1.0;
        let ok = |q: f64| q >= -m && q <= NF as f64 - m;
        ok(p[0] / self.dx) && ok(p[1] / self.dy)
    }

    /// B [T] of the sheet currents along the line (x, y0, z).
    fn field_line(&self, spec: &[C], z: f64, y0: f64, xs: &[f64]) -> Vec<CV3> {
        let wy: Vec<C> = self.ky.iter().map(|k| k * y0).map(|a| C::new(a.cos(), a.sin())).collect();
        let mut f = [vec![C::ZERO; NF], vec![C::ZERO; NF], vec![C::ZERO; NF]];
        for (i, s) in spec.iter().enumerate() {
            let b = self.b_spectrum(i, *s * wy[i / NF], z);
            for c in 0..3 {
                f[c][i % NF] += b[c];
            }
        }
        let tw = twiddles();
        for a in f.iter_mut() {
            fft(a, &tw, true);
        }
        xs.iter()
            .map(|x| {
                if !self.covers(&[*x, y0]) {
                    return [C::ZERO; 3];
                }
                let u = x / self.dx;
                let a = u - u.floor();
                let ix = |q: f64| (q as isize).rem_euclid(NF as isize) as usize;
                let (i0, i1) = (ix(u.floor()), ix(u.floor() + 1.0));
                [0, 1, 2].map(|c| (f[c][i0].scale(1.0 - a) + f[c][i1].scale(a)).scale(1.0 / NF as f64))
            })
            .collect()
    }

    /// B [T] of the sheet currents at the points `pts`, all at the height `z`.
    fn field_at(&self, spec: &[C], z: f64, pts: &[[f64; 2]]) -> Vec<CV3> {
        let mut f: Vec<Vec<C>> = vec![Vec::with_capacity(NF * NF); 3];
        for (i, s) in spec.iter().enumerate() {
            let b = self.b_spectrum(i, *s, z);
            for c in 0..3 {
                f[c].push(b[c]);
            }
        }
        for a in f.iter_mut() {
            fft2(a, true);
        }
        pts.iter()
            .map(|p| {
                if !self.covers(p) {
                    return [C::ZERO; 3];
                }
                let (u, v) = (p[0] / self.dx, p[1] / self.dy);
                let (i, j) = (u.floor(), v.floor());
                let (a, b) = (u - i, v - j);
                let ix = |q: f64| (q as isize).rem_euclid(NF as isize) as usize;
                let (i0, i1, j0, j1) = (ix(i), ix(i + 1.0), ix(j), ix(j + 1.0));
                [0, 1, 2].map(|c| {
                    let g = &f[c];
                    (g[j0 * NF + i0].scale(1.0 - a) + g[j0 * NF + i1].scale(a)).scale(1.0 - b)
                        + (g[j1 * NF + i0].scale(1.0 - a) + g[j1 * NF + i1].scale(a)).scale(b)
                })
            })
            .collect()
    }
}

// ---- Whole arrangement ---------------------------------------------------------------------------

struct Scene {
    g: Geo,
    ps: Pose,
    wire: Vec<V3>,
    pads: [[f64; 2]; 2],
    panels: Panels,
    mu_r: f64,
    sheet: Option<(Sheet, Vec<C>)>,
}

/// Bz [T] of the core on the plane nodes. The core is millimetres away and its field smooth there:
/// it is evaluated on every second node, with cubic interpolation between.
fn core_bz(panels: &Panels, s: &Sheet) -> Vec<C> {
    const M: usize = NG.div_ceil(2) + 1; // nodes 0, 2, ... NG + 1, the board edge included
    let c: Vec<C> = (0..M * M)
        .map(|i| panels.h([(i % M) as f64 * 2.0 * s.dx, (i / M) as f64 * 2.0 * s.dy, s.z])[2].scale(MU0))
        .collect();
    // Value halfway between coarse nodes k and k + 1 of a line.
    let mid = |k: usize, f: &dyn Fn(usize) -> C| {
        if k == 0 {
            f(0).scale(0.375) + f(1).scale(0.75) - f(2).scale(0.125)
        } else if k + 2 == M {
            f(k + 1).scale(0.375) + f(k).scale(0.75) - f(k - 1).scale(0.125)
        } else {
            (f(k) + f(k + 1)).scale(0.5625) - (f(k - 1) + f(k + 2)).scale(0.0625)
        }
    };
    let fine = |i: usize, f: &dyn Fn(usize) -> C| if i % 2 == 0 { f(i / 2) } else { mid(i / 2, f) };
    // Along x on the coarse rows, then along y.
    let rows: Vec<C> = (0..M).flat_map(|j| (1..=NG).map(move |i| (i, j))).map(|(i, j)| fine(i, &|k| c[j * M + k])).collect();
    (1..=NG).flat_map(|j| (0..NG).map(move |i| (i, j))).map(|(i, j)| fine(j, &|k| rows[k * NG + i])).collect()
}

/// Passes of the core <-> plane interaction.
const COUPLING_PASSES: usize = 3;

impl Scene {
    fn new(g: &Geo, bem: &CoreBem, mu_r: f64, s: &FieldSetup, f_hz: f64) -> Scene {
        let ps = pose(g, s);
        let (wire, pads) = path(g, s, &ps);
        let mut panels = Panels::new(bem, &ps);
        // Normal field of the winding, averaged over each panel.
        let rw = g.o / 2.0;
        let mut hn = Vec::with_capacity(panels.mid.len());
        for (i, st) in bem.strips.iter().enumerate() {
            for p in 0..NPHI {
                let phi = p as f64 * DPHI;
                let nn = ps.dir([st.nr * phi.cos(), st.nr * phi.sin(), st.nz]);
                let v = panels.pts[i * NPHI + p].iter().map(|x| dot(nn, h_path(&wire, rw, *x))).sum::<f64>() / 4.0;
                hn.push(C::new(v, 0.0));
            }
        }
        panels.set(bem, &bem.charge(&hn));
        let mut sc = Scene { g: *g, ps, wire, pads, panels, mu_r, sheet: None };
        if !s.plane {
            return sc;
        }
        let sheet = Sheet::new(s, g, 2.0 * PI * f_hz);
        let nodes: Vec<V3> = (0..NG * NG).map(|i| sheet.node(i)).collect();
        let wire_bz: Vec<f64> = nodes.iter().map(|x| MU0 * h_path(&sc.wire, rw, *x)[2]).collect();
        // Later passes solve only for the change of the source field.
        let mut psi = vec![C::ZERO; NG * NG];
        let mut last = vec![C::ZERO; NG * NG];
        let mut scale = 0.0;
        let mut spec = Vec::new();
        for pass in 0..COUPLING_PASSES {
            let bz: Vec<C> = core_bz(&sc.panels, &sheet).iter().zip(&wire_bz).map(|(b, w)| *b + C::new(*w, 0.0)).collect();
            if pass == 0 {
                scale = bz.iter().map(|b| b.norm2()).sum::<f64>().sqrt();
            }
            let change: Vec<C> = bz.iter().zip(&last).map(|(a, b)| *a - *b).collect();
            for (p, d) in psi.iter_mut().zip(sheet.solve(&change, scale)) {
                *p += d;
            }
            last = bz;
            spec = sheet.spectrum(&psi);
            if pass + 1 == COUPLING_PASSES {
                break;
            }
            // Field of the plane on the core surface, from a stack of heights.
            let react = sheet_on(&sheet, &spec, &sc.panels.mid);
            let total: Vec<C> = hn
                .iter()
                .enumerate()
                .map(|(i, h)| {
                    let st = &bem.strips[i / NPHI];
                    let phi = (i % NPHI) as f64 * DPHI;
                    let nn = ps.dir([st.nr * phi.cos(), st.nr * phi.sin(), st.nz]);
                    let b = &react[i];
                    *h + (b[0].scale(nn[0]) + b[1].scale(nn[1]) + b[2].scale(nn[2])).scale(1.0 / MU0)
                })
                .collect();
            sc.panels.set(bem, &bem.charge(&total));
        }
        sc.sheet = Some((sheet, spec));
        sc
    }

    /// B [T] per ampere at points of one height, in air, copper or the core.
    fn b_row(&self, z: f64, pts: &[[f64; 2]]) -> Vec<CV3> {
        let line = pts.windows(2).all(|w| w[0][1] == w[1][1]);
        let mut out = match &self.sheet {
            Some((s, spec)) if line => s.field_line(spec, z, pts[0][1], &pts.iter().map(|p| p[0]).collect::<Vec<_>>()),
            Some((s, spec)) => s.field_at(spec, z, pts),
            None => vec![[C::ZERO; 3]; pts.len()],
        };
        for (p, b) in pts.iter().zip(out.iter_mut()) {
            let x = [p[0], p[1], z];
            let hw = h_path(&self.wire, self.g.o / 2.0, x);
            let hc = self.panels.h(x);
            for i in 0..3 {
                b[i] += (hc[i] + C::new(hw[i], 0.0)).scale(MU0);
            }
            let q = self.ps.inv(x);
            let r = q[0].hypot(q[1]);
            if r > self.g.ri && r < self.g.ro && q[2].abs() < self.g.h / 2.0 {
                *b = b.map(|c| c.scale(self.mu_r));
            }
        }
        out
    }

    /// Flux per ampere through the victim loop [Wb/A] and mean peak |B| per ampere at height `zb`.
    fn victim(&self, v: &Victim, zb: f64) -> (f64, f64) {
        const M: usize = 10;
        let pts: Vec<[f64; 2]> = (0..M * M)
            .map(|i| {
                let f = |k: usize| (k as f64 + 0.5) / M as f64 - 0.5;
                [(v.x_mm + v.w_mm * f(i % M)) * 1e-3, (v.y_mm + v.h_mm * f(i / M)) * 1e-3]
            })
            .collect();
        let area = v.w_mm * v.h_mm * 1e-6;
        let mean = self.b_row(0.0, &pts).iter().fold(C::ZERO, |a, b| a + b[2]).scale(1.0 / (M * M) as f64);
        let b = self.b_row(zb, &pts).iter().map(peak).sum::<f64>() / (M * M) as f64;
        (mean.abs() * area, b)
    }

    /// Highest |B| per ampere on circles around the inductor, over the board.
    fn profile(&self, s: &FieldSetup) -> (Vec<f64>, Vec<f64>) {
        let (cx, cy) = (s.x_mm, s.y_mm);
        let r0 = match s.mount {
            Mount::Flat => (self.g.wo + self.g.o) * 1e3,
            Mount::Upright => (self.g.wz + self.g.o) * 1e3,
        };
        let far = [[0.0, 0.0], [s.board_w_mm, 0.0], [0.0, s.board_h_mm], [s.board_w_mm, s.board_h_mm]]
            .iter()
            .map(|c| (c[0] - cx).hypot(c[1] - cy))
            .fold(0.0, f64::max);
        const NR: usize = 24;
        const NA: usize = 36;
        let on = |p: &[f64; 2]| p[0] >= 0.0 && p[1] >= 0.0 && p[0] <= s.board_w_mm && p[1] <= s.board_h_mm;
        let (mut pts, mut ring) = (vec![], vec![]);
        let radii: Vec<f64> = (0..NR).map(|i| r0 * (far.max(r0 * 1.01) / r0).powf(i as f64 / (NR - 1) as f64)).collect();
        for (i, r) in radii.iter().enumerate() {
            for a in 0..NA {
                let t = 2.0 * PI * a as f64 / NA as f64;
                let p = [cx + r * t.cos(), cy + r * t.sin()];
                if on(&p) {
                    pts.push([p[0] * 1e-3, p[1] * 1e-3]);
                    ring.push(i);
                }
            }
        }
        let b = self.b_row(s.map_z_mm * 1e-3, &pts);
        let mut m = vec![0.0f64; NR];
        for (i, v) in ring.iter().zip(&b) {
            m[*i] = m[*i].max(peak(v));
        }
        let keep: Vec<usize> = (0..NR).filter(|i| m[*i] > 0.0).collect();
        (keep.iter().map(|&i| radii[i]).collect(), keep.iter().map(|&i| m[i]).collect())
    }

    fn coupling(&self, s: &FieldSetup, i1: f64, f_hz: f64, prof: &(Vec<f64>, Vec<f64>)) -> Coupling {
        let (m, b) = self.victim(&s.victim, s.map_z_mm * 1e-3);
        Coupling {
            m_nh: m * 1e9,
            v_mv: 2.0 * PI * f_hz * m * i1 * 1e3,
            b_victim_ut: b * i1 * 1e6,
            r10_mm: radius_below(&prof.0, &prof.1, 10e-6 / i1),
        }
    }
}

/// Radius beyond which `b` stays below `lim` (log interpolation); None when the last value is
/// still above, the first radius when none is.
fn radius_below(r: &[f64], b: &[f64], lim: f64) -> Option<f64> {
    let last = b.iter().rposition(|v| *v > lim);
    match last {
        None => r.first().copied(),
        Some(i) if i + 1 == b.len() => None,
        Some(i) => {
            let t = (b[i] / lim).ln() / (b[i] / b[i + 1]).ln();
            Some(r[i] * (r[i + 1] / r[i]).powf(t))
        }
    }
}

/// Sheet field at scattered points: linear interpolation between horizontal levels.
fn sheet_on(s: &Sheet, spec: &[C], pts: &[V3]) -> Vec<CV3> {
    let lo = pts.iter().map(|p| p[2]).fold(f64::INFINITY, f64::min);
    let hi = pts.iter().map(|p| p[2]).fold(f64::NEG_INFINITY, f64::max);
    const L: usize = 9;
    // Levels closer together near the board, where the field changes fastest.
    let lev = |i: usize| lo + (hi - lo) * (i as f64 / (L - 1) as f64).powi(2);
    let xy: Vec<[f64; 2]> = pts.iter().map(|p| [p[0], p[1]]).collect();
    let f: Vec<Vec<CV3>> = (0..L).map(|i| s.field_at(spec, lev(i), &xy)).collect();
    pts.iter()
        .enumerate()
        .map(|(n, p)| {
            let u = if hi > lo { ((p[2] - lo) / (hi - lo)).max(0.0).sqrt() * (L - 1) as f64 } else { 0.0 };
            let i = (u.floor() as usize).min(L - 2);
            let t = ((p[2] - lev(i)) / (lev(i + 1) - lev(i)).max(1e-12)).clamp(0.0, 1.0);
            [0, 1, 2].map(|c| f[i][n][c].scale(1.0 - t) + f[i + 1][n][c].scale(t))
        })
        .collect()
}

struct Excitation {
    di: f64,
    i1: f64,
    mu_r: f64,
}

fn excitation(d: &Design, conv: &Converter, op: &OperatingPoint, opts: &SolveOptions) -> Result<Excitation, String> {
    let s = solve(d, conv, op, opts);
    if !s.valid || !s.di.is_finite() || !(s.duty > 0.0 && s.duty < 1.0) {
        return Err("The operating point has no ripple current: choose another point".into());
    }
    let ec = d.effective_core();
    let pct = d.mu_pct_at_h(h_oe(d.turns as f64, s.il, ec.le_cm));
    let mu_r = (ec.mu_from_al * pct / 100.0).max(1.0);
    if !mu_r.is_finite() {
        return Err("The core has no finite permeability for this input".into());
    }
    // Fundamental of a triangle with rise time D: dI * sin(pi D) / (pi^2 D (1 - D)).
    let i1 = s.di * (PI * s.duty).sin() / (PI * PI * s.duty * (1.0 - s.duty));
    Ok(Excitation { di: s.di, i1, mu_r })
}

pub fn field(d: &Design, conv: &Converter, op: &OperatingPoint, opts: &SolveOptions, s: &FieldSetup) -> Result<FieldResult, String> {
    s.check()?;
    let g = geo(d)?;
    let e = excitation(d, conv, op, opts)?;
    let bem = CoreBem::new(&g, e.mu_r);
    let sc = Scene::new(&g, &bem, e.mu_r, s, conv.fsw_hz);
    let ut = e.i1 * 1e6;

    let grid = |nx: usize, ny: usize, x0: f64, y0: f64, dx: f64, dy: f64, vertical: bool| {
        let mut b_ut = Vec::with_capacity(nx * ny);
        let mut bz_ut = Vec::with_capacity(nx * ny);
        let mut push = |b: Vec<CV3>| {
            for v in &b {
                b_ut.push((peak(v) * ut) as f32);
                bz_ut.push((v[2].abs() * ut) as f32);
            }
        };
        let xs = |i: usize| (x0 + dx * i as f64) * 1e-3;
        if vertical {
            for j in 0..ny {
                let pts: Vec<[f64; 2]> = (0..nx).map(|i| [xs(i), s.y_mm * 1e-3]).collect();
                push(sc.b_row((y0 + dy * j as f64) * 1e-3, &pts));
            }
        } else {
            let pts: Vec<[f64; 2]> = (0..nx * ny).map(|k| [xs(k % nx), (y0 + dy * (k / nx) as f64) * 1e-3]).collect();
            push(sc.b_row(s.map_z_mm * 1e-3, &pts));
        }
        FieldGrid { nx, ny, x0_mm: x0, y0_mm: y0, dx_mm: dx, dy_mm: dy, b_ut, bz_ut }
    };
    // Square pixels, about 80 along the longer side; cell centres.
    let cells = |w: f64, h: f64, n: f64| {
        let p = w.max(h) / n;
        (((w / p).round() as usize).max(4), ((h / p).round() as usize).max(4))
    };
    let (w, h) = (s.board_w_mm, s.board_h_mm);
    let (nx, ny) = cells(w, h, 80.0);
    let (px, py) = (w / nx as f64, h / ny as f64);
    let board = grid(nx, ny, px / 2.0, py / 2.0, px, py, false);

    let zc = sc.ps.t[2] * 1e3;
    let half = (g.wo.max(g.wz) + g.o) * 1e3;
    let (sw, z_lo, z_hi) = (half * 3.6, -half * 0.5, zc + half * 1.5);
    let (sx, sy) = cells(sw, z_hi - z_lo, 96.0);
    let (qx, qy) = (sw / sx as f64, (z_hi - z_lo) / sy as f64);
    let section = grid(sx, sy, s.x_mm - sw / 2.0 + qx / 2.0, z_lo + qy / 2.0, qx, qy, true);

    let prof = sc.profile(s);
    Ok(FieldResult {
        op: *op,
        f_hz: conv.fsw_hz,
        di_a: e.di,
        i1_a: e.i1,
        mu_r: e.mu_r,
        skin_mm: crate::design::skin_depth_mm(conv.fsw_hz, 20.0),
        coupling: sc.coupling(s, e.i1, conv.fsw_hz, &prof),
        board,
        section,
        outline: Outline {
            od_mm: g.ro * 2e3,
            id_mm: g.ri * 2e3,
            ht_mm: g.h * 1e3,
            wound_od_mm: (g.wo * 2.0 + g.o) * 1e3,
            wound_id_mm: (g.wi * 2.0 - g.o) * 1e3,
            wound_ht_mm: (g.wz * 2.0 + g.o) * 1e3,
            zc_mm: zc,
            pads: sc.pads,
        },
        b_r_ut: prof.1.iter().map(|b| b * ut).collect(),
        r_mm: prof.0,
    })
}

/// The same inductor at the same place, in each mounting and winding style.
pub fn field_compare(
    d: &Design,
    conv: &Converter,
    op: &OperatingPoint,
    opts: &SolveOptions,
    s: &FieldSetup,
) -> Result<Vec<FieldVariant>, String> {
    s.check()?;
    let g = geo(d)?;
    let e = excitation(d, conv, op, opts)?;
    let bem = CoreBem::new(&g, e.mu_r);
    let one = |(mount, return_turn, plane): (Mount, ReturnTurn, bool)| {
        let v = FieldSetup { mount, return_turn, plane, ..s.clone() };
        let sc = Scene::new(&g, &bem, e.mu_r, &v, conv.fsw_hz);
        let prof = sc.profile(&v);
        FieldVariant { mount, return_turn, plane, coupling: sc.coupling(&v, e.i1, conv.fsw_hz, &prof) }
    };
    let mut cases: Vec<(Mount, ReturnTurn, bool)> = [Mount::Flat, Mount::Upright]
        .into_iter()
        .flat_map(|m| [ReturnTurn::None, ReturnTurn::Face, ReturnTurn::Outside].map(|r| (m, r, s.plane)))
        .collect();
    // The arrangement in use with the plane switched the other way: what the plane does.
    cases.push((s.mount, s.return_turn, !s.plane));
    #[cfg(target_arch = "wasm32")]
    return Ok(cases.into_iter().map(one).collect());
    #[cfg(not(target_arch = "wasm32"))]
    std::thread::scope(|t| {
        let one = &one;
        let jobs: Vec<_> = cases.into_iter().map(|c| t.spawn(move || one(c))).collect();
        jobs.into_iter().map(|j| j.join().map_err(|_| "engine error in the field comparison".to_string())).collect()
    })
}

/// H, %mu and B across the core at one current. H = N*I/(2*pi*r); B is the integral of the
/// incremental permeability of the bias curve from 0 to H, so it includes the saturation.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct CoreProfile {
    pub i_a: f64,
    pub r_mm: Vec<f64>,
    pub h_oe: Vec<f64>,
    pub mu_pct: Vec<f64>,
    pub b_mt: Vec<f64>,
}

pub fn core_profile(d: &Design, i_a: f64) -> CoreProfile {
    let (ri, ro) = (d.core.id_mm / 2.0, d.core.od_mm / 2.0);
    let mu = d.effective_core().mu_from_al;
    let r_mm = crate::analysis::linspace(ri, ro, 41);
    let h_oe: Vec<f64> = r_mm.iter().map(|r| 0.2 * d.turns as f64 * i_a / (r / 10.0)).collect();
    let b_mt = h_oe
        .iter()
        .map(|h| {
            const N: usize = 200;
            let s: f64 = (0..N).map(|k| d.mu_pct_at_h((k as f64 + 0.5) / N as f64 * h)).sum();
            // 1 Oe in air is 0.1 mT.
            mu * s / N as f64 / 100.0 * h * 0.1
        })
        .collect();
    CoreProfile { i_a, mu_pct: h_oe.iter().map(|h| d.mu_pct_at_h(*h)).collect(), r_mm, h_oe, b_mt }
}

#[cfg(test)]
#[path = "field_tests.rs"]
mod tests;
