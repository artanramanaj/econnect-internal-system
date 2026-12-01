import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { Decimal } from "decimal.js";
import i18next from "i18next";
import pdfmake from "pdfmake";
import type { Column, Content, TableCell, TDocumentDefinitions } from "pdfmake/interfaces.js";
import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import type { CompanyDetails } from "../constants/quote.constants.js";
import type { Language } from "../i18n/languages.js";
import { discardQuotePdf, quotePdfFileName, quotePdfPath } from "../utils/quotePdfStorage.js";
import { totalise } from "./quotePricing.js";
import { getCompanyDetails } from "./settingsService.js";

/*
 * The quote PDF: what the client receives. Built from the stored revision —
 * never from what an editor has on screen — and it never shows cost or
 * markup. Three steps, kept apart so the middle one can be tested without a
 * database or a file:
 *   loadPdfData      the quote, its client and one revision, from the database
 *   buildQuoteDocument  that data → a pdfmake document definition (pure)
 *   renderPdf        the definition → PDF bytes
 */

type Db = Prisma.TransactionClient;

// ---------- pdfmake setup (once per process) ----------

const require = createRequire(import.meta.url);
const FONTS_DIR = path.join(path.dirname(require.resolve("pdfmake/package.json")), "fonts", "Roboto");

// Roboto ships with pdfmake and covers ë, ç and the € sign.
pdfmake.setFonts({
  Roboto: {
    normal: path.join(FONTS_DIR, "Roboto-Regular.ttf"),
    bold: path.join(FONTS_DIR, "Roboto-Medium.ttf"),
    italics: path.join(FONTS_DIR, "Roboto-Italic.ttf"),
    bolditalics: path.join(FONTS_DIR, "Roboto-MediumItalic.ttf"),
  },
});
// Nothing in a quote is fetched from the network, and only the font files are
// read from disk: a description can never make the server read another file.
pdfmake.setUrlAccessPolicy(() => false);
pdfmake.setLocalAccessPolicy((file) => path.resolve(file).startsWith(FONTS_DIR));

/** The logo, inlined: images are passed as data, never as paths. */
const LOGO = `data:image/png;base64,${fs
  .readFileSync(path.join(process.cwd(), "assets", "eConnect.png"))
  .toString("base64")}`;

/** The app's colours (front/src/styles.css). */
const COLORS = {
  brand: "#00afef",
  darkBlue: "#152642",
  text: "#0f1418",
  muted: "#5b6570",
  border: "#e2e5e9",
  head: "#f7f8f9",
  preview: "#c62828",
} as const;

// ---------- data ----------

const personSelect = {
  username: true,
  employee: { select: { firstName: true, lastName: true } },
} as const satisfies Prisma.UserSelect;

type PersonRow = Prisma.UserGetPayload<{ select: typeof personSelect }>;

function personName(user: PersonRow): string {
  return user.employee ? `${user.employee.firstName} ${user.employee.lastName}`.trim() : user.username;
}

export interface QuotePdfLine {
  section: string | null;
  sku: string | null;
  description: string;
  unitCode: string;
  /** Decimal text as stored: "12.0000". */
  quantity: string;
  unitPrice: string;
  lineTotal: string;
  vatRate: string;
}

/** Everything the PDF prints, and nothing it must not (no cost, no markup). */
export interface QuotePdfData {
  quoteNumber: string;
  /** "1.0" */
  version: string;
  title: string;
  /** The day the quote is dated: when it was sent, or today for a preview. */
  date: Date;
  validUntil: Date | null;
  paymentTerms: string | null;
  notes: string | null;
  client: {
    legalName: string;
    tradeName: string | null;
    address: string | null;
    city: string | null;
    fiscalNumber: string | null;
    vatNumber: string | null;
  };
  site: { name: string; address: string | null; city: string | null } | null;
  /** Whoever saved these figures last. */
  preparedBy: string;
  lines: QuotePdfLine[];
  subtotal: string;
  grandTotal: string;
}

