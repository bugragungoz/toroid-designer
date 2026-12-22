// Mirrors of the toroid-core serde types (only the fields the UI reads).

export interface DcBiasFit { id: string; label: string; model: string; source: string; [k: string]: unknown }
export interface Material {
  id: string; name: string; vendor: string; mu_i: number; color_code: string; description?: string; al_tolerance_pct: number;
  dc_bias: DcBiasFit[];
  dc_bias_check?: { h_oe: number; nominal_pct: number; min_pct: number | null; source: string } | null;
  /** Check point of the catalog fit when it differs from `dc_bias_check` (mix -26). */
  dc_bias_check_catalog?: { h_oe: number; nominal_pct: number; min_pct: number | null; source: string } | null;
  core_loss: { model: string; source?: string; [k: string]: unknown };
  core_loss_check?: { bpk_g: number; f_hz: number; nominal_mw_cm3: number; max_mw_cm3: number; source: string } | null;
  /** aging_c: core temperature from which the data asks for a thermal aging evaluation [C]. */
  thermal: { factor: number; exponent: number; source: string; aging_c?: number | null; aging_source?: string };
}
export interface CoreShape {
  id: string; shape: string; material: string;
  od_mm: number; id_mm: number; ht_mm: number;
  od_max_coated_mm?: number | null; id_min_coated_mm?: number | null; ht_max_coated_mm?: number | null;
  tol_in: { od: number; id: number; ht: number };
  al_nh: number; al_tol_pct: number; le_cm: number; ae_cm2: number; ve_cm3: number;
  wa_cm2?: number | null; sa_cm2: number; mlt_cm: number; mass_g?: number | null;
  winding_table?: unknown; sources: Record<string, string>;
}
export interface Library { materials: Material[]; cores: CoreShape[]; errors: string[] }

export interface Wire { diameter_mm: number; strands: number; build_mm: number }
export interface Design {
  name: string; material: Material; core: CoreShape; stack: number; turns: number;
  al_override_nh: number | null; al_tol_pct: number; bias_fit: string; mu_factor: number;
  wire: Wire; cu_temp_c: number; mlt_override_cm: number | null; sa_override_cm2: number | null;
  /** Rdc at ambient + temperature rise (iterated) instead of at `cu_temp_c`. */
  cu_temp_auto: boolean;
  /** AC resistance for the ripple and the triangular flux in the core loss. */
  ac_loss: boolean;
}
export type Topology = 'fsbb' | 'buck' | 'boost';
export interface Converter {
  topology: Topology;
  vin_min: number; vin_max: number; vout_min: number; vout_max: number; iout_max: number; p_max: number;
  fsw_hz: number; eta_boost: number; ocp_a: number; k_buck_max: number; k_boost_max: number;
  dt_max_c: number; j_max_a_mm2: number; mu_min_pct: number;
  /** Ambient temperature [C]. */
  t_amb_c: number;
}
export interface OperatingPoint { vin: number; vout: number; iout: number }
export type Seed = { kind: 'target_k' } | { kind: 'l0' } | { kind: 'ipk'; value: number };
export interface SolveOptions { seed: Seed; iterate: boolean; tol: number; max_iter: number }
export interface Grid { n_vin: number; n_vout: number }

