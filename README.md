<p align="center">
  <img src="src-tauri/icons/icon.svg" width="96" alt="Toroid Designer logo: a light toroid core with a green winding">
</p>

<h1 align="center">Toroid Designer</h1>
<p align="center"><b>Iron-powder toroid inductors for DC-DC converters</b> - datasheet models, every step shown, report-ready charts.</p>

<p align="center">
  <b>English</b> |
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center"><a href="https://github.com/bugragungoz/toroid-designer/releases/latest"><b>Download the Windows installer</b></a></p>

![Toroid Designer: the overview page with the to-scale core drawing, the converter schematic and the design checks](docs/screenshot-overview.png)

Toroid Designer is a Windows desktop app (Rust engine, Tauri, Svelte) for sizing iron-powder
toroid inductors in a 4-switch buck-boost (FSBB), buck or boost converter. You enter the
converter once; the app evaluates the core's datasheet models over the whole Vin-Vout range and
shows L, %µ, ripple, peak current, flux, losses and temperature rise, with every intermediate
value. The built-in library holds all 12 Micrometals power materials and 377 T-series toroid
parts. It started as the calculator behind the inductor of my own FSBB design (2xT90-26,
26 turns) and is meant to grow into a general tool.

> [!WARNING]
> **Still in development.** I have tested and verified the results **only for the T90-26 core
> (mix -26)**, single and two stacked, against the datasheet, my hand calculation and a measured
> AL. The other materials and parts are transcribed from the Micrometals catalog and checked
> against the catalog's own tables, but not against real cores. Check any result you rely on
> against the datasheet and, where it matters, a measurement.

## Why it exists

Sizing a powder-core inductor by hand is a loop: L depends on the peak current, the peak current
depends on the ripple, the ripple depends on L, and %µ falls with the DC bias. Every change of
core, material or turn count means doing the whole loop again for the buck and the boost corner,
then the losses and the temperature rise. Toroid Designer runs that loop for you, the same way it
is done by hand (first step shown next to the converged result), and puts the answers into charts
that go straight into a report.

## Features

- **Overview:** the start page answers "is this inductor OK and what does it look like": the
  pass / fail verdict, key figures against their limits, a to-scale drawing of the selected core
  with its winding (every pass placed layer by layer, catalog colour code, clear hole, dimensions),
  the power-stage schematic with the switch states of the chosen operating point, the iL / vL
  waveform, the operating excursion on the DC-bias curve and a utilisation bar for every check.
- **PCB & EMI:** the magnetic near field of the inductor on your board, solved in 3D (winding turn
  by turn, core permeability at the DC bias, eddy currents in a copper plane) and redrawn as you
  drag it. Shows the voltage picked up by a victim loop, a vertical section and the field against
  distance, and compares flat and upright mounting with three ways of bringing the wire ends out.
- **Projects:** `.toroid` project files with a name and notes, save / save as / open, recent
  files, an unsaved-changes marker, undo and redo. Double-clicking a project file opens it, also
  in an already running window.
- **Design report:** one self-contained HTML file (Ctrl+E), ready to print to PDF on A4: verdict,
  design data, drawings, schematics, operating points, charts, notes, method limits and sources.
- **Library:** filter and sort all parts and materials, preview any part with the current winding,
  load it or add it to the comparison. Core search, AWG and metric wire presets and input checks
  in the sidebar.
- **Operating point:** every step from L0 to K, the full iteration log and the hand-calculation
  path, side by side for the buck worst-ripple point, the boost maximum-current point and a point
  you choose.
- **Topology:** FSBB (buck when Vin ≥ Vout, boost otherwise), buck only or boost only. All
  converter values and acceptance limits can be changed; the report values are only defaults.
- **Compare** any number of designs: material, part, stack count, turns, AL, wire. One-click
  sets compare every material on the same core, a range of turn counts or 1-2-3 stacked cores.
  L-I and %µ-I curves with Ipk and OCP lines and crossing points, K against turns, losses, and
  a metrics table with the best value marked.
- **Core finder:** for every part and stack count, the smallest turn count that meets both K
  limits, then losses, ΔT, current density and winding fit. One click loads a result.
