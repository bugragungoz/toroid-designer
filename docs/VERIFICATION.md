# Data verification

Every coefficient in `data/` was checked against the source PDFs. The PDFs are not
part of this repository; page numbers refer to the printed page (PDF page in brackets).

Sources:

- **CAT**: Micrometals "Iron Powder Cores for Power Conversion and Line Filter Applications" (T-series catalog).
- **DS**: Micrometals part datasheet *T90-26*, revision 2022-Oct-18.
- **REP**: design report "Endüktans hesabı ve nüve seçimi" (hand calculation this tool reproduces).
- **TPS**: TI TPS55289 datasheet SLVSGA9A, section 8.2.2.3 *Inductor Selection*.
- **SLVA**: TI SLVA535B *Basic Calculations of a 4-Switch Buck-Boost Power Stage*, section 3.

## All materials (catalog printed p.1, p.28)

Coefficients of every material were checked by evaluating the fits against the catalog's own
comparison table (printed p.1, PDF p.3). `cargo test` repeats this check.

| Mix | µi | Loss 50 kHz / 225 G (model / table) | Loss 100 kHz / 140 G | %µ at 50 Oe |
|---|---|---|---|---|
| -2 | 10 | 27.7 / 28 | 19.1 / 19 | 99.4 / 99 |
| -8 | 35 | 47.7 / 48 | 31.6 / 32 | 90.9 / 91 |
| -14 | 14 | 28.7 / 29 | 20.6 / 21 | 99.1 / 99 |
| -18 | 55 | 62.8 / 63 | 45.8 / 46 | 73.5 / 74 |
| -19 | 55 | 71.3 / 71 | 53.9 / 54 | 73.5 / 74 |
| -26 | 75 | 89.0 / 89 | 83.0 / 83 | 50.8 / 51 |
| -30 | 22 | 149.1 / 149 | 129.4 / 129 | 90.9 / 91 |
| -34 | 33 | 100.1 / 100 | 81.7 / 82 | 84.3 / 84 |
| -35 | 33 | 136.7 / 137 | 119.4 / 119 | 84.3 / 84 |
| -40 | 60 | 129.5 / 130 | 127.3 / 127 | 62.7 / 62 |
| -45 | 100 | 69.1 / 69 | 61.5 / 61 | 45.8 / 46 |
| -52 | 75 | 71.9 / 72 | 58.1 / 58 | 59.1 / 59 |

AL tolerance is ±10 % for all mixes except -2 (±5 %), printed p.4.

## Toroid parts (catalog printed p.5-13, p.64-65)

- 65 sizes and 377 part numbers transcribed with OD, ID, Ht (inches, converted exactly to mm),
  le, Ae, Ve and AL per mix. For every part le·Ae is within 5 % of Ve (`cargo test`).
- AL against µi·µ0·Ae/le lies between 0.82 and 1.19 for all parts, so no transcription error of
  a factor is present (the catalog AL includes the 5 % radius correction and production data).
- Dimensional tolerance per size class from printed p.4; coated limits = nominal ± tolerance.
- MLT, surface area and the single-layer / full-winding turn tables from printed p.64-65. Three
  catalog entries break the monotonic trend of the full-winding table (T106 AWG 14 "20",
  T201 AWG 13 "87", T225 AWG 19 "277") and are skipped.
- 16 sizes are not in the winding tables (T14A, T22, T27, T32, T40, T44C/D, T50C, T57, T57A, T69,
  T95B, T150A, T224C, T249, T400B). Their MLT and SA are estimated from a fit over the listed
  sizes (MLT = 1.312·(2·Ht + OD − ID) + 0.060 cm; SA = 1.422 × bare surface) and marked
  "estimated" in the data.

## Mix -26

