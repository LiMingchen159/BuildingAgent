import { describe, expect, it } from "vitest";
import type { DerivedMetricInstance } from "../derivedMetrics.js";
import { evaluateFddRuleSample, materializerSortedSeries, type MaterializerNumericPoint } from "./evaluator.js";
import { seedFddAlgorithms } from "./library.js";
import { executableFddAlgorithmKeys } from "./runtimeRegistry.js";

const baseMs = Date.parse("2026-08-11T00:00:00.000Z");

function testInstance(metricKey: string, parameters: Record<string, number>): DerivedMetricInstance {
  return {
    instanceId: `metric_${metricKey}`,
    projectId: "project_alpha",
    definitionId: `def_${metricKey}`,
    versionId: `ver_${metricKey}`,
    metricKey,
    metricType: "fdd_rule",
    entityId: "CH-01",
    displayName: metricKey,
    formulaVersion: "1.0.0",
    formula: "test formula",
    status: "active",
    createdAt: new Date(baseMs).toISOString(),
    updatedAt: new Date(baseMs).toISOString(),
    metadata: {
      fddParameters: Object.entries(parameters).map(([key, value]) => ({
        key,
        value,
        reason: "test"
      }))
    },
    dependencies: []
  };
}

function constantSeries(value: number): MaterializerNumericPoint[] {
  return materializerSortedSeries(new Map(
    [0, 5, 10].map((minutes) => [
      new Date(baseMs + minutes * 60_000).toISOString(),
      value
    ])
  ));
}

function sampledSeries(values: number[], intervalMinutes = 5): MaterializerNumericPoint[] {
  return materializerSortedSeries(new Map(
    values.map((value, index) => [
      new Date(baseMs + index * intervalMinutes * 60_000).toISOString(),
      value
    ])
  ));
}

function latestInputs(seriesByRole: Map<string, MaterializerNumericPoint[]>): Record<string, number> {
  const inputs: Record<string, number> = {};
  for (const [role, series] of seriesByRole) {
    inputs[role] = series[series.length - 1]!.value;
  }
  return inputs;
}