- **N sweep, Vin-Vout map** (K, ΔI, Ipk, H, %µ, Leff, Bpk, losses, ΔT) and a **loss** page with a
  pass / fail table.
- **Temperatures:** an ambient input; Rdc at ambient + temperature rise, solved at every operating
  point (or at a fixed copper temperature); the core temperature against the catalog's 75 °C
  thermal-aging threshold, and core loss against copper loss where the core reaches it (else at
  the hottest point), shown as information with a note.
- **Data** page: every coefficient with its source page, and the model-vs-datasheet checks.
- **Export** in one click to a folder chosen in Settings, with file names from a template
  (`{design}_{chart}_{date}` gives `2xT90-26_N26_l-i-curves_2026-11-29.svg`), or through a save
  dialog. Charts as SVG or PNG (up to 4x), tables as CSV. Exported charts can use a white
  report style or any app theme.
- **Themes:** Bugra dark (default), Bugra light and Monochrome. File and Help menus, keyboard
  shortcuts (F1) and a manual update check.
- Add your own materials and cores as JSON files without rebuilding.

| PCB & EMI | Compare |
|---|---|
| ![PCB & EMI: near field over the board with the inductor and a victim loop](docs/screenshot-field.png) | ![Compare: the same circuit with seven Micrometals materials on 2xT90 cores](docs/screenshot-compare.png) |

| Operating point | Core finder |
|---|---|
| ![Operating point: buck, boost and custom point side by side](docs/screenshot-point.png) | ![Core finder: volume against loss for every passing part](docs/screenshot-finder.png) |

## Download