/** The revision row the PDF endpoints and the freeze need besides the data. */
export interface PdfRevision {
  id: number;
  version: string;
  sentAt: Date | null;
  pdfFile: string | null;
  pdfLanguage: string | null;
}

/**
 * The quote and one of its revisions (the current one unless `revisionId` is
 * given), as the PDF needs them. Null when there is no such quote or revision.
 * Takes any client; the PDF paths read through the pool (see writeFrozenPdf).
 */
export async function loadPdfData(
  db: Db,
  quoteId: number,
  revisionId?: number,
): Promise<{ data: QuotePdfData; revision: PdfRevision } | null> {
  const quote = await db.quote.findUnique({
    where: { id: quoteId },
    select: {
      quoteNumber: true,
      title: true,
      validUntil: true,
      paymentTerms: true,
      notes: true,
      partner: {
        select: {
          legalName: true,
          tradeName: true,
          billingAddress: true,
          city: true,
          fiscalNumber: true,
          vatNumber: true,
        },
      },
      site: { select: { name: true, address: true, city: true } },
      revisions: {
        where: revisionId === undefined ? { isCurrent: true } : { id: revisionId },
        select: {
          id: true,
          revisionMajor: true,
          revisionMinor: true,
          sentAt: true,
          pdfFile: true,
          pdfLanguage: true,
          subtotal: true,
          grandTotal: true,
          createdBy: { select: personSelect },
          updatedBy: { select: personSelect },
          lines: {
            orderBy: { sortOrder: "asc" },
            select: {
              section: true,
              sku: true,
              description: true,
              unitCode: true,
              quantity: true,
              unitPrice: true,
              lineTotal: true,
              vatRate: true,
            },
          },
        },
      },
    },
  });
  const revision = quote?.revisions[0];
  if (!quote || !revision) return null;

  const version = `${revision.revisionMajor}.${revision.revisionMinor}`;
  return {
    revision: {
      id: revision.id,
      version,
      sentAt: revision.sentAt,
      pdfFile: revision.pdfFile,
      pdfLanguage: revision.pdfLanguage,
    },
    data: {
      quoteNumber: quote.quoteNumber,
      version,
      title: quote.title,
      date: revision.sentAt ?? new Date(),
      validUntil: quote.validUntil,
      paymentTerms: quote.paymentTerms,
      notes: quote.notes,
      client: {
        legalName: quote.partner.legalName,
        tradeName: quote.partner.tradeName,
        address: quote.partner.billingAddress,
        city: quote.partner.city,
        fiscalNumber: quote.partner.fiscalNumber,
        vatNumber: quote.partner.vatNumber,
      },
      site: quote.site,
      preparedBy: personName(revision.updatedBy ?? revision.createdBy),
      lines: revision.lines.map((line) => ({
        section: line.section,
        sku: line.sku,
        description: line.description,
        unitCode: line.unitCode,
        quantity: line.quantity.toFixed(4),
        unitPrice: line.unitPrice.toFixed(4),
        lineTotal: line.lineTotal.toFixed(2),
        vatRate: line.vatRate.toFixed(2),
      })),
      subtotal: revision.subtotal.toFixed(2),
      grandTotal: revision.grandTotal.toFixed(2),
    },
  };
}

// ---------- formatting ----------

const INTL_LOCALES: Record<Language, string> = { sq: "sq-AL", en: "en-GB" };

/**
 * Intl puts a narrow no-break space between thousands in Albanian; Roboto has
 * no glyph for it, so it becomes an ordinary no-break space.
 */
function tidySpaces(text: string): string {
  return text.replace(/ /g, " ");
}

/**
 * Number formatting straight from the decimal text: Intl reads a string as an
 * exact decimal, so money never passes through a float on its way to paper.
 */
