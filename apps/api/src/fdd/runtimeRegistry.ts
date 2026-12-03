const EXECUTABLE_FDD_ALGORITHM_KEYS = new Set<string>([
  "chiller_low_chw_delta_t",
  "chiller_chw_flow_proving_fault",
  "chiller_cooling_load_plausibility",
  "chiller_status_consistency",
  "chiller_ch_01_commanded_fails_to_start",
  "chiller_ch_02_uncommanded_operation",
  "chiller_ch_03_abnormal_shutdown",
  "chiller_ch_04_running_no_cooling_output",
  "chiller_ch_06_loading_response_fault",
  "chiller_ch_07_unloading_failure",
  "chiller_ch_08_high_chw_supply_temp",
  "chiller_ch_09_low_chw_supply_temp",
  "chiller_ch_10_insufficient_capacity",
  "chiller_ch_11_chw_supply_temp_hunting",
  "chiller_ch_18_evaporator_heat_transfer_degradation",
  "chiller_ch_19_chw_freezing_risk",
  "chiller_ch_20_chw_flow_while_off",
  "chiller_ch_21_reversed_chw_delta_t",
  "chiller_ch_22_high_condenser_entering_water_temp",
  "chiller_ch_23_low_condenser_entering_water_temp",
  "chiller_ch_26_condenser_heat_transfer_degradation",
  "chiller_ch_29_low_condenser_water_delta_t",
  "chiller_ch_30_high_condenser_water_delta_t",
  "chiller_ch_47_low_chw_setpoint",
  "chiller_ch_48_high_chw_setpoint",
  "chiller_ch_58_heat_balance_sensor_consistency",
  "sensor_chw_supply_temp_flatline",
  "sensor_chw_return_temp_flatline",
  "sensor_chw_flow_flatline",
  "chiller_low_cop_detection"
]);

export function hasExecutableFddEvaluator(algorithmKey: string): boolean {
  return EXECUTABLE_FDD_ALGORITHM_KEYS.has(algorithmKey);
}

export function isExecutableFddAlgorithm(algorithm: {
  scope: string;
  algorithmKey: string;
  deployableRuntime: boolean;
}): boolean {
  return algorithm.scope === "global_builtin"
    && algorithm.deployableRuntime
    && hasExecutableFddEvaluator(algorithm.algorithmKey);
}

export function executableFddAlgorithmKeys(): string[] {
  return [...EXECUTABLE_FDD_ALGORITHM_KEYS].sort();
}
