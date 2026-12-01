import { Decimal } from "decimal.js";
import { money } from "./quotePricing.js";

/*
 * What a project takes from the quote revision the client accepted. Pure: no
 * database — so the rule can be unit-tested.
 *
 *  - Budgets are COST, per kind of line: the equipment budget is what the
 *    product lines cost eConnect, the service budget what the service lines
 *    cost. Summed from the stored line costs (already rounded to the cent),
 *    so the two budgets add up to the quote's total cost exactly.
 *  - The bill of materials is the product lines, copied: code, description,
 *    unit, quantity and unit cost. Service lines are not materials.
 */

export interface AcceptedLine {
  id: number;
  kind: "PRODUCT" | "SERVICE";
  itemId: number | null;
  sku: string | null;
  description: string;
  unitCode: string;
  quantity: Decimal.Value;
  unitCost: Decimal.Value;
  /** quantity × unit cost, as stored on the line (2 decimals). */
  lineCost: Decimal.Value;
}

export interface BomRow {
  itemId: number | null;
  sku: string | null;
  description: string;
  unitCode: string;
  qtyContracted: Decimal;
  unitCost: Decimal;
  sourceQuoteLineId: number;
}

export interface ProjectFigures {
  equipmentBudget: Decimal;
  serviceBudget: Decimal;
  /** In the quote's line order. */
  bom: BomRow[];
}

export function projectFigures(lines: readonly AcceptedLine[]): ProjectFigures {
  let equipment = new Decimal(0);
  let service = new Decimal(0);
  const bom: BomRow[] = [];

  for (const line of lines) {
    if (line.kind === "PRODUCT") {
      equipment = equipment.plus(line.lineCost);
      bom.push({
        itemId: line.itemId,
        sku: line.sku,
        description: line.description,
        unitCode: line.unitCode,
        qtyContracted: new Decimal(line.quantity),
        unitCost: new Decimal(line.unitCost),
        sourceQuoteLineId: line.id,
      });
    } else {
      service = service.plus(line.lineCost);
    }
  }

  return { equipmentBudget: money(equipment), serviceBudget: money(service), bom };
}
