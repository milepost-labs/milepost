/**
 * CSV generation for client-side download.
 *
 * Values are escaped per RFC 4180: fields containing commas, quotes or
 * newlines are wrapped in double quotes, and existing double quotes are
 * doubled.
 *
 * Formula injection defense (OWASP):
 * Any text cell whose first character is =, +, -, @, tab (\t), or carriage
 * return (\r) has a single quote (') prepended to prevent spreadsheets from
 * executing the value as a formula.
 *
 * Quoting applies on top of neutralization so the neutralizing single quote
 * remains inside any enclosing double quotes.
 *
 * Amounts that the application formats itself are explicitly marked numeric
 * (via `numericCell` or `{ numeric: true }`) to preserve valid negative numbers.
 * Free-text columns (programme names, descriptions, recipient and payee addresses,
 * and any other third-party influencable strings) default to text and are neutralized.
 *
 * Note on leading whitespace and look-alikes:
 * Per specification scope, only cells starting directly with the target characters
 * (=, +, -, @, \t, \r) are neutralized. Leading whitespace is not stripped, and
 * non-ASCII look-alikes are not normalized.
 */

import type { IndexedAward } from './indexer';
import type { ContributionCard } from './funding';
import { STROOPS_PER_UNIT } from './amount';

/**
 * A cell in a CSV row.
 * Can be a primitive string, number, bigint, null, or undefined,
 * or an object explicitly specifying `numeric: true` (or `raw: true`).
 */
export type CsvCell =
  | string
  | number
  | bigint
  | null
  | undefined
  | {
      value: string | number | bigint | null | undefined;
      numeric?: boolean;
      raw?: boolean;
    };

export interface EscapeCsvOptions {
  /** If true, the value is trusted as numeric and formula neutralization is skipped. */
  numeric?: boolean;
  /** Synonym for numeric. */
  raw?: boolean;
}

const FORMULA_START = /^[=+\-@\t\r]/;

/** Helper to explicitly mark a cell as a trusted numeric value. */
export function numericCell(
  value: string | number | bigint | null | undefined,
): { value: string; numeric: true } {
  return { value: value == null ? '' : String(value), numeric: true };
}

/** Escape a single CSV field with RFC 4180 quoting and formula neutralization. */
export function escapeCsvField(value: CsvCell, options?: EscapeCsvOptions): string {
  let rawStr: string;
  let isNumeric: boolean;

  if (typeof value === 'object' && value !== null && 'value' in value) {
    rawStr = value.value == null ? '' : String(value.value);
    isNumeric = Boolean(value.numeric || value.raw || options?.numeric || options?.raw);
  } else {
    rawStr = value == null ? '' : String(value);
    isNumeric = Boolean(options?.numeric || options?.raw);
  }

  let text = rawStr;
  if (!isNumeric && FORMULA_START.test(text)) {
    text = `'${text}`;
  }

  if (/[",\n\r]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

/** Build a CSV header or data row. */
export function csvRow(fields: CsvCell[]): string {
  return fields.map((f) => escapeCsvField(f)).join(',');
}

/**
 * Convert IndexedAward data into CSV rows.
 *
 * Amounts are exported both as raw stroops and as formatted decimal units
 * so nothing is lost to rounding. Amounts are marked numeric; recipient,
 * payee, mode, and metadata remain text.
 */
export function awardsToCsv(awards: IndexedAward[], indexedAt: string): string {
  const header = csvRow([
    'Recipient',
    'Granted (stroops)',
    'Granted (units)',
    'Released (stroops)',
    'Released (units)',
    'Tranches',
    'Tranches released',
    'Mode',
    'Payee',
    'Updated ledger',
  ]);

  const rows = awards.map((award) =>
    csvRow([
      award.recipient,
      numericCell(award.granted),
      numericCell(stroopsToUnits(award.granted)),
      numericCell(award.released),
      numericCell(stroopsToUnits(award.released)),
      String(award.tranches),
      String(award.tranchesReleased),
      award.mode,
      award.payee,
      String(award.updatedLedger),
    ]),
  );

  const notice = csvRow([
    `From the advisory public index. Indexed at ${indexedAt}.`,
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
  ]);

  return [header, notice, ...rows].join('\n');
}

/**
 * Convert a funder's contribution cards into CSV rows.
 *
 * Sample programmes are excluded. Amounts are formatted as decimal strings in
 * the programme's asset (never raw stroops).
 */
export function contributionsToCsv(cards: readonly ContributionCard[]): string {
  const header = csvRow([
    'programme id',
    'name',
    'asset',
    'contributed',
    'refunded',
    'refundable now',
    'phase',
  ]);

  const rows = cards
    .filter((card) => !card.sample)
    .map((card) => {
      const refundedAmount = card.refunded ? card.refundable : card.refundedSoFar;
      const refundableNow = card.claimable ? card.refundable : 0n;
      return csvRow([
        card.programmeId,
        card.name,
        card.asset ?? '',
        numericCell(stroopsToUnits(card.amount.toString())),
        numericCell(stroopsToUnits(refundedAmount.toString())),
        numericCell(stroopsToUnits(refundableNow.toString())),
        card.phase,
      ]);
    });

  return [header, ...rows].join('\n');
}

export interface PayeeCsvRow {
  address: string;
  label: string;
  status: string;
}

export interface SignedAttestationCsvRow {
  uid: string;
  programme: string;
  recipient: string;
  tranche: number | null;
  /** Milliseconds since the epoch, when this browser recorded it. */
  signedAt: number | null;
  status: string;
}

/**
 * The payee list as CSV: address, label, status. The address is the first
 * column, so the file pastes straight back into the bulk form, which reads the
 * first field of each line and skips the header.
 */
export function payeesToCsv(rows: readonly PayeeCsvRow[]): string {
  const header = csvRow(['address', 'label', 'status']);
  return [header, ...rows.map((r) => csvRow([r.address, r.label, r.status]))].join('\n');
}

/**
 * The verifier's signed attestations, one row per attestation. Callers pass
 * real entries only; sample rows are never part of the list.
 */
export function signedAttestationsToCsv(rows: readonly SignedAttestationCsvRow[]): string {
  const header = csvRow(['attestation id', 'programme', 'recipient', 'tranche', 'signed at', 'status']);
  const body = rows.map((r) =>
    csvRow([
      r.uid,
      r.programme,
      r.recipient,
      r.tranche === null ? '' : numericCell(r.tranche),
      r.signedAt === null ? '' : new Date(r.signedAt).toISOString(),
      r.status,
    ]),
  );
  return [header, ...body].join('\n');
}

/** Stroop string to decimal units string (7 decimal places, no trailing zeros). */
function stroopsToUnits(stroops: string): string {
  const value = BigInt(stroops);
  const whole = value / STROOPS_PER_UNIT;
  const fraction = value % STROOPS_PER_UNIT;
  if (fraction === 0n) return whole.toString();
  return `${whole}.${fraction.toString().padStart(7, '0').replace(/0+$/, '')}`;
}

/**
 * Trigger a browser download of a string as a file.
 */
export function downloadFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
