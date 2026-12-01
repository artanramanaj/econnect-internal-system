import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { projectFigures, type AcceptedLine } from "./projectFigures.js";

/*
 * What a project takes from the accepted quote revision: budgets at cost, per
 * kind of line, and a bill of materials of the product lines.
 */

let nextId = 1;
function line(overrides: Partial<AcceptedLine>): AcceptedLine {
  return {
    id: nextId++,
    kind: "PRODUCT",
    itemId: null,
    sku: null,
    description: "Line",
    unitCode: "pcs",
    quantity: "1.0000",
    unitCost: "0.0000",
    lineCost: "0.00",
    ...overrides,
  };
}

describe("project figures", () => {
  const camera = line({ itemId: 11, sku: "CAM-IPD4-28", description: "IP dome camera", quantity: "12.0000", unitCost: "72.0000", lineCost: "864.00" });
  const cable = line({ itemId: 12, sku: "CAB-UTP6", description: "UTP cable", unitCode: "m", quantity: "305.0000", unitCost: "0.7125", lineCost: "217.31" });
  const labour = line({ kind: "SERVICE", description: "Installation", unitCode: "hr", quantity: "16.0000", unitCost: "15.0000", lineCost: "240.00" });
  const transport = line({ kind: "SERVICE", description: "Transport", quantity: "1.0000", unitCost: "25.5000", lineCost: "25.50" });

  it("budgets equipment at the cost of the product lines, services at the cost of the service lines", () => {
    const figures = projectFigures([camera, labour, cable, transport]);
    assert.equal(figures.equipmentBudget.toFixed(2), "1081.31");
    assert.equal(figures.serviceBudget.toFixed(2), "265.50");
  });

  it("adds up to the quote's total cost, to the cent", () => {
    const figures = projectFigures([camera, labour, cable, transport]);
    // 864.00 + 217.31 + 240.00 + 25.50
    assert.equal(figures.equipmentBudget.plus(figures.serviceBudget).toFixed(2), "1346.81");
  });

  it("copies the product lines into the bill of materials, in order, and no service line", () => {
    const { bom } = projectFigures([camera, labour, cable, transport]);
    assert.deepEqual(
      bom.map((row) => [row.sku, row.unitCode, row.qtyContracted.toFixed(4), row.unitCost.toFixed(4), row.itemId, row.sourceQuoteLineId]),
      [
        ["CAM-IPD4-28", "pcs", "12.0000", "72.0000", 11, camera.id],
        ["CAB-UTP6", "m", "305.0000", "0.7125", 12, cable.id],
      ],
    );
  });

  it("keeps a free product line, which has no catalogue item", () => {
    const special = line({ description: "Special bracket", quantity: "2.0000", unitCost: "9.9900", lineCost: "19.98" });
    const { bom, equipmentBudget } = projectFigures([special]);
    assert.equal(bom.length, 1);
    assert.equal(bom[0]!.itemId, null);
    assert.equal(bom[0]!.description, "Special bracket");
    assert.equal(equipmentBudget.toFixed(2), "19.98");
  });

  it("gives zero budgets and an empty bill of materials for a services-only or empty quote", () => {
    const servicesOnly = projectFigures([labour]);
    assert.equal(servicesOnly.equipmentBudget.toFixed(2), "0.00");
    assert.equal(servicesOnly.serviceBudget.toFixed(2), "240.00");
    assert.deepEqual(servicesOnly.bom, []);

    const empty = projectFigures([]);
    assert.equal(empty.equipmentBudget.toFixed(2), "0.00");
    assert.equal(empty.serviceBudget.toFixed(2), "0.00");
  });

  it("never loses a cent to floating point", () => {
    const tenths = Array.from({ length: 10 }, () => line({ lineCost: "0.10", unitCost: "0.1000" }));
    assert.equal(projectFigures(tenths).equipmentBudget.toFixed(2), "1.00");
  });
});