function formatters(lang: Language) {
  const locale = INTL_LOCALES[lang];
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const unitPrice = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const quantity = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });
  const percent = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  // Kosovo's time zone (CET/CEST); DATE columns are calendar days, read in UTC.
  const timestamp = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "Europe/Belgrade" });
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" });

  // Intl's typings predate string input, which the runtime supports.
  type Exact = Intl.NumberFormat & { format(value: string): string };
  return {
    money: (value: string) => tidySpaces((money as Exact).format(value)),
    unitPrice: (value: string) => tidySpaces((unitPrice as Exact).format(value)),
    quantity: (value: string) => tidySpaces((quantity as Exact).format(value)),
    percent: (value: string) => `${tidySpaces((percent as Exact).format(value))}%`,
    timestamp: (value: Date) => timestamp.format(value),
    day: (value: Date) => day.format(value),
  };
}

// ---------- the document ----------

export interface CompanyBlock extends CompanyDetails {}

/** Only the parts that are filled in, joined; empty settings are not printed. */
function joined(parts: (string | null | undefined)[], separator = " · "): string {
  return parts.map((part) => part?.trim()).filter(Boolean).join(separator);
}

/**
 * The document definition for one quote revision. Pure: the same data,
 * company and language give the same definition. `preview` marks a PDF of a
 * quote that has not been sent, so a draft can never pass for the offer.
 */
