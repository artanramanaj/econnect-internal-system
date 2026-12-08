import { describe, it } from "node:test";
import assert from "node:assert/strict";
import "../i18n/index.js"; // loads the locales into i18next
import { COMPANY_PLACEHOLDERS } from "../constants/quote.constants.js";
import { buildQuoteDocument, renderPdf, sha256, type QuotePdfData } from "./quotePdf.js";

/*
 * The quote PDF's document definition. Asserted on its text rather than its
 * layout: what the client reads, in which language, and what never appears.
 */

const company = { ...COMPANY_PLACEHOLDERS, fiscalNumber: "811111111", iban: "XK05 1212 0123 4567 8906" };

function sample(overrides: Partial<QuotePdfData> = {}): QuotePdfData {
  return {
    quoteNumber: "EC-2026-0009",
    version: "1.1",
    title: "Warehouse CCTV",
    // DATE columns, as Prisma reads them: midnight UTC.
    date: new Date("2026-12-01T00:00:00Z"),
    validUntil: new Date("2026-12-31T00:00:00Z"),
    paymentTerms: "50% advance",
    notes: null,
    client: {
      legalName: "Northgate Logistics Sh.p.k.",
      tradeName: null,
      address: "Rruga Industriale 12",
      city: "Prishtinë",
      fiscalNumber: "600112233",
      vatNumber: null,
    },
    site: null,
    preparedBy: "Artan Ramanaj",
    lines: [
      { section: "CCTV", sku: "CAM-IPD4-28", description: "IP dome camera", unitCode: "pcs", quantity: "12.0000", unitPrice: "90.0000", lineTotal: "1080.00", vatRate: "18.00" },
      { section: "CCTV", sku: "NVR-32P16", description: "Recorder", unitCode: "pcs", quantity: "1.0000", unitPrice: "576.0000", lineTotal: "576.00", vatRate: "18.00" },
      { section: "Labour", sku: null, description: "Installation", unitCode: "hr", quantity: "16.0000", unitPrice: "25.0000", lineTotal: "400.00", vatRate: "8.00" },
      { section: null, sku: null, description: "Transport", unitCode: "pcs", quantity: "1.0000", unitPrice: "40.0000", lineTotal: "40.00", vatRate: "18.00" },
    ],
    subtotal: "2096.00",
    grandTotal: "2425.28",
    ...overrides,
  };
}

/**
 * Every text the definition prints, in reading order and in one string — the
 * `text` of each node, not its colours or layout (no-break spaces as plain).
 */
function printed(definition: unknown): string {
  const texts: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      for (const [key, value] of Object.entries(node)) {
        if (key === "text" && typeof value === "string") {
          if (value) texts.push(value);
        } else {
          walk(value);
        }
      }
    }
  };
  walk(definition);
  return texts.join(" | ").replace(/ /g, " ");
}

