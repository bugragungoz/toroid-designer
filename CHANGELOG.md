# Changelog

All notable changes to Toroid Designer. Versions follow [Semantic Versioning](https://semver.org).

## 0.3.0

### Added

- **PCB & EMI page:** magnetic near field of the inductor over and through the board, solved in 3D
  and updated while dragging. Mounting, rotation, winding gap, wire ends, height, copper plane and
  its opening; voltage in a victim loop; comparison of six arrangements and of the board with and without the plane; flux density across the
  core at the peak current. Engine commands `field`, `field_compare` and `core_profile`.
- **AC effects in the losses** (on by default, Model settings): AC resistance of the winding for the
  ripple, and the eddy-current part of the core loss for a triangular flux at the actual duty
  cycle. Losses of existing projects rise slightly; switch it off for the earlier numbers.

### Changed

- **Simpler interface:** four sections (Design, PCB & EMI, Analysis, Cores) instead of nine tabs,
  Ctrl+1 to Ctrl+4. The start page shows four key figures and each limit once; the schematic and the
  notes are collapsed. The sidebar puts ranges on one line and keeps rarely used inputs in Model
  settings. The loss tables are no longer cut off.

## 0.2.0

### Added

- **Overview tab** (new start page): pass / fail verdict, key figures against their limits, a
  to-scale drawing of the selected core with its winding, the power-stage schematic with the switch
  states of the chosen operating point, the iL / vL waveform and the operating excursion on the
  DC-bias curve, and a utilisation bar for every acceptance check.
- **Core drawing:** top view, side view of the stack and winding cross-section, to scale, with the
  catalog colour code, layer-by-layer placement of every pass, the clear hole and dimensions.
- **Schematics** of the FSBB, buck and boost power stages with the switch states of each mode
  (TPS55289 section 7.3.11: one high-side MOSFET stays on in buck or boost mode).
- **Project files** (`.toroid`): save, save as, open, recent files, project name and notes,
  unsaved-changes marker in the title bar. Double-clicking a project file opens it, also in an
  already running window.
- **Undo and redo** of design changes (Ctrl+Z, Ctrl+Y).
- **HTML design report** (Ctrl+E): one self-contained, print-ready file with the verdict, design
  data, drawings, schematics, operating points, charts, notes, method limits and sources.
- **Library tab:** filter and sort all parts, preview any part with the current winding, load it or
  add it to the comparison; material cards with colour codes and models.
- Core search in the sidebar, wire size presets (AWG and metric), input checks.
- File and Help menus, keyboard shortcuts (F1), About dialog, manual update check.
- Engine commands `winding_layout` and `waveform`.
- The window remembers its size and position, and fits itself into the screen (without the
  taskbar) when it is larger, e.g. on a 1080p screen at 125 % scaling. The title bar follows the
  app theme.
- **Temperatures:** an ambient temperature input (default 25 °C, as the Micrometals design
  software). The copper runs at ambient + temperature rise, solved at every operating point; a
  fixed copper temperature stays available. The operating point, losses and report show the
  copper temperature, Rdc at it and the core temperature. A point without a steady state (the
  copper temperature does not settle, or the rise has no finite value) has no temperature value
  and fails the rise check.
- Information rows: the core temperature at the point with the highest rise against the
  catalog's 75 °C thermal-aging threshold, and core loss against copper loss (the catalog advises
  against designs whose core loss exceeds the copper loss, as aging raises the eddy-current loss).
  The loss ratio is the highest of the points whose core reaches the aging threshold, else the
  ratio at the hottest point. Each row has a note when reached.

### Changed

- The current density check (J) takes the worst case over the operating range of the topology (DC
  plus ripple), like the other checks, and names where it occurs. Before, it used the boost
  highest-current point in every topology, which a buck converter may not run at. The core finder
  uses the same worst case.
- The desktop app sets a Content Security Policy, and its file commands accept only project,
  export and data file types.
- Projects of 0.1.x open with the copper at ambient + rise. Untick "Copper at ambient +
  temperature rise" to repeat the old results at a fixed 20 °C.