| Item | Value in `data/` | Source | Status |
|---|---|---|---|
| µi | 75 | CAT p.9 [11], DS | matches |
| DC bias, catalog fit `sqrt((a+cH+eH²)/(1+bH+dH²))` | a 10090, b 5.05e-3, c 13.1, d 1.17e-3, e 0.0212 | CAT p.28 [30] | matches |
| DC bias, datasheet fit `1/(a+b·H^c)+d` | a 1.00e-2, b 9.70e-6, c 1.72, d 0 | DS "DC Saturation" | **different fit from CAT**, see note 1 |
| %µ at 50 Oe | nominal 55.2 %, minimum 47.4 % | DS | the DS fit gives 55.22 %, the CAT fit gives 50.84 % |
| Core loss `f/(a/B³+b/B^2.3+c/B^1.65)+d·B²·f²` | a 1e9, b 1.1e8, c 1.9e6, d 1.9e-13 | CAT p.28 [30], DS | matches; 140 G / 100 kHz gives 83.0 mW/cm³ (DS: 83 nominal, 95 max) |
| Core loss units | B = peak AC flux density [G], f [Hz], result [mW/cm³] | DS | matches |
| B convention | B (peak-to-peak) = 2·Bpk | CAT glossary p.67 [69] | the tool uses Bpk = ΔB/2 |
| Temperature rise | ΔT = 1.000·(P[mW]/SA[cm²])^0.833 | CAT p.37 [39] (design software defaults) | matches; reproduces the CAT winding table (T90: 1.88 W on 22.4 cm² → 40 °C) |
| AL tolerance | ±10 % | CAT p.4 [6], DS | matches |
| DC curve tolerance | typical +20 % / −10 % | CAT p.4 [6] | not modelled; use the %µ multiplier |
| Core loss tolerance | typical 15 % | CAT p.4 [6] | not modelled |

## T90-26

| Item | Value in `data/` | Source | Status |
|---|---|---|---|
| OD / ID / HT nominal | 22.86 / 13.97 / 9.53 mm | DS, CAT p.9 [11] | matches |
| Coated limits | OD ≤ 23.37, ID ≥ 13.46, HT ≤ 10.16 mm | DS | matches |
| Dimensional tolerance | OD ±0.020 in, ID ±0.020 in, HT ±0.025 in | CAT p.4 [6] (T80–T141) | matches |
| AL | 70 nH/N² | DS, CAT p.9 [11] | matches |
| le, Ae, Ve | 5.78 cm, 0.395 cm², 2.28 cm³ | DS, CAT p.9 [11] | matches; le·Ae = 2.283 cm³ |
| WA | 1.42 cm² | DS | matches π/4·ID_min² |
| SA | 21.0 cm² | DS | **CAT p.64–65 lists 22.4 cm²**, see note 2 |
| MLT | 3.70 cm | DS | **CAT p.64–65 lists 3.64 cm**, see note 2 |
| Winding table | single layer / full winding, Rdc at 20 °C | DS | Rdc reproduced within 0.3 % from MLT 3.70 cm and AWG diameters |

## Design report

All values in the requirement table are reproduced within 0.5 % (`cargo test`):

| Case | Report | Engine |
|---|---|---|
| Single, 35 turns, buck 16.8→8.4 V, Ipk = 2.5 A | L0 85.75 µH, H 19.02 Oe, %µ 82.52, Leff 70.76 µH, K 0.594 | 85.75, 19.023, 82.520, 70.760, 0.5936 |
| Single, 44 turns, buck | K 0.406 | 0.4063 (first step) |
| Single, 44 turns, boost 10→30 V | H 76.53 Oe, Leff 50.0 µH, K 0.400 | 76.529, 50.004, 0.4000 |
| Stack, 26 turns, AL 140, buck | Leff 83.99 µH, K 0.500 | 83.994, 0.5000 |
| Stack, 26 turns, AL 140, boost | first step 51.51 µH; converged 51.69 µH, K 0.387, Ipk 7.96 A | 51.508; 51.694, 0.3869, 7.956 |
| Stack, 26 turns, AL 126 | buck K 0.558; boost K 0.436, Ipk 8.12 A | 0.5582; 0.4357, 8.119 (converged) |
| L–I crossing, single 44 vs stack 26 | about 6.6 A | 6.624 A |

