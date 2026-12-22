//! JSON command dispatcher shared by the Tauri shell and the WASM build.
//!
//! Request: `{ "cmd": "<name>", "args": { ... } }`. Every command is pure.

use crate::analysis::{self, Grid};
use crate::converter::{Converter, OperatingPoint};
use crate::design::Design;
use crate::library::{data_checks, Library};
use crate::solve::{solve, SolveOptions};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};

fn arg<T: DeserializeOwned>(args: &Value, key: &str) -> Result<T, String> {
    let v = args.get(key).cloned().ok_or_else(|| format!("missing argument '{key}'"))?;
    serde_json::from_value(v).map_err(|e| format!("argument '{key}': {e}"))
}

fn arg_or<T: DeserializeOwned>(args: &Value, key: &str, default: T) -> Result<T, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(default),
        Some(v) => serde_json::from_value(v.clone()).map_err(|e| format!("argument '{key}': {e}")),
    }
}

/// Largest Vin x Vout grid one command accepts. The views send at most about 10k points
/// (map at the highest resolution); a bigger grid only hangs the engine or runs it out of memory.
const MAX_GRID_POINTS: usize = 100_000;

/// A grid argument, refused when it is too large. A count of 0 still solves one point.
fn grid_arg(args: &Value, key: &str, default: Grid) -> Result<Grid, String> {
    let grid: Grid = arg_or(args, key, default)?;
    check_grid(&grid)?;
    Ok(grid)
}

fn check_grid(grid: &Grid) -> Result<(), String> {
    if grid.n_vin.max(1).saturating_mul(grid.n_vout.max(1)) > MAX_GRID_POINTS {
        return Err(format!("grid too large (at most {MAX_GRID_POINTS} points)"));
    }
    Ok(())
}

fn to<T: serde::Serialize>(v: T) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

#[derive(Deserialize)]
struct Request {
    cmd: String,
    #[serde(default)]
    args: Value,
}

/// Entry point for text transports (WASM).
pub fn handle_json(request: &str) -> String {
    let out = match serde_json::from_str::<Request>(request) {
        Ok(r) => dispatch(&r.cmd, &r.args),
        Err(e) => Err(format!("bad request: {e}")),
    };
    match out {
        Ok(v) => json!({ "ok": v }).to_string(),
        Err(e) => json!({ "err": e }).to_string(),
    }
}

/// Runs one command. A panic in the engine (a bug for some input) becomes the error of this
/// request: the desktop shell runs commands as async tasks, and a panicking task never answers,
/// so the views would keep showing the results of the previous input. The engine has no shared
/// state, so nothing is left half-changed. (The WebAssembly build aborts on a panic instead; the
/// JS caller gets the trap as an error.)
pub fn dispatch(cmd: &str, args: &Value) -> Result<Value, String> {
    std::panic::catch_unwind(|| run(cmd, args)).unwrap_or_else(|p| {
        let msg = p
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| p.downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "unknown panic".into());
        Err(format!("engine error in '{cmd}': {msg}"))
    })
}