export function buildQuoteDocument(
  data: QuotePdfData,
  company: CompanyBlock,
  lang: Language,
  options: { preview: boolean },
): TDocumentDefinitions {
  const t = i18next.getFixedT(lang);
  const f = formatters(lang);
  const unit = (code: string) => {
    const key = `pdf.units.${code}`;
    return i18next.exists(key, { lng: lang }) ? t(key) : code;
  };

  // ----- header: logo and company -----
  const companyLines = [
    joined([company.address, company.city], ", "),
    joined([
      company.fiscalNumber && `${t("pdf.fiscalNumber")} ${company.fiscalNumber}`,
      company.vatNumber && `${t("pdf.vatNumber")} ${company.vatNumber}`,
    ]),
    joined([
      company.phone && `${t("pdf.phone")} ${company.phone}`,
      company.email,
      company.website,
    ]),
  ].filter(Boolean);

  const header: Content = {
    columns: [
      { image: LOGO, width: 120 },
      {
        width: "*",
        alignment: "right",
        stack: [
          { text: company.legalName, bold: true, fontSize: 10, color: COLORS.darkBlue },
          ...companyLines.map((line) => ({ text: line, fontSize: 8, color: COLORS.muted })),
        ],
      },
    ],
    margin: [0, 0, 0, 8],
  };

  const rule: Content = {
    canvas: [{ type: "line", x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 1.5, lineColor: COLORS.brand }],
    margin: [0, 0, 0, 10],
  };

  // ----- title and the quote's facts -----
  const facts: [string, string][] = [
    [t("pdf.number"), data.quoteNumber],
    [t("pdf.version"), data.version],
    [t("pdf.date"), f.timestamp(data.date)],
  ];
  if (data.validUntil) facts.push([t("pdf.validUntil"), f.day(data.validUntil)]);

  const title: Content = {
    columns: [
      {
        width: "*",
        stack: [
          { text: t("pdf.title"), fontSize: 20, bold: true, color: COLORS.darkBlue },
          { text: data.title, fontSize: 11, color: COLORS.text, margin: [0, 2, 0, 0] },
          ...(options.preview
            ? [{ text: t("pdf.previewNote"), fontSize: 8.5, bold: true, color: COLORS.preview, margin: [0, 6, 0, 0] as [number, number, number, number] }]
            : []),
        ],
      },
      {
        width: "auto",
        table: {
          body: facts.map(([label, value]) => [
            { text: label, color: COLORS.muted, fontSize: 8.5 },
            { text: value, bold: true, fontSize: 8.5, alignment: "right" },
          ]),
        },
        layout: "noBorders",
      },
    ],
    columnGap: 20,
    margin: [0, 0, 0, 10],
  };

  // ----- client and site -----
  const block = (label: string, lines: Content[]): Column => ({
    width: "*",
    stack: [
      { text: label.toUpperCase(), fontSize: 7.5, bold: true, color: COLORS.muted, characterSpacing: 0.6, margin: [0, 0, 0, 3] },
      ...lines,
    ],
  });
  const client = data.client;
  const clientLines: Content[] = [
    { text: client.legalName, bold: true, fontSize: 10 },
    ...(client.tradeName && client.tradeName !== client.legalName ? [{ text: client.tradeName, fontSize: 9 }] : []),
    ...[
      joined([client.address, client.city], ", "),
      joined([
        client.fiscalNumber && `${t("pdf.fiscalNumber")} ${client.fiscalNumber}`,
        client.vatNumber && `${t("pdf.vatNumber")} ${client.vatNumber}`,
      ]),
    ]
      .filter(Boolean)
      .map((line) => ({ text: line, fontSize: 9, color: COLORS.muted })),
  ];
  const parties: Content = {
    columns: [
      block(t("pdf.client"), clientLines),
      data.site
        ? block(t("pdf.site"), [
            { text: data.site.name, bold: true, fontSize: 10 },
            ...[joined([data.site.address, data.site.city], ", ")]
              .filter(Boolean)
              .map((line) => ({ text: line, fontSize: 9, color: COLORS.muted })),
          ])
        : { width: "*", text: "" },
    ],
    columnGap: 20,
    margin: [0, 0, 0, 12],
  };

  // ----- the lines, a section row before each group -----
  const head = (text: string, alignment: "left" | "right" = "left"): TableCell => ({
    text,
    bold: true,
    fontSize: 8,
    color: COLORS.muted,
    fillColor: COLORS.head,
    alignment,
  });
  const body: TableCell[][] = [
    [
      head(t("pdf.columns.no")),
      head(t("pdf.columns.code")),
      head(t("pdf.columns.description")),
      head(t("pdf.columns.quantity"), "right"),
      head(t("pdf.columns.unit")),
      head(t("pdf.columns.unitPrice"), "right"),
      head(t("pdf.columns.vat"), "right"),
      head(t("pdf.columns.amount"), "right"),
    ],
  ];
  let previousSection: string | null | undefined;
  data.lines.forEach((line, index) => {
    const section = line.section?.trim() || null;
    if (section !== null && section !== previousSection) {
      body.push([
        { text: section, colSpan: 8, bold: true, fontSize: 9, color: COLORS.darkBlue, margin: [0, 4, 0, 1] },
        {}, {}, {}, {}, {}, {}, {},
      ]);
    }
    previousSection = section;
    body.push([
      { text: String(index + 1), color: COLORS.muted },
      { text: line.sku ?? "", color: COLORS.muted },
      { text: line.description },
      { text: f.quantity(line.quantity), alignment: "right" },
      { text: unit(line.unitCode) },
      { text: f.unitPrice(line.unitPrice), alignment: "right", noWrap: true },
      { text: f.percent(line.vatRate), alignment: "right" },
      { text: f.money(line.lineTotal), alignment: "right", noWrap: true },
    ]);
  });

  const lines: Content = {
    table: {
      headerRows: 1,
      widths: [16, 72, "*", 32, 30, 62, 28, 66],
      body,
    },
    layout: {
      hLineWidth: (i: number) => (i === 0 ? 0 : 0.5),
      vLineWidth: () => 0,
      hLineColor: () => COLORS.border,
      paddingTop: () => 3,
      paddingBottom: () => 3,
    },
    fontSize: 8.5,
    margin: [0, 0, 0, 10],
  };

  // ----- totals: VAT per rate, rounded once per rate, as the server totals it -----
  const { vatBreakdown } = totalise(
    data.lines.map((line) => ({
      lineTotal: new Decimal(line.lineTotal),
      lineCost: new Decimal(0),
      vatRate: new Decimal(line.vatRate),
    })),
  );
  const totalRow = (label: string, value: string, strong = false): TableCell[] => [
    { text: label, bold: strong, color: strong ? COLORS.darkBlue : COLORS.muted, fontSize: strong ? 10 : 9 },
    { text: value, bold: strong, color: strong ? COLORS.darkBlue : COLORS.text, fontSize: strong ? 10 : 9, alignment: "right", noWrap: true },
  ];
  const totals: Content = {
    columns: [
      { width: "*", text: t("pdf.amountsIn"), fontSize: 8, color: COLORS.muted, margin: [0, 4, 0, 0] },
      {
        width: 230,
        table: {
          widths: ["*", "auto"],
          body: [
            totalRow(t("pdf.subtotal"), f.money(data.subtotal)),
            ...vatBreakdown.map((band) =>
              totalRow(t("pdf.vatRate", { rate: f.percent(band.rate.toFixed(2)).replace("%", "") }), f.money(band.vat.toFixed(2))),
            ),
            totalRow(t("pdf.total"), f.money(data.grandTotal), true),
          ],
        },
        layout: {
          hLineWidth: (i: number, node: { table: { body: unknown[] } }) => (i === node.table.body.length - 1 ? 1 : 0),
          vLineWidth: () => 0,
          hLineColor: () => COLORS.darkBlue,
          paddingTop: () => 3,
          paddingBottom: () => 3,
        },
      },
    ],
    columnGap: 20,
    margin: [0, 0, 0, 12],
    unbreakable: true,
  };

  // ----- terms, notes, payment -----
  const section = (label: string, text: string): Content => ({
    stack: [
      { text: label, bold: true, fontSize: 9, color: COLORS.darkBlue, margin: [0, 0, 0, 2] },
      { text, fontSize: 9 },
    ],
    margin: [0, 0, 0, 7],
  });
  const terms: Content[] = [];
  if (data.paymentTerms?.trim()) terms.push(section(t("pdf.paymentTerms"), data.paymentTerms.trim()));
  if (data.notes?.trim()) terms.push(section(t("pdf.notes"), data.notes.trim()));
  const bank = joined([
    company.bankName && `${t("pdf.bank")}: ${company.bankName}`,
    company.iban && `${t("pdf.iban")}: ${company.iban}`,
  ]);
  if (bank) terms.push(section(t("pdf.payment"), bank));

  // ----- signatures -----
  const signature = (label: string, name: string): Column => ({
    width: "*",
    stack: [
      { text: label, bold: true, fontSize: 9, color: COLORS.darkBlue },
      { text: name, fontSize: 9, margin: [0, 2, 0, 0] },
      { canvas: [{ type: "line", x1: 0, y1: 22, x2: 200, y2: 22, lineWidth: 0.5, lineColor: COLORS.muted }] },
    ],
  });
  const signatures: Content = {
    columns: [signature(t("pdf.preparedBy"), data.preparedBy), signature(t("pdf.clientAcceptance"), "")],
    columnGap: 40,
    margin: [0, 8, 0, 0],
    unbreakable: true,
  };

  return {
    pageSize: "A4",
    pageMargins: [40, 40, 40, 50],
    info: {
      title: `${t("pdf.title")} ${data.quoteNumber} v${data.version}`,
      author: company.legalName,
      subject: data.title,
    },
    defaultStyle: { font: "Roboto", fontSize: 9, color: COLORS.text, lineHeight: 1.15 },
    ...(options.preview
      ? { watermark: { text: t("pdf.preview"), color: COLORS.preview, opacity: 0.08, bold: true, angle: -40 } }
      : {}),
    footer: (currentPage: number, pageCount: number): Content => ({
      columns: [
        {
          text: joined([company.legalName, company.fiscalNumber && `${t("pdf.fiscalNumber")} ${company.fiscalNumber}`, `${data.quoteNumber} v${data.version}`]),
          fontSize: 7.5,
          color: COLORS.muted,
        },
        {
          text: t("pdf.page", { page: currentPage, pages: pageCount }),
          fontSize: 7.5,
          color: COLORS.muted,
          alignment: "right",
          width: "auto",
        },
      ],
      margin: [40, 18, 40, 0],
    }),
    content: [header, rule, title, parties, lines, totals, ...terms, signatures],
  };
}