describe("the quote PDF", () => {
  it("prints the quote, the client and every line", () => {
    const text = printed(buildQuoteDocument(sample(), company, "en", { preview: false }));
    assert.match(text, /EC-2026-0009/);
    assert.match(text, /Warehouse CCTV/);
    assert.match(text, /Northgate Logistics Sh\.p\.k\./);
    assert.match(text, /Fiscal no\. 600112233/);
    for (const description of ["IP dome camera", "Recorder", "Installation", "Transport"]) {
      assert.match(text, new RegExp(description));
    }
    assert.match(text, /€1,080\.00/);
    assert.match(text, /Prepared by \| Artan Ramanaj/);
  });

  it("starts a section row only where the section changes", () => {
    const definition = buildQuoteDocument(sample(), company, "en", { preview: false });
    const table = (definition.content as { table?: { body: { colSpan?: number; text?: string }[][] } }[])
      .find((node) => node.table?.body?.[0]?.length === 8)!.table!;
    const sectionRows = table.body.filter((row) => row[0]?.colSpan === 8).map((row) => row[0]!.text);
    assert.deepEqual(sectionRows, ["CCTV", "Labour"]);
  });

  it("totals VAT per rate, as the server does", () => {
    const text = printed(buildQuoteDocument(sample(), company, "en", { preview: false }));
    // 18%: (1080 + 576 + 40) × 0.18 = 305.28; 8%: 400 × 0.08 = 32.00
    assert.match(text, /VAT 18% \| €305\.28/);
    assert.match(text, /VAT 8% \| €32\.00/);
    assert.match(text, /Total incl\. VAT \| €2,425\.28/);
  });

  it("speaks Albanian or English, units included", () => {
    const sq = printed(buildQuoteDocument(sample(), company, "sq", { preview: false }));
    assert.match(sq, /Ofertë/);
    assert.match(sq, /Nr\. i ofertës/);
    assert.match(sq, /Totali me TVSH/);
    assert.match(sq, /copë/);
    assert.match(sq, /orë/);
    assert.match(sq, /2425,28 €/);
    assert.match(sq, /31 dhjetor 2026/);

    const en = printed(buildQuoteDocument(sample(), company, "en", { preview: false }));
    assert.match(en, /Quote no\./);
    assert.match(en, /31 December 2026/);
    assert.doesNotMatch(en, /Ofertë/);
  });

  it("is dated the quote date, whichever day was chosen", () => {
    // Midnight UTC is still the evening before in a western time zone: the
    // day must be printed as stored, never shifted.
    const backdated = sample({ date: new Date("2026-11-20T00:00:00Z") });
    assert.match(printed(buildQuoteDocument(backdated, company, "en", { preview: false })), /Date | 20 November 2026/);
    const later = sample({ date: new Date("2027-01-04T00:00:00Z") });
    assert.match(printed(buildQuoteDocument(later, company, "sq", { preview: true })), /4 janar 2027/);
  });

  it("formats money from its decimal text, to the cent", () => {
    const big = sample({ grandTotal: "123456789012.34" });
    assert.match(printed(buildQuoteDocument(big, company, "en", { preview: false })), /€123,456,789,012\.34/);
    assert.match(printed(buildQuoteDocument(big, company, "sq", { preview: false })), /123 456 789 012,34 €/);
  });

  it("never prints cost or markup", () => {
    const text = printed(buildQuoteDocument(sample(), company, "en", { preview: false })).toLowerCase();
    assert.doesNotMatch(text, /cost|markup|margin/);
  });

  it("marks a preview, and only a preview", () => {
    const preview = buildQuoteDocument(sample(), company, "en", { preview: true });
    assert.equal((preview.watermark as { text: string }).text, "PREVIEW");
    assert.match(printed(preview.content), /Preview: not yet sent to the client/);

    const sent = buildQuoteDocument(sample(), company, "sq", { preview: false });
    assert.equal(sent.watermark, undefined);
    assert.doesNotMatch(printed(sent.content), /PARAPAMJE|Parapamje/);
  });

  it("leaves out company details that were never filled in", () => {
    const text = printed(buildQuoteDocument(sample(), COMPANY_PLACEHOLDERS, "en", { preview: false }));
    assert.match(text, /eConnect Sh\.p\.k\./);
    assert.doesNotMatch(text, /IBAN/);
    assert.doesNotMatch(text, /SWIFT/);
    assert.doesNotMatch(text, /Fiscal no\. \|/);
  });

  it("prints the SWIFT code after the IBAN", () => {
    const withSwift = { ...company, swift: "RBKOXKPR" };
    const text = printed(buildQuoteDocument(sample(), withSwift, "en", { preview: false }));
    assert.match(text, /IBAN: XK05 1212 0123 4567 8906 · SWIFT\/BIC: RBKOXKPR/);
  });

  it("prints the standard terms it is given, and no section without them", () => {
    const terms = "Delivery within 30 days.\nWarranty: 24 months.";
    const withTerms = printed(buildQuoteDocument(sample(), company, "en", { preview: false, terms }));
    assert.match(withTerms, /Terms and conditions/);
    assert.match(withTerms, /Delivery within 30 days\.\nWarranty: 24 months\./);

    const sq = printed(buildQuoteDocument(sample(), company, "sq", { preview: false, terms: "Garancia 24 muaj." }));
    assert.match(sq, /Kushtet e përgjithshme/);

    for (const none of [undefined, "", "  \n "]) {
      const text = printed(buildQuoteDocument(sample(), company, "en", { preview: false, terms: none }));
      assert.doesNotMatch(text, /Terms and conditions/);
    }
  });

  it("renders a PDF whose hash identifies its bytes", async () => {
    const bytes = await renderPdf(buildQuoteDocument(sample(), company, "sq", { preview: false }));
    assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
    assert.match(sha256(bytes), /^[0-9a-f]{64}$/);
    assert.equal(sha256(bytes), sha256(Buffer.from(bytes)));
  });
});