export interface Step {
  iter: number; ipk: number; h_oe: number; mu_pct: number; mu_eff: number; l_uh: number;
  di: number; k: number; ipk_next: number; rel_change: number | null;
}
export type Mode = 'buck' | 'boost';
export interface Solution {
  op: OperatingPoint; mode: Mode; valid: boolean; duty: number; iout: number; pout: number; il: number; vton_vs: number;
  k_target: number; al_nh: number; l0_uh: number; steps: Step[]; converged: boolean;
  ipk: number; ivalley: number; di: number; k: number; h_oe: number; mu_pct: number; mu_eff: number; l_uh: number;
  irms: number; delta_b_g: number; bpk_g: number; core_loss_mw_cm3: number; p_core_mw: number;
  /** Copper temperature of the point [C] and Rdc at it [ohm]. */
  cu_temp_c: number; rdc_ohm: number;
  p_cu_mw: number; p_total_mw: number; dt_c: number;
  /** Ripple part of p_cu_mw and the Rac / Rdc used for it. */
  p_cu_ac_mw: number; rac_rdc: number;
  /** Core temperature: ambient + rise [C]. */
  t_core_c: number; j_a_mm2: number; energy_uj: number;
  h_ocp_oe: number; mu_ocp_pct: number; l_ocp_uh: number; skin_depth_mm: number;
}
export interface EffectiveCore {
  stack: number; al_nh: number; al_nominal_nh: number; le_cm: number; ae_cm2: number; ve_cm3: number;
  od_mm: number; id_mm: number; ht_mm: number; wa_cm2: number; mlt_cm: number; sa_cm2: number; mu_from_al: number;
}
export interface Winding {
  passes: number; overall_mm: number; inner_capacity: number; table_single_layer: number | null;
  table_full_winding: number | null; window_fill_pct: number; mlt_cm: number; length_m: number;
  area_mm2: number;
  /** Rdc at `rdc_temp_c`: the fixed copper temperature, or 20 C when the copper follows the rise. */
  rdc_ohm: number; rdc_temp_c: number; skin_depth_mm: number;
}
export interface At { vin: number; vout: number; value: number }
export interface ModeEnvelope {
  mode: Mode; points: number; il_max: At; di_max: At; k_mode: number; k_point_max: At; ipk_max: At;
  h_max: At; mu_min: At; l_min: At; p_core_max: At; p_cu_max: At; p_total_max: At; dt_max: At;
  /** Highest RMS current density (DC plus ripple) per copper area. */
  j_max: At;
}
export interface Envelope { buck: ModeEnvelope | null; boost: ModeEnvelope | null }
export interface ReferencePoints { buck_ripple: OperatingPoint; boost_current: OperatingPoint; boost_ripple: OperatingPoint }
export interface Check {
  id: string; label: string; value: number; limit: number; unit: string;
  /** 'le' | 'ge' | 'lt', or 'info' (information only, always passes). */
  rule: string; pass: boolean; at: string;
  /** Remark of an information check that reached its threshold; empty otherwise. */
  note?: string;
}
export interface LossSummary {
  reference: ReferencePoints; buck_ripple: Solution; boost_current: Solution; boost_ripple: Solution; custom: Solution;
  envelope: Envelope; winding: Winding; checks: Check[];
}
export interface MapResult {
  vin: number[]; vout: number[]; iout: number; valid: boolean[]; boost: boolean[];
  il: number[]; k: number[]; di: number[]; ipk: number[]; h_oe: number[]; mu_pct: number[]; l_uh: number[];
  bpk_g: number[]; p_core_mw: number[]; p_cu_mw: number[]; p_total_mw: number[]; dt_c: number[];
}
export interface SweepRow {
  turns: number; l0_uh: number; k_buck: number; k_boost: number; k_buck_ref: number; k_boost_ref: number;
  k_boost_ripple_ref: number; ipk_max: number; l_at_ipk_max_uh: number; h_max: number; mu_min_pct: number;
  p_total_max_mw: number; dt_max_c: number; passes: number; rdc_ohm: number;
}
export interface LiCurve { name: string; l0_uh: number; i: number[]; h_oe: number[]; mu_pct: number[]; l_uh: number[] }
export interface LiResult { curves: LiCurve[]; crossings: { a: number; b: number; i: number; l_uh: number }[] }
export interface MuCurve { id: string; label: string; h_oe: number[]; mu_pct: number[] }
export interface DataCheck { label: string; model: number; reference: number; unit: string; deviation_pct: number; source: string }