fn run(cmd: &str, args: &Value) -> Result<Value, String> {
    match cmd {
        "builtin_library" => to(Library::builtin()),
        "default_converter" => to(Converter::default()),
        "reference_points" => {
            let conv: Converter = arg(args, "converter")?;
            to(conv.reference_points())
        }
        "effective_core" => {
            let d: Design = arg(args, "design")?;
            to(d.effective_core())
        }
        "winding" => {
            let d: Design = arg(args, "design")?;
            to(d.winding())
        }
        "winding_layout" => {
            let d: Design = arg(args, "design")?;
            to(d.winding_layout())
        }
        "waveform" => {
            let d: Design = arg(args, "design")?;
            let conv: Converter = arg(args, "converter")?;
            let op: OperatingPoint = arg(args, "op")?;
            let opts: SolveOptions = arg_or(args, "opts", SolveOptions::default())?;
            let periods: u32 = arg_or(args, "periods", 2)?;
            to(crate::waveform::waveform(&d, &conv, &op, &opts, periods))
        }
        "solve" => {
            let d: Design = arg(args, "design")?;
            let conv: Converter = arg(args, "converter")?;
            let op: OperatingPoint = arg(args, "op")?;
            let opts: SolveOptions = arg_or(args, "opts", SolveOptions::default())?;
            to(solve(&d, &conv, &op, &opts))
        }
        "envelope" => {
            let d: Design = arg(args, "design")?;
            let conv: Converter = arg(args, "converter")?;
            let opts: SolveOptions = arg_or(args, "opts", SolveOptions::default())?;
            let grid = grid_arg(args, "grid", Grid::default())?;
            to(analysis::envelope(&d, &conv, &opts, &grid))
        }
        "map" => {
            let d: Design = arg(args, "design")?;
            let conv: Converter = arg(args, "converter")?;
            let opts: SolveOptions = arg_or(args, "opts", SolveOptions::default())?;
            let grid = grid_arg(args, "grid", Grid::default())?;
            let iout: f64 = arg_or(args, "iout", conv.iout_max)?;
            to(analysis::map(&d, &conv, &opts, &grid, iout))
        }
        "sweep_turns" => {
            let d: Design = arg(args, "design")?;
            let conv: Converter = arg(args, "converter")?;
            let opts: SolveOptions = arg_or(args, "opts", SolveOptions::default())?;
            let grid = grid_arg(args, "grid", Grid { n_vin: 18, n_vout: 30 })?;
            let n_min: u32 = arg(args, "n_min")?;
            let n_max: u32 = arg(args, "n_max")?;
            if n_max.saturating_sub(n_min) > 2000 {
                return Err("turn range too large".into());
            }
            to(analysis::sweep_turns(&d, &conv, &opts, &grid, n_min, n_max))
        }
        "li_curves" => {
            let ds: Vec<Design> = arg(args, "designs")?;
            let i_max: f64 = arg(args, "i_max")?;
            let n: usize = arg_or(args, "n", 241)?;
            to(analysis::li_curves(&ds, i_max, n.min(20_000)))
        }
        "mu_curves" => {
            let d: Design = arg(args, "design")?;
            let h_min: f64 = arg_or(args, "h_min", 1.0)?;
            let h_max: f64 = arg_or(args, "h_max", 1000.0)?;
            let n: usize = arg_or(args, "n", 300)?;
            to(analysis::mu_curves(&d, h_min, h_max, n.min(20_000)))
        }
        "losses" => {
            let d: Design = arg(args, "design")?;
            let conv: Converter = arg(args, "converter")?;
            let opts: SolveOptions = arg_or(args, "opts", SolveOptions::default())?;
            let grid = grid_arg(args, "grid", Grid::default())?;
            let op: OperatingPoint = arg(args, "op")?;
            to(analysis::losses(&d, &conv, &opts, &grid, &op))
        }
        "data_checks" => {
            let d: Design = arg(args, "design")?;
            to(data_checks(&d.material, &d.core))
        }
        "find_cores" => {
            let d: Design = arg(args, "design")?;
            let conv: Converter = arg(args, "converter")?;
            let opts: SolveOptions = arg_or(args, "opts", SolveOptions::default())?;
            let cores: Vec<crate::model::CoreShape> = arg(args, "cores")?;
            let mats: Vec<crate::model::Material> = arg(args, "materials")?;
            let spec: crate::finder::FinderSpec = arg(args, "spec")?;
            if cores.len().saturating_mul(spec.stacks.len()) > 4000 || spec.n_max > 1000 {
                return Err("search too large".into());
            }
            check_grid(&spec.grid)?;
            to(crate::finder::find_cores(&d, &cores, &mats, &conv, &opts, &spec))
        }
        "field" | "field_compare" => {
            let d: Design = arg(args, "design")?;
            let conv: Converter = arg(args, "converter")?;
            let op: OperatingPoint = arg(args, "op")?;
            let opts: SolveOptions = arg_or(args, "opts", SolveOptions::default())?;
            let setup: crate::field::FieldSetup = arg_or(args, "setup", Default::default())?;
            if cmd == "field" {
                to(crate::field::field(&d, &conv, &op, &opts, &setup)?)
            } else {
                to(crate::field::field_compare(&d, &conv, &op, &opts, &setup)?)
            }
        }
        "core_profile" => {
            let d: Design = arg(args, "design")?;
            let i: f64 = arg(args, "i")?;
            to(crate::field::core_profile(&d, i))
        }
        "current_at_mu" => {
            let d: Design = arg(args, "design")?;
            let pct: f64 = arg(args, "pct")?;
            to(analysis::current_at_mu(&d, pct))
        }
        other => Err(format!("unknown command '{other}'")),
    }
}
