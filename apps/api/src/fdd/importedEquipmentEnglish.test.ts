import { describe, expect, it } from "vitest";
import { IMPORTED_EQUIPMENT_FDD_CATALOG } from "./importedEquipmentCatalog.js";
import {
  IMPORTED_EQUIPMENT_RULE_DISPLAY_NAMES,
  importedEquipmentCategoryDisplayLabel,
  importedEquipmentRuleDisplayName,
  importedEquipmentSourceDescription
} from "./importedEquipmentEnglish.js";
import { IMPORTED_EQUIPMENT_FDD_COUNTS, importedEquipmentFddAlgorithms } from "./importedEquipmentLibrary.js";

const CJK_TEXT = /[\u3400-\u9fff\uf900-\ufaff]/u;

describe("imported equipment English display metadata", () => {
  it("covers all 131 imported rules with non-CJK English display names and categories", () => {
    expect(IMPORTED_EQUIPMENT_FDD_CATALOG.rules).toHaveLength(131);
    expect(Object.keys(IMPORTED_EQUIPMENT_RULE_DISPLAY_NAMES)).toHaveLength(131);

    for (const rule of IMPORTED_EQUIPMENT_FDD_CATALOG.rules) {
      const displayName = importedEquipmentRuleDisplayName(rule.id);
      const categoryLabel = importedEquipmentCategoryDisplayLabel(rule);
      expect(displayName, rule.id).toBeTruthy();
      expect(categoryLabel, rule.id).toBeTruthy();
      expect(CJK_TEXT.test(displayName), rule.id).toBe(false);
      expect(CJK_TEXT.test(categoryLabel), rule.id).toBe(false);
    }
  });

  it("covers every source variable description with non-CJK English text", () => {
    for (const source of IMPORTED_EQUIPMENT_FDD_CATALOG.sources) {
      for (const variable of source.variables) {
        const description = importedEquipmentSourceDescription(source.equipmentType, variable.symbol);
        expect(description, `${source.equipmentType}:${variable.symbol}`).toBeTruthy();
        expect(CJK_TEXT.test(description ?? ""), `${source.equipmentType}:${variable.symbol}`).toBe(false);
      }
    }
  });

  it("imports the revised 64-rule AHU source with sample-count persistence", () => {
    const source = IMPORTED_EQUIPMENT_FDD_CATALOG.sources.find((entry) => entry.equipmentType === "ahu");
    const rules = IMPORTED_EQUIPMENT_FDD_CATALOG.rules.filter((rule) => rule.equipmentType === "ahu");
    const algorithms = importedEquipmentFddAlgorithms().filter((algorithm) => algorithm.equipmentType === "ahu");

    expect(source).toMatchObject({
      fileName: "AHU_FDD_Library(2).docx",
      sha256: "215e2d040f97de14c684562af0faf2bf4fefa37c4b750062568b24b9d0879706"
    });
    expect(source?.variables).toHaveLength(29);
    expect(rules).toHaveLength(64);
    expect(rules.map((rule) => rule.id)).toEqual(Array.from({ length: 64 }, (_, index) => `AHU-${String(index + 1).padStart(2, "0")}`));
    expect(rules.filter((rule) => "persistenceSamples" in rule && rule.persistenceSamples === 5)).toHaveLength(7);
    expect(rules.filter((rule) => "persistenceSamples" in rule && rule.persistenceSamples === 10)).toHaveLength(57);
    expect(rules.every((rule) => "persistenceSamples" in rule && !("persistenceMinutes" in rule))).toBe(true);
    expect(algorithms.every((algorithm) => algorithm.parameters.some((parameter) =>
      parameter.key === "window_samples" && parameter.unit === "samples"
    ))).toBe(true);
    expect(importedEquipmentFddAlgorithms()
      .filter((algorithm) => algorithm.equipmentType !== "ahu")
      .every((algorithm) => algorithm.parameters.some((parameter) =>
        parameter.key === "window_minutes" && parameter.unit === "min"
      ))).toBe(true);
  });

  it("retains revised AHU source anomalies and resolves their Brick provenance", () => {
    const algorithms = importedEquipmentFddAlgorithms().filter((algorithm) => algorithm.equipmentType === "ahu");
    const byRuleId = (ruleId: string) => algorithms.find((algorithm) => algorithm.sourceDefinition?.ruleId === ruleId);

    expect(["AHU-03", "AHU-05", "AHU-07", "AHU-09", "AHU-11", "AHU-25", "AHU-41"]
      .every((ruleId) => byRuleId(ruleId)?.definitionStatus === "requires_review")).toBe(true);
    for (const ruleId of ["AHU-12", "AHU-13", "AHU-14", "AHU-15", "AHU-46"]) {
      const algorithm = byRuleId(ruleId);
      expect(algorithm?.requiredPoints.every((point) => point.sourceBrickClasses?.length === point.sourceSymbols?.length), ruleId).toBe(true);
      expect(algorithm?.definitionIssues?.length, ruleId).toBeGreaterThan(0);
    }
    expect(byRuleId("AHU-25")?.formula).toContain("then high chilled water supply temperature");
    expect(byRuleId("AHU-40")?.formula).toContain("ε_{T}or");
    expect(byRuleId("AHU-41")?.formula).toContain("(T_{ma}-T_{ra})/(T_{oa}-T_{ra})");

    const steamFlow = byRuleId("AHU-37")?.requiredPoints[0];
    expect(steamFlow).toMatchObject({ quantityKind: "flow_rate" });
    expect(steamFlow?.acceptableUnits).toEqual(["kg/s", "kg/h", "g/s", "lb/s", "lb/h"]);
  });

  it("reports the revised AHU and imported-library classification totals", () => {
    const algorithms = importedEquipmentFddAlgorithms();
    const ahu = algorithms.filter((algorithm) => algorithm.equipmentType === "ahu");
    const statusCounts = (items: typeof algorithms) => Object.fromEntries(
      ["implementation_ready", "requires_configuration", "requires_review"].map((status) => [
        status,
        items.filter((algorithm) => algorithm.definitionStatus === status).length
      ])
    );

    expect(statusCounts(ahu)).toEqual({ implementation_ready: 21, requires_configuration: 36, requires_review: 7 });
    expect(statusCounts(algorithms)).toEqual({ implementation_ready: 46, requires_configuration: 64, requires_review: 21 });
    expect(IMPORTED_EQUIPMENT_FDD_COUNTS).toEqual({
      total: 131,
      ahu: 64,
      fcu: 20,
      pump: 18,
      cooling_tower: 12,
      vav: 17,
      implementation_ready: 46,
      requires_configuration: 64,
      requires_review: 21
    });
  });

  it("keeps every deployment-facing field in the imported library in English", () => {
    const algorithms = importedEquipmentFddAlgorithms();
    expect(algorithms).toHaveLength(131);

    for (const algorithm of algorithms) {
      const visibleText = [
        algorithm.name,
        algorithm.faultType,
        algorithm.categoryLabel,
        algorithm.formula,
        algorithm.logicSummary,
        ...(algorithm.definitionIssues ?? []),
        ...algorithm.requiredPoints.flatMap((point) => [
          point.label,
          point.semantic,
          point.unitRoleDescription,
          ...(point.keywords ?? [])
        ])
      ].join(" ");
      expect(CJK_TEXT.test(visibleText), algorithm.algorithmKey).toBe(false);
    }
  });
});