export interface FinderRow {
  core_id: string; shape: string; material: string; stack: number; turns: number; feasible: boolean;
  al_nh: number; l0_uh: number; k_buck: number; k_boost: number; ipk_max: number; l_at_ipk_uh: number;
  mu_min_pct: number; p_core_max_mw: number; p_cu_max_mw: number; p_total_max_mw: number; dt_max_c: number;
  j_a_mm2: number; passes: number; full_capacity: number | null; inner_capacity: number; od_mm: number;
  ht_mm: number; ve_cm3: number; all_pass: boolean; fails: string[];
}

/** One current on the DC-bias curve. */
export interface BiasPoint { i_a: number; h_oe: number; mu_pct: number; l_uh: number }
/** Ideal CCM waveform of one operating point (`waveform` command). */
export interface Waveform {
  mode: Mode; valid: boolean; periods: number; fsw_hz: number; period_us: number; duty: number; ton_us: number;
  il: number; ipk: number; ivalley: number; di: number; l_uh: number;
  /** Inductor voltage during the on-time and the off-time [V]. */
  v_on: number; v_off: number;
  /** Current vertices (valley, peak, valley, ...) and the voltage as a step function. */
  t_us: number[]; i_a: number[]; tv_us: number[]; v_v: number[];
  valley: BiasPoint; avg: BiasPoint; peak: BiasPoint;
  solution: Solution;
}
export interface WindingLayer { index: number; radius_mm: number; capacity: number; used: number }
/** Layer-by-layer winding inside the core hole (`winding_layout` command). */
export interface WindingLayout {
  turns: number; strands: number; passes: number; bare_mm: number; overall_mm: number;
  od_mm: number; id_mm: number; ht_mm: number;
  od_coated_max_mm: number; id_coated_min_mm: number; ht_coated_max_mm: number;
  stack: number; stack_ht_mm: number;
  /** Diameter available for the winding (coated minimum ID) [mm]. */
  id_wind_mm: number;
  layers: WindingLayer[];
  fits_inside: boolean;
  /** Free hole left in the middle after the inner layers [mm]. */
  hole_mm: number;
  table_full_winding: number | null; within_full_winding: boolean | null;
}

export type Mount = 'flat' | 'upright';
export type ReturnTurn = 'none' | 'face' | 'outside';
/** Placement of the inductor on its board (`field`, `field_compare` commands); see core/src/field.rs. */
export interface FieldSetup {
  board_w_mm: number; board_h_mm: number; x_mm: number; y_mm: number; rot_deg: number; mount: Mount;
  standoff_mm: number; gap_deg: number; return_turn: ReturnTurn;
  plane: boolean; plane_depth_mm: number; plane_cu_um: number; keepout: boolean; keepout_mm: number;
  victim: { x_mm: number; y_mm: number; w_mm: number; h_mm: number };
  map_z_mm: number;
}
export interface FieldGrid {
  nx: number; ny: number; x0_mm: number; y0_mm: number; dx_mm: number; dy_mm: number; b_ut: number[]; bz_ut: number[];
}
export interface Coupling { m_nh: number; v_mv: number; b_victim_ut: number; r10_mm: number | null }
export interface FieldResult {
  op: OperatingPoint; f_hz: number; di_a: number; i1_a: number; mu_r: number; skin_mm: number;
  coupling: Coupling; board: FieldGrid; section: FieldGrid;
  outline: {
    od_mm: number; id_mm: number; ht_mm: number; wound_od_mm: number; wound_id_mm: number; wound_ht_mm: number;
    zc_mm: number; pads: [[number, number], [number, number]];
  };
  r_mm: number[]; b_r_ut: number[];
}
export interface FieldVariant { mount: Mount; return_turn: ReturnTurn; plane: boolean; coupling: Coupling }
export interface CoreProfile { i_a: number; r_mm: number[]; h_oe: number[]; mu_pct: number[]; b_mt: number[] }