/** The definition, printed. */
export function renderPdf(definition: TDocumentDefinitions): Promise<Buffer> {
  return pdfmake.createPdf(definition).getBuffer();
}

export function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

// ---------- freezing: the PDF the client receives ----------

export interface FrozenPdf {
  file: string;
  sha256: string;
  language: Language;
  generatedAt: Date;
}

/**
 * Renders one revision's PDF for good — no preview mark — and writes it to
 * disk. The caller stores the columns in its own transaction and deletes the
 * file if that transaction fails. `date` is the day printed on it (the moment
 * the quote is marked sent); by default the revision's sentAt.
 *
 * Read through the pool, not the caller's transaction: Prisma sends the nested
 * reads at once, which one transaction connection must not take (pg 9 refuses
 * it). Nothing the PDF prints changes inside a status change, so the
 * committed revision is the right one to print.
 */
export async function writeFrozenPdf(
  quoteId: number,
  revisionId: number,
  lang: Language,
  date?: Date,
): Promise<FrozenPdf> {
  const loaded = await loadPdfData(prisma, quoteId, revisionId);
  if (!loaded) {
    throw new Error(`quote ${quoteId} has no revision ${revisionId}`);
  }
  if (date) loaded.data.date = date;

  const bytes = await renderPdf(
    buildQuoteDocument(loaded.data, await getCompanyDetails(), lang, { preview: false }),
  );
  const file = quotePdfFileName(loaded.data.quoteNumber, loaded.data.version);
  // "wx": never overwrite — a stored PDF is the record of what was sent.
  await fs.promises.writeFile(quotePdfPath(file), bytes, { flag: "wx" });
  return { file, sha256: sha256(bytes), language: lang, generatedAt: new Date() };
}