describe("FDD evaluator", () => {
  it("has a non-fallback evaluator path for every registered runtime algorithm", () => {
    for (const algorithmKey of executableFddAlgorithmKeys()) {
      const evaluation = evaluateFddRuleSample(testInstance(algorithmKey, {}), {}, new Map(), baseMs, 60);
      expect(evaluation.reason, algorithmKey).not.toBe("No executable FDD rule evaluator is available for this algorithm.");
    }
  });

  it("publishes exactly CH-01 through CH-58 from the source-specific v1.3.0 library", () => {
    const chillerRules = seedFddAlgorithms().filter((algorithm) => algorithm.equipmentType === "chiller" && /^CH-\d{2} /u.test(algorithm.name));
    expect(chillerRules).toHaveLength(58);
    expect(chillerRules.every((algorithm) => algorithm.version === "v1.3.0")).toBe(true);
    expect(chillerRules.every((algorithm) => algorithm.sourcePaperId?.includes("98111e5d8229644c73da9dcef122990199c8f5614eb528cf32331a6670a3c0a8"))).toBe(true);

    const heatBalance = chillerRules.find((algorithm) => algorithm.name.startsWith("CH-58 "));
    expect(heatBalance).toMatchObject({
      algorithmKey: "chiller_ch_58_heat_balance_sensor_consistency",
      method: "rule_based",
      version: "v1.3.0"
    });
    expect(heatBalance?.parameters.find((parameter) => parameter.key === "water_specific_heat")).toMatchObject({ defaultValue: 4.18, editable: false });
    expect(heatBalance?.parameters.find((parameter) => parameter.key === "water_density")).toMatchObject({ defaultValue: 1000, editable: false });
    expect(Object.fromEntries(heatBalance?.requiredPoints.map((point) => [point.slot, point.acceptableUnits]) ?? [])).toMatchObject({
      chw_return_temp: ["C"],
      chw_supply_temp: ["C"],
      chw_flow_rate: ["m3/h"],
      cw_return_temp: ["C"],
      cw_supply_temp: ["C"],
      cw_flow_rate: ["m3/h"],
      chiller_power: ["kW"]
    });

    const configurableRule = chillerRules.find((algorithm) => algorithm.algorithmKey === "chiller_ch_12_insufficient_chw_flow");
    expect(configurableRule).toMatchObject({ definitionStatus: "requires_configuration", deployableRuntime: false });
    expect(chillerRules.find((algorithm) => algorithm.algorithmKey === "chiller_ch_49_chw_setpoint_reset_failure")).toMatchObject({ definitionStatus: "requires_review", deployableRuntime: false });
    expect(chillerRules.every((algorithm) => algorithm.deployableRuntime === (algorithm.definitionStatus === "implementation_ready"))).toBe(true);

    const runtimeKeys = executableFddAlgorithmKeys();
    expect(chillerRules.every((algorithm) => runtimeKeys.includes(algorithm.algorithmKey) === (algorithm.definitionStatus === "implementation_ready"))).toBe(true);
    expect(runtimeKeys).not.toContain("chiller_ch_12_insufficient_chw_flow");
    expect(runtimeKeys).not.toContain("chiller_ch_49_chw_setpoint_reset_failure");
    expect(runtimeKeys).not.toContain("chiller_ch_51_heat_balance_sensor_consistency");
    expect(runtimeKeys).toContain("chiller_ch_58_heat_balance_sensor_consistency");
    expect(runtimeKeys).not.toContain("chiller_ch_35_refrigerant_undercharge_or_leak");
    expect(runtimeKeys).not.toContain("chiller_ch_39_compressor_overload");
    expect(runtimeKeys).not.toContain("chiller_ch_50_cw_differential_pressure_sensor_fault");
  });

  it("evaluates CH-58 with the v1.3.0 heat-balance units, sign, and threshold", () => {
    const instance = testInstance("chiller_ch_58_heat_balance_sensor_consistency", {
      window_minutes: 10,
      heat_balance_epsilon: 0.2
    });
    const seriesByRole = new Map<string, MaterializerNumericPoint[]>([
      ["chw_return_temp", constantSeries(12)],
      ["chw_supply_temp", constantSeries(6)],
      ["chw_flow_rate", constantSeries(100)],
      ["cw_return_temp", constantSeries(25)],
      ["cw_supply_temp", constantSeries(30)],
      ["cw_flow_rate", constantSeries(100)],
      ["chiller_power", constantSeries(200)]
    ]);

    const evaluation = evaluateFddRuleSample(instance, latestInputs(seriesByRole), seriesByRole, baseMs + 10 * 60_000, 60);

    expect(evaluation.status).toBe("fault");
    expect(evaluation.derivedValues?.waterHeatFactor).toBeCloseTo(1000 * 4.18 / 3600);
    expect(evaluation.derivedValues?.qEvaporator).toBeCloseTo((1000 * 4.18 / 3600) * 100 * 6);
    expect(evaluation.derivedValues?.qCondenser).toBeCloseTo((1000 * 4.18 / 3600) * 100 * 5);
    expect(evaluation.derivedValues?.heatBalanceError).toBeCloseTo(
      Math.abs((1000 * 4.18 / 3600) * 100 * 5 - (1000 * 4.18 / 3600) * 100 * 6 - 200)
      / ((1000 * 4.18 / 3600) * 100 * 5)
    );
  });

  it("evaluates CH-41 compressor current independently from compressor power", () => {
    const instance = testInstance("chiller_ch_41_high_compressor_current", {
      window_minutes: 10,
      compressor_current_high: 500
    });
    const seriesByRole = new Map<string, MaterializerNumericPoint[]>([
      ["compressor_current", constantSeries(650)]
    ]);

    const evaluation = evaluateFddRuleSample(instance, latestInputs(seriesByRole), seriesByRole, baseMs + 10 * 60_000, 60);

    expect(evaluation.status).toBe("fault");
    expect(evaluation.derivedValues?.compressor_current).toBe(650);
    expect(evaluation.derivedValues?.compressor_current_high).toBe(500);
  });

  it("uses adjacent samples and OR response semantics for CH-06", () => {
    const instance = testInstance("chiller_ch_06_loading_response_fault", { window_minutes: 5 });
    const seriesByRole = new Map<string, MaterializerNumericPoint[]>([
      ["load_command", sampledSeries([0, 10, 20])],
      ["load_actual", sampledSeries([0, 5, 10])],
      ["chiller_power", sampledSeries([100, 100, 100])]
    ]);

    const evaluation = evaluateFddRuleSample(instance, latestInputs(seriesByRole), seriesByRole, baseMs + 10 * 60_000, 60);

    expect(evaluation.status).toBe("fault");
    expect(evaluation.derivedValues).toMatchObject({ loadCommandDelta: 10, loadActualDelta: 5, chillerPowerDelta: 0 });
  });

  it("keeps Element's 5/9 status enum project-scoped", () => {
    const baseInstance = testInstance("chiller_ch_01_commanded_fails_to_start", {
      window_minutes: 5,
      power_on_threshold_kw: 0.1
    });
    const seriesByRole = new Map<string, MaterializerNumericPoint[]>([
      ["chiller_command", constantSeries(1)],
      ["chiller_status", constantSeries(9)],
      ["chiller_power", constantSeries(0)]
    ]);

    const generic = evaluateFddRuleSample(baseInstance, latestInputs(seriesByRole), seriesByRole, baseMs + 10 * 60_000, 60);
    const element = evaluateFddRuleSample(
      { ...baseInstance, projectId: "project_element" },
      latestInputs(seriesByRole),
      seriesByRole,
      baseMs + 10 * 60_000,
      60
    );

    expect(generic.status).toBe("ok");
    expect(element.status).toBe("fault");
  });

  it("uses a one-hour observation window independently from CH-11 persistence", () => {
    const times = [0, 10, 20, 30, 40, 50, 60, 65, 70];
    const series = (values: number[]) => materializerSortedSeries(new Map(values.map((value, index) => [
      new Date(baseMs + times[index]! * 60_000).toISOString(),
      value
    ])));
    const instance = testInstance("chiller_ch_11_chw_supply_temp_hunting", {
      window_minutes: 10,
      observation_window_minutes: 60,
      crossing_count_min: 3,
      supply_temp_std_threshold: 1
    });
    const seriesByRole = new Map<string, MaterializerNumericPoint[]>([
      ["chw_supply_temp", series([4, 8, 4, 8, 4, 8, 4, 8, 4])],
      ["chw_supply_temp_setpoint", series(times.map(() => 6))]
    ]);

    const evaluation = evaluateFddRuleSample(instance, latestInputs(seriesByRole), seriesByRole, baseMs + 70 * 60_000, 60);

    expect(evaluation.status).toBe("fault");
    expect(evaluation.derivedValues?.observationWindowMinutes).toBe(60);
    expect(evaluation.derivedValues?.crossings).toBeGreaterThanOrEqual(3);
  });

  it("requires both chiller and corresponding pump on for the CH-52 zero-flow branch", () => {
    const instance = testInstance("chiller_ch_52_chw_flow_sensor_fault", {
      window_minutes: 10,
      flow_min: 0,
      flow_max: 100,
      flow_delta_epsilon: 0.02
    });
    const baseSeries = [
      ["chw_flow_rate", sampledSeries([1, 0], 10)],
      ["chiller_status", sampledSeries([1, 1], 10)]
    ] as const;
    const pumpOff = new Map<string, MaterializerNumericPoint[]>([
      ...baseSeries,
      ["chw_pump_status", sampledSeries([0, 0], 10)]
    ]);
    const pumpOn = new Map<string, MaterializerNumericPoint[]>([
      ...baseSeries,
      ["chw_pump_status", sampledSeries([1, 1], 10)]
    ]);

    const offEvaluation = evaluateFddRuleSample(instance, latestInputs(pumpOff), pumpOff, baseMs + 10 * 60_000, 60);
    const onEvaluation = evaluateFddRuleSample(instance, latestInputs(pumpOn), pumpOn, baseMs + 10 * 60_000, 60);

    expect(offEvaluation.derivedValues?.zeroWhileRunning).toBe(0);
    expect(onEvaluation.derivedValues?.zeroWhileRunning).toBe(1);
  });

  it("evaluates CH-56 range faults independently of the positive-flow zero-pressure branch", () => {
    const instance = testInstance("chiller_ch_56_chw_differential_pressure_sensor_fault", {
      window_minutes: 5,
      chw_dp_min: 0,
      chw_dp_max: 1000,
      dp_delta_epsilon: 0.05
    });
    const seriesByRole = new Map<string, MaterializerNumericPoint[]>([
      ["chw_flow_rate", sampledSeries([0, 0, 0])],
      ["chw_differential_pressure", sampledSeries([2000, 2100, 2200])]
    ]);

    const evaluation = evaluateFddRuleSample(instance, latestInputs(seriesByRole), seriesByRole, baseMs + 10 * 60_000, 60);

    expect(evaluation.status).toBe("fault");
    expect(evaluation.derivedValues?.positiveFlowZeroPressure).toBe(0);
  });

  it("uses the explicit v1.3 CH-01/02 predicates with Element 5=ON and 9=OFF status codes", () => {
    const failsToStart = {
      ...testInstance("chiller_ch_01_commanded_fails_to_start", {
        window_minutes: 5,
        power_on_threshold_kw: 0.1
      }),
      projectId: "project_element"
    };
    const statusOnWithLowPower = new Map<string, MaterializerNumericPoint[]>([
      ["chiller_command", constantSeries(1)],
      ["chiller_status", constantSeries(5)],
      ["chiller_power", constantSeries(0)]
    ]);
    const statusOnEvaluation = evaluateFddRuleSample(
      failsToStart,
      latestInputs(statusOnWithLowPower),
      statusOnWithLowPower,
      baseMs + 10 * 60_000,
      60
    );
    expect(statusOnEvaluation.status).toBe("ok");

    const statusOffWithLowPower = new Map<string, MaterializerNumericPoint[]>([
      ["chiller_command", constantSeries(1)],
      ["chiller_status", constantSeries(9)],
      ["chiller_power", constantSeries(0)]
    ]);
    const failsToStartEvaluation = evaluateFddRuleSample(
      failsToStart,
      latestInputs(statusOffWithLowPower),
      statusOffWithLowPower,
      baseMs + 10 * 60_000,
      60
    );
    expect(failsToStartEvaluation.status).toBe("fault");
    expect(failsToStartEvaluation.derivedValues).toMatchObject({ statusOn: 0, chillerPower: 0, powerOnThresholdKw: 0.1 });

    const uncommanded = {
      ...testInstance("chiller_ch_02_uncommanded_operation", {
        window_minutes: 5,
        power_on_threshold_kw: 0.1
      }),
      projectId: "project_element"
    };
    const statusOnPowerLow = new Map<string, MaterializerNumericPoint[]>([
      ["chiller_command", constantSeries(0)],
      ["chiller_status", constantSeries(5)],
      ["chiller_power", constantSeries(0)]
    ]);
    const statusOnUncommanded = evaluateFddRuleSample(
      uncommanded,
      latestInputs(statusOnPowerLow),
      statusOnPowerLow,
      baseMs + 10 * 60_000,
      60
    );
    expect(statusOnUncommanded.status).toBe("fault");

    const statusOffPowerHigh = new Map<string, MaterializerNumericPoint[]>([
      ["chiller_command", constantSeries(0)],
      ["chiller_status", constantSeries(9)],
      ["chiller_power", constantSeries(1)]
    ]);
    const powerOnUncommanded = evaluateFddRuleSample(
      uncommanded,
      latestInputs(statusOffPowerHigh),
      statusOffPowerHigh,
      baseMs + 10 * 60_000,
      60
    );
    expect(powerOnUncommanded.status).toBe("fault");
  });

  it("confirms CH-01 and CH-02 level conditions across two 15-minute polls and clears on recovery", () => {
    const cases = [
      {
        key: "chiller_ch_01_commanded_fails_to_start",
        fault: { chiller_command: 1, chiller_status: 0, chiller_power: 0 },
        recovered: { chiller_command: 1, chiller_status: 1, chiller_power: 120 }
      },
      {
        key: "chiller_ch_02_uncommanded_operation",
        fault: { chiller_command: 0, chiller_status: 1, chiller_power: 120 },
        recovered: { chiller_command: 0, chiller_status: 0, chiller_power: 0 }
      }
    ] as const;
    for (const testCase of cases) {
      const instance = testInstance(testCase.key, { window_minutes: 5, power_on_threshold_kw: 0.1 });
      const series = (values: Record<string, number>, times: number[]) => new Map<string, MaterializerNumericPoint[]>(
        Object.entries(values).map(([role, value]) => [
          role,
          materializerSortedSeries(new Map(times.map((minutes) => [new Date(baseMs + minutes * 60_000).toISOString(), value])))
        ])
      );
      const firstSeries = series(testCase.fault, [0]);
      const first = evaluateFddRuleSample(instance, latestInputs(firstSeries), firstSeries, baseMs, 15 * 60);
      expect(first.status, testCase.key).toBe("ok");
      expect(first.valueNum, testCase.key).toBe(0);
      expect(first.derivedValues).toMatchObject({
        conditionPersistencePending: 1,
        conditionPersistenceLatched: 0,
        conditionPersistenceFaultSampleCount: 1
      });

      const secondSeries = series(testCase.fault, [0, 15]);
      const second = evaluateFddRuleSample(
        instance,
        latestInputs(secondSeries),
        secondSeries,
        baseMs + 15 * 60_000,
        15 * 60,
        { sampleMs: baseMs, status: first.status, ...(first.derivedValues ? { derivedValues: first.derivedValues } : {}) }
      );
      expect(second.status, testCase.key).toBe("fault");
      expect(second.valueNum, testCase.key).toBe(1);
      expect(second.derivedValues).toMatchObject({
        cadenceAwareConditionPersistence: 1,
        conditionPersistencePending: 0,
        conditionPersistenceLatched: 1,
        conditionPersistenceFaultSampleCount: 2,
        conditionPersistenceElapsedMinutes: 15
      });

      const recoveredSeries = series(testCase.recovered, [30]);
      const recovered = evaluateFddRuleSample(
        instance,
        latestInputs(recoveredSeries),
        recoveredSeries,
        baseMs + 30 * 60_000,
        15 * 60,
        {
          sampleMs: baseMs + 15 * 60_000,
          status: second.status,
          ...(second.derivedValues ? { derivedValues: second.derivedValues } : {})
        }
      );
      expect(recovered.status, testCase.key).toBe("ok");
      expect(recovered.valueNum, testCase.key).toBe(0);
      expect(recovered.derivedValues).toMatchObject({ conditionPersistencePending: 0, conditionPersistenceLatched: 0 });
    }
  });

  it("confirms and latches a CH-03 status ON-to-OFF edge without requiring an alarm", () => {
    const instance = {
      ...testInstance("chiller_ch_03_abnormal_shutdown", {
        window_minutes: 5
      }),
      projectId: "project_element"
    };
    const pollSeries = (...values: number[]): MaterializerNumericPoint[] => materializerSortedSeries(new Map(
      values.map((value, index) => [new Date(baseMs + index * 15 * 60_000).toISOString(), value])
    ));
    const pendingSeries = new Map<string, MaterializerNumericPoint[]>([
      ["chiller_command", pollSeries(1, 1)],
      ["chiller_status", pollSeries(5, 9)],
      ["chiller_alarm", pollSeries(0, 0)]
    ]);
    const pending = evaluateFddRuleSample(
      instance,
      latestInputs(pendingSeries),
      pendingSeries,
      baseMs + 15 * 60_000,
      15 * 60
    );
    expect(pending.status).toBe("ok");
    expect(pending.valueNum).toBe(0);
    expect(pending.derivedValues).toMatchObject({
      edgeEventPending: 1,
      edgeEventLatched: 0,
      edgeEventLowSampleCount: 1,
      edgeEventElapsedMinutes: 0
    });

    const confirmedSeries = new Map<string, MaterializerNumericPoint[]>([
      ["chiller_command", pollSeries(1, 1, 1)],
      ["chiller_status", pollSeries(5, 9, 9)],
      ["chiller_alarm", pollSeries(0, 0, 0)]
    ]);
    const evaluation = evaluateFddRuleSample(
      instance,
      latestInputs(confirmedSeries),
      confirmedSeries,
      baseMs + 30 * 60_000,
      15 * 60
    );

    expect(evaluation.status).toBe("fault");
    expect(evaluation.valueNum).toBe(1);
    expect(evaluation.quality).toBe("good");
    expect(evaluation.derivedValues).toMatchObject({
      statusOn: 0,
      alarmOn: 0,
      statusFell: 1,
      transitionLookbackMinutes: 30,
      persistenceWindowMinutes: 5,
      cadenceAwareEdgePersistence: 1,
      edgeEventPending: 0,
      edgeEventLatched: 1,
      edgeEventLowSampleCount: 2,
      edgeEventElapsedMinutes: 15
    });

    // The event remains faulted after the source edge leaves the raw query
    // window, but it clears safely on command-off.
    const latchedOnlySeries = new Map<string, MaterializerNumericPoint[]>([
      ["chiller_command", pollSeries(1)],
      ["chiller_status", pollSeries(9)],
      ["chiller_alarm", pollSeries(0)]
    ]);
    const latched = evaluateFddRuleSample(
      instance,
      latestInputs(latchedOnlySeries),
      latchedOnlySeries,
      baseMs + 45 * 60_000,
      15 * 60,
      {
        sampleMs: baseMs + 30 * 60_000,
        status: evaluation.status,
        ...(evaluation.derivedValues ? { derivedValues: evaluation.derivedValues } : {})
      }
    );
    expect(latched.status).toBe("fault");
    expect(latched.valueNum).toBe(1);
    expect(latched.derivedValues?.edgeEventLatched).toBe(1);

    const resetSeries = new Map<string, MaterializerNumericPoint[]>([
      ["chiller_command", pollSeries(0)],
      ["chiller_status", pollSeries(9)],
      ["chiller_alarm", pollSeries(0)]
    ]);
    const reset = evaluateFddRuleSample(
      instance,
      latestInputs(resetSeries),
      resetSeries,
      baseMs + 60 * 60_000,
      15 * 60,
      {
        sampleMs: baseMs + 45 * 60_000,
        status: latched.status,
        ...(latched.derivedValues ? { derivedValues: latched.derivedValues } : {})
      }
    );
    expect(reset.status).toBe("ok");
    expect(reset.valueNum).toBe(0);
    expect(reset.derivedValues).toMatchObject({ edgeEventPending: 0, edgeEventLatched: 0 });
  });
});