## Near field (PCB & EMI page)

`core/src/field.rs`: Biot-Savart for the winding, surface magnetic charges for the core, a thin
conducting sheet for the plane. `cargo test` repeats these checks.

| Check | Reference | Difference |
|---|---|---|
| Field of a loop around a µr 1 and µr 50 ring, 12 points | axisymmetric finite elements, `docs/field_reference.py` (two meshes agree within 0.05 %) | ≤ 1.6 % |
| Normal flux through the core surface of a real winding | zero net flux | 0.8 % |
| L from the solved flux linkage, 2xT90-26, 26 turns | catalog AL·N², corrected for the catalog Ae | < 5 % |
| Sheet with a finite size and conductivity | infinite conducting plane at 5, 50 and 500 kHz | < 1.5 % |

The complete inductor (2xT90-26, 26 turns, gap, leads, core at µr 49.7) was also solved with a second
method that shares no code with the engine: finite volumes for the reduced scalar potential,
`docs/winding_reference.py`. Coupling into six loops on the board:

| Arrangement | Difference |
|---|---|
| Flat (three kinds of wire ends) and upright, no plane, 24 values of 3.5 to 2570 pH | ≤ 2.5 %, or 0.2 pH for the smallest |
| Flat, two kinds of wire ends, ideal plane 1.6 mm below, 12 values | ≤ 6 %, or 0.2 pH for the smallest |

Halving the cells of the plane grid once more changes the coupling on an 80 x 60 mm board by less than
0.3 dB. Not checked against a measurement.

The AC resistance is checked against Dowell's limits (1 at low frequency, one-layer and multilayer
values), the duty-cycle factor of the eddy term against the mean square of dB/dt.

## Notes

1. **Two different DC-bias fits.** The catalog fit (used in the report) and the T90-26
   datasheet fit are different curves. At 50 Oe the catalog fit gives 50.8 %, 4.4 points
   below the datasheet nominal of 55.2 %. At the report's operating points the gap is smaller
   but not zero (for example at 19.02 Oe: 82.5 % vs 86.7 %). The tool keeps the catalog fit
   as the default so results match the report, and offers the datasheet fit as an option.
   For a worst-case check, the %µ multiplier scales the curve to the datasheet minimum of
   47.4 % at 50 Oe: 47.4/55.2 = 0.859 on the datasheet fit, 47.4/50.84 = 0.932 on the catalog
   fit.
2. **MLT and surface area.** The T90-26 datasheet (3.70 cm, 21.0 cm²) and the catalog
   winding tables (3.64 cm, 22.4 cm²) differ by 1.6 % and 6.7 %. The datasheet values are used.
   Both can be overridden per design in the JSON or by measurement.
3. **"102 passes" reference.** 102 is the datasheet *full winding* count for 0.8 mm (AWG 20)
   wire, i.e. a multi-layer winding that leaves 45 % of the ID open. A single layer on the
   inner circumference holds 39 turns (datasheet) or about 46 passes of 0.86 mm overall
   wire (geometry). Two strands × 26 turns = 52 passes therefore need two layers on the inside.
   The tool shows both limits; only the full-winding limit is an acceptance check.
4. **First step vs converged.** The report evaluates each case once, with Ipk taken from the
   target K (Ipk = IL·(1 + K/2)). The tool shows that step and the self-consistent result.
   For example, single core 44 turns buck: first step K 0.406, converged K 0.400;
   single core 35 turns buck: first step 0.594, converged 0.601.
5. **K definition.** The TPS55289 datasheet sizes the inductor so the peak-to-peak ripple is
   compared with the largest average inductor current of the mode. The tool reports that
   mode K (ΔI_max / IL_max over the operating area) and the point K = ΔI / IL separately.
   In boost at Vout = 30 V the point K is largest at Vin = 16.8 V (IL is smallest there) while
   ΔI and Ipk are largest at Vin = 10 V.