/** The revision columns a frozen PDF fills in. */
export function frozenColumns(frozen: FrozenPdf) {
  return {
    pdfFile: frozen.file,
    pdfSha256: frozen.sha256,
    pdfLanguage: frozen.language,
    pdfGeneratedAt: frozen.generatedAt,
  };
}

/**
 * A revision that was marked sent before PDFs existed has none stored: the
 * first download freezes it, dated when it was sent. If two downloads race,
 * the first one's file wins and the other's is deleted. Returns the stored
 * file name.
 */
export async function freezeSentRevision(
  quoteId: number,
  revisionId: number,
  lang: Language,
): Promise<string> {
  const holder: { file: string | null } = { file: null };
  try {
    return await prisma.$transaction(
      async (tx) => {
        const frozen = await writeFrozenPdf(quoteId, revisionId, lang);
        holder.file = frozen.file;
        const stored = await tx.quoteRevision.updateMany({
          where: { id: revisionId, pdfFile: null },
          data: frozenColumns(frozen),
        });
        if (stored.count === 1) return frozen.file;

        // Someone else froze it in the meantime: theirs is the record.
        discardQuotePdf(frozen.file);
        holder.file = null;
        const row = await tx.quoteRevision.findUniqueOrThrow({
          where: { id: revisionId },
          select: { pdfFile: true },
        });
        return row.pdfFile!;
      },
      { timeout: 20_000 },
    );
  } catch (err) {
    discardQuotePdf(holder.file);
    throw err;
  }
}