- Design report: the project file is shown by its name, without the folder. The verdict says what
  the checks rest on (AL and %µ settings or the measured AL, copper temperature) and which part
  spread is not applied (the spread of the curve in use: catalog +20 % / −10 %, or the minimum of
  its own check point). A range without an operating point says so instead of listing failed
  checks. Sources name the catalog pages and the TPS55289 equations (section 8.2.2.3, equations
  9 to 13, printed p.34-35); the switch names S1 to S4 are marked as this tool's; the default
  ΔT, %µ and ambient cite the Micrometals design software (catalog printed p.37). The model table
  follows the solver setting (first step or iterated), the thermal-aging text the material data.
  Clearer labels: peak AC flux density Bpk = ΔB/2, winding table, one line per layer. The
  disclaimer names the part.
- DC-bias curves end at 350 Oe, the end of the catalog graphs, where the catalog fit stops being
  valid (overview, Data tab and report). When an excursion goes further, they are drawn on and
  marked as extrapolated, and the report notes the %µ taken there.
- Material names write µ (Mix -26 (75µ)). The T90-26 datasheet curve is named "Mix -26 fit from
  the T90-26 datasheet": it is a material curve.
- Data checks: each DC-bias fit is checked against the value of its own document (the mix -26
  catalog fit against the catalog's 51 %), and every row names its source and page.
- The check counter counts acceptance checks only; information rows always pass.

### Fixed

- A boost-only range (Vout min above Vin max), a buck range above its input voltage, or a minimum
  typed above its maximum stopped the engine ("Internal engine error"). An engine error now
  answers the request instead of leaving it open.
- Core finder tooltip: part names from user data files are escaped.
- Opening a project file that lacks some fields gives those fields their defaults, not the values
  of the project open before. An edit made while a file is being saved stays marked unsaved.
- Holding Ctrl+S, Ctrl+O, Ctrl+N or Ctrl+E no longer repeats the command.
- Number fields have accessible names for screen readers.
- Picking another core in the sidebar turns off the measured AL, which belongs to the core it was
  measured on (the library and the core finder already did this).
- A wire of zero diameter showed its DC resistance as 0 mΩ instead of no value.
- The switching frequency was reset to the previous value when a stored project or an undo step
  replaced the converter settings.
- Tables that scroll in both directions showed a white square in the corner between the scroll
  bars.
- Catalog parts used an AL tolerance of ±0 %. They now take the tolerance of their material
  (±10 %, mix -2 ±5 %, catalog printed p.4), and so do user parts without their own.
- An FSBB range without buck operation (Vout min at or above Vin max) showed a buck reference
  point at Vin = Vout with zero ripple. It is now marked as not running.
- A check without an operating point named "Vin NaN V"; it now says there is no operating point.
- The turns sweep showed a boost reference K for ranges without boost operation (a buck point at
  Vin >= Vout); the boost reference points are now marked as not running there.
- The single-layer check counted ceil(passes / first layer) layers; it now counts the layers as
  the winding layout stacks them (inner layers hold fewer passes).
- The single-layer capacity counted conductors in a hole narrower than two wire diameters, where
  they would overlap and the layout places none; it is now 0 there, like layer 1 of the layout.
- Compare tab, turns sweep and core finder showed an infinite loss or rise (no steady state, no
  copper area, no peak-current solution) as 0, and the comparison could mark such a variant as
  the best. They now show it as infinite or leave a gap in the chart, with a note. The Losses
  chart no longer stops on such a point, and the Overview flags it.
- Compare tab: "Leff at boost max I" and "Bpk max" used boost reference points that do not run,
  and the loss CSV took the boost value instead of the larger of the two modes.
- The winding-table count is shown as the whole turns the full-winding check allows (242, not
  243, for 242.98).
- The Library tab counted information rows as checks ("All 10 checks pass" for 7).
- CSV export of the acceptance, loss and iteration tables: the header row matches the columns.
- A stored session or project whose part is not in the library opens with the first part, says
  so and turns the measured AL off.
