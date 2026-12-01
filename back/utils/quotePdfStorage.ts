import path from "node:path";
import fs from "node:fs";

/**
 * The quote PDFs clients received live on disk, next to the brochures; the
 * revision keeps only the generated file name and the SHA-256 of its bytes.
 * cwd is back/ under npm in dev and prod; UPLOADS_DIR moves the whole tree.
 */
export const QUOTE_PDFS_DIR = path.resolve(
  process.env.UPLOADS_DIR ?? path.join(process.cwd(), "uploads"),
  "quotes",
);

// Idempotent, once per boot: an unwritable disk fails at startup, not when a
// quote is marked sent.
fs.mkdirSync(QUOTE_PDFS_DIR, { recursive: true });

/**
 * "EC-2026-0001-v1.0-1764582000000.pdf". The quote number and version come
 * from the database (never from a request), and the timestamp means a file is
 * never overwritten in place.
 */
export function quotePdfFileName(quoteNumber: string, version: string): string {
  return `${quoteNumber}-v${version}-${Date.now()}.pdf`;
}

export function quotePdfPath(storedName: string): string {
  return path.join(QUOTE_PDFS_DIR, storedName);
}

/**
 * Fire-and-forget unlink for a file whose transaction rolled back. Never
 * fails the request: a leftover file only wastes disk.
 */
export function discardQuotePdf(storedName: string | null): void {
  if (!storedName) return;
  void fs.promises.unlink(quotePdfPath(storedName)).catch((err) => {
    console.error(`[quote-pdfs] could not delete ${storedName}:`, err);
  });
}
