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

## Notes

1. **Two different DC-bias fits.** The catalog fit (used in the report) and the T90-26
   datasheet fit are different curves. At 50 Oe the catalog fit gives 50.8 %, 4.4 points
   below the datasheet nominal of 55.2 %. At the report's operating points the gap is smaller
   but not zero (for example at 19.02 Oe: 82.5 % vs 86.7 %). The tool keeps the catalog fit
   as the default so results match the report, and offers the datasheet fit as an option.
   For a worst-case check, the %µ multiplier 47.4/55.2 = 0.859 scales the curve to the
   datasheet minimum at 50 Oe.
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