[**Toroid Designer setup**](https://github.com/bugragungoz/toroid-designer/releases/latest)
from Releases: a per-user installer, no administrator rights needed. Windows 10 or 11, 64-bit,
with WebView2 (built into Windows 11). The installer is not code-signed, so Windows SmartScreen
may ask once: *More info* -> *Run anyway*.

## Model

| Quantity | Equation |
|---|---|
| Magnetizing force | H [Oe] = 0.4·π·N·I / le [cm] |
| DC bias (catalog fit) | %µ = √((a + cH + eH²) / (1 + bH + dH²)) |
| DC bias (part datasheet fit) | %µ = 1 / (a + b·H^c) + d |
| Inductance | L0 = AL·N², Leff = L0·%µ/100 |
| Buck (Vin ≥ Vout) | IL = Iout, D = Vout/Vin, ΔI = (Vin − Vout)·D / (fsw·L) |
| Boost (Vin < Vout) | Pout = Vout·min(Iout, Pmax/Vout), IL = Pout/(η·Vin), D = 1 − Vin/Vout, ΔI = Vin·D / (fsw·L) |
| Peak current | Ipk = IL + ΔI/2, iterated with L(Ipk) until Leff changes less than 0.01 % |
| Ripple ratio | point K = ΔI / IL; mode K = ΔI_max / IL_max over the mode (TPS55289) |
| Flux swing | ΔB [G] = V·ton·10⁸ / (N·Ae [cm²]), Bpk = ΔB/2 |
| Core loss | P [mW/cm³] = f / (a/B³ + b/B^2.3 + c/B^1.65) + d·B²·f²; the last (eddy) term times 2/(π²·D·(1 − D)) for the triangular flux |
| Copper | Rdc = ρ(T)·N·MLT / A_cu, ρ(T) = 1.7241·10⁻⁸ Ω·m·(1 + 0.00393·(T − 20 °C)), P = Rdc·(IL² + (Rac/Rdc)·ΔI²/12), Rac/Rdc from Dowell at fsw |
| Copper temperature | T = Ta + ΔT(T), solved per point from the ambient Ta (default), or a fixed T |
| Temperature rise | ΔT [°C] = (P [mW] / SA [cm²])^0.833, core temperature = Ta + ΔT |

Stacking n identical cores multiplies AL, Ae, Ve and HT by n; le, OD and ID stay;
MLT = MLT₁ + 2·HT₁·(n − 1), SA = SA₁ + π·(OD + ID)·HT₁·(n − 1). A measured AL (for example
126 nH/N² on 2xT90-26) and an AL tolerance can be entered.

[docs/VERIFICATION.md](docs/VERIFICATION.md) lists every coefficient with its source page, the
catalog cross-checks for all materials and the reproduction of the design report.

## Limits

- This is not a time-domain simulation. Datasheet models are evaluated at operating points.
- The %µ curve is a nominal fit without production spread (catalog printed p.4: +20 % / −10 %).
  The %µ multiplier gives a simple worst case.
- AL has a production tolerance of ±10 % (mix -2: ±5 %, catalog printed p.4). The AL tolerance
  input moves AL to a corner of it; the checks use nominal AL unless it is set.
- The catalog DC-bias fit holds on the range of the catalog graphs, 1 to 350 Oe (printed
  p.26-28); the curves are drawn up to there, and further only when an excursion goes beyond it,
  where they are extrapolated (the report notes it).
- The core-loss formula is given for sine excitation (about 15 % tolerance). The eddy-current term
  is corrected for the triangular flux and the duty cycle, the hysteresis term is not.
- Not modelled: permeability against temperature and AC flux, thermal aging (shown as information
  from the catalog's 75 °C), the stray field of the core in the winding, DCM. Vin = Vout
  has zero ripple in this model.
- The PCB & EMI page covers the inductor's own magnetic field at fsw. It leaves out the switching
  loops, the electric field of the SW nodes, other parts, harmonics and radiation, which often
  dominate the EMI of an FSBB. Use it to compare placements, not to predict a compliance result.

## Adding materials and cores

Data lives in JSON files under [`data/`](data). Built-in files are compiled into the engine;
[`scripts/build_micrometals.py`](scripts/build_micrometals.py) holds the catalog values with page
numbers and regenerates them. The app also reads extra files, without rebuilding, from
`data/materials/` and `data/cores/` next to the executable and from the folder opened by
**Data -> Open user data folder**. A file with the same `id` as a built-in entry replaces it.
Supported models: DC bias `rational_sqrt` and `inverse_power`, core loss `micrometals` and
`steinmetz`.

## How it was made

Toroid Designer was built with **Claude Opus 5.5**. The models and coefficients come from the
Micrometals T-series catalog, the Micrometals T90-26 datasheet, the TI TPS55289 datasheet and TI
application report SLVA535B; the T90-26 results were checked against my own hand calculation.

## Credits

Fonts: [Geist](https://github.com/vercel/geist-font) and
[JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), both under the SIL Open Font License
1.1. Charts: [Apache ECharts](https://echarts.apache.org) (Apache License 2.0) with
[ZRender](https://github.com/ecomfe/zrender) (BSD 3-Clause License). App framework:
[Tauri](https://tauri.app) (MIT or Apache 2.0) and [Svelte](https://svelte.dev) (MIT).

## License and legal notice

The source code is released under the [MIT License](LICENSE). Copyright (c) 2026 Buğra Güngöz.

- **Independent project.** Toroid Designer is not affiliated with, endorsed by or sponsored by
  Micrometals, Inc. or Texas Instruments Incorporated. "Micrometals" and the part names (for
  example T90-26) are trademarks or product designations of their owners and are used here only to
  identify the parts the data describes.
- **No third-party documents.** This repository and the installer contain no Micrometals or TI
  catalogs, datasheets, application notes, figures or text. The PDFs used during development are
  not distributed. Only numerical facts are included (dimensions, AL values and the coefficients
  of the published curve fits), each with a reference to the page of the public document it was
  read from, so that every value can be checked against the original.
- **Use the original.** The manufacturer's current datasheet is the authoritative source. Values
  here may contain transcription errors or be out of date; Micrometals may change its products
  and data without notice. Get the datasheets from the manufacturer.
- **No warranty.** The program is provided "as is", without warranty of any kind (see
  [LICENSE](LICENSE)). It is a calculation aid, not an engineering approval; the user is
  responsible for the design and for checking results against the datasheet and measurements.
- **Removal on request.** If a rights holder considers any content in this repository to infringe
  their rights, please [open an issue](https://github.com/bugragungoz/toroid-designer/issues) and
  it will be reviewed and removed if justified.
