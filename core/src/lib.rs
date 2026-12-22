//! toroid-core: calculation engine for iron-powder toroid inductors used in
//! 4-switch buck-boost (FSBB) converters.
//!
//! This is not a time-domain simulation. Datasheet models (DC-bias curve fit,
//! core loss formula, temperature-rise rule) are evaluated at chosen
//! operating points. The crate has no file-system or OS dependencies so it
//! can be compiled to WebAssembly unchanged.

pub mod analysis;
pub mod api;
pub mod converter;
pub mod design;
pub mod field;
pub mod finder;
pub mod library;
pub mod model;
pub mod solve;
pub mod waveform;

pub use converter::{Converter, Mode, OperatingPoint};
pub use design::{Design, Wire, WindingLayout};
pub use library::Library;
pub use model::{h_oe, CoreShape, Material};
pub use solve::{solve, Seed, Solution, SolveOptions};