6. **Report question "why 6 A and not 6.67 A?"** The SLVA535B boost formula
   L ≥ Vin²·(Vout − Vin) / (fsw·K·Iout·Vout²) uses Iout·Vout/Vin, the input current of a
   lossless converter. With η = 0.9 the real inductor current is 6.67 A; the tool always uses
   Pout / (η·Vin).
7. **Winding layout (core drawing).** The drawing places every pass (turns × strands) on the
   inner circumference, layer by layer: layer k holds floor(2π·r_k / o) conductors with
   r_k = (ID_min,coated − o)/2 − (k − 1)·o, where o is the overall wire diameter, while
   r_k ≥ o/2 (closer to the centre, conductors on opposite sides of the hole would overlap), so
   layer 1 is the single-layer capacity above, and a hole narrower than 2·o holds no layer and
   has a single-layer capacity of 0. 2xT90-26, 26 turns of 2 × 0.8 mm (o = 0.86 mm, coated
   ID 13.46 mm): layer 1 holds 46 of 46 passes, layer 2 holds 6 of 39, and a 10.02 mm hole is
   left. This is ideal geometry for the picture; the acceptance check stays the catalog
   full-winding count.
8. **Waveforms.** The overview and the report draw the ideal CCM waveform of an operating
   point from its converged solution: a triangle between Ivalley and Ipk with the on-time D·T,
   and the inductor voltage Vin − Vout / −Vout (buck) or Vin / Vin − Vout (boost). The current
   uses one inductance (L at Ipk), so ripple and peak are exactly the operating-point results.
   The change of %µ over the ripple is shown separately on the DC-bias curve (valley, average
   and peak current). Switch states follow TPS55289 section 7.3.11: in buck or boost mode one
   high-side MOSFET stays on.
9. **Copper and core temperature.** By default the copper runs at ambient + rise:
   T = Ta + ΔT(P_core + Irms²·Rdc(T)), solved by fixed-point iteration from Ta. The rise grows
   slower than T (exponent 0.833 below 1), so the iteration climbs to the fixed point.
   T106-26, 40 turns of 2 × 0.8 mm, boost 10→30 V at 2 A: with the copper fixed at 20 °C,
   Rdc 30.80 mΩ and ΔT 30.40 °C (the 0.1.x result); at Ta 25 °C the copper settles at
   58.18 °C, Rdc 35.42 mΩ and ΔT 33.18 °C; at Ta 45 °C ΔT is 34.73 °C. An independent Python
   implementation gives the same values, and `cargo test` checks them. Ambient 25 °C, ΔT 40 °C
   and %µ 40 % are the defaults of the Micrometals design software (CAT printed p.37). The
   catalog asks for a thermal-aging evaluation of designs at or above 75 °C and advises against
   designs whose core loss exceeds the copper loss, as aging raises the eddy-current loss (CAT
   printed p.3). Both are shown as information: the core temperature at the point with the
   highest rise, the loss ratio as the highest over the points whose core reaches 75 °C, else at
   the hottest point. Same design: Ta 25 °C, no point reaches 75 °C, ratio 0.309 at the hottest
   point (10→30 V, 58.2 °C); Ta 45 °C, highest ratio 0.428 at 11.4→30 V (core 75.1 °C). With
   2 × T90-26, N 26 at Ta 50 °C the hottest point (10→30 V, 85.1 °C) has 0.623 but a point at 75 °C or
   more has 2.21 (16.8→30 V, 75.8 °C), which gets the note. A point whose rise has no finite
   value (no copper area, no peak-current solution, a runaway with a rise exponent above 1) or
   whose iteration has not settled after 100 steps (rise of the order of 1e5 °C or more: with
   2 × T90-26, N 26 at 10→30 V and 2 A, 2 × 0.095 mm wire with a 0.02 mm build settles at
   88 725 °C, 0.090 mm does not) gets an infinite copper temperature and rise and fails the
   rise check.
10. **AL tolerance.** CAT gives the AL tolerance per material (printed p.4): ±10 %, mix -2 ±5 %.
    Parts of the catalog family, and user parts without their own value, take it from their
    material.
