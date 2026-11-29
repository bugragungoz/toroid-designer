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

pub fn dispatch(cmd: &str, args: &Value) -> Result<Value, String> {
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
            let grid: Grid = arg_or(args, "grid", Grid::default())?;
            to(analysis::envelope(&d, &conv, &opts, &grid))
        }
        "map" => {
            let d: Design = arg(args, "design")?;
            let conv: Converter = arg(args, "converter")?;
            let opts: SolveOptions = arg_or(args, "opts", SolveOptions::default())?;
            let grid: Grid = arg_or(args, "grid", Grid::default())?;
            let iout: f64 = arg_or(args, "iout", conv.iout_max)?;
            to(analysis::map(&d, &conv, &opts, &grid, iout))
        }
        "sweep_turns" => {
            let d: Design = arg(args, "design")?;
            let conv: Converter = arg(args, "converter")?;
            let opts: SolveOptions = arg_or(args, "opts", SolveOptions::default())?;
            let grid: Grid = arg_or(args, "grid", Grid { n_vin: 18, n_vout: 30 })?;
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
            let grid: Grid = arg_or(args, "grid", Grid::default())?;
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
            if cores.len() * spec.stacks.len() > 4000 || spec.n_max > 1000 {
                return Err("search too large".into());
            }
            to(crate::finder::find_cores(&d, &cores, &mats, &conv, &opts, &spec))
        }
        "current_at_mu" => {
            let d: Design = arg(args, "design")?;
            let pct: f64 = arg(args, "pct")?;
            to(analysis::current_at_mu(&d, pct))
        }
        other => Err(format!("unknown command '{other}'")),
    }
}
