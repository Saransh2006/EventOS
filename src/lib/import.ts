import * as XLSX from "xlsx";
import { z } from "zod";
import {
  invalid,
  normalizeContact,
  normalizeExternalId,
  normalizeName,
  type JsonObject,
} from "./domain";
import { importMappingSchema, participantRowSchema } from "./validation";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 10_000;

export const CANONICAL_PARTICIPANT_FIELDS = [
  "name",
  "registrationId",
  "email",
  "phone",
  "affiliation",
  "department",
  "year",
  "registrationStatus",
] as const;

export type ParticipantField = (typeof CANONICAL_PARTICIPANT_FIELDS)[number];
export type ImportCategory = "accepted" | "duplicate" | "invalid" | "skipped";

export type ImportRow = {
  rowNumber: number;
  category: ImportCategory;
  errors: string[];
  data?: JsonObject;
};

export type ImportPreview = {
  headers: string[];
  mapping: Record<string, string>;
  rows: ImportRow[];
  counts: Record<ImportCategory, number>;
};

export type ExistingParticipant = {
  externalRegistrationKey?: string | null;
  email?: string | null;
  phone?: string | null;
  name: string;
  affiliation?: string | null;
};

const aliases: Record<ParticipantField, string[]> = {
  name: ["name", "full name", "participant name", "student name"],
  registrationId: ["registration id", "registrationid", "reg id", "registration number", "reg number", "id"],
  email: ["email", "email address", "email id"],
  phone: ["phone", "phone number", "mobile", "mobile number"],
  affiliation: ["affiliation", "institution", "college", "university"],
  department: ["department", "branch", "departement"],
  year: ["year", "academic year", "batch"],
  registrationStatus: ["registration status", "status"],
};

export function parseSpreadsheet(buffer: Buffer, filename: string): { headers: string[]; rows: Record<string, unknown>[] } {
  const extension = filename.split(".").pop()?.toLowerCase();
  if (!extension || !["csv", "xlsx", "xls"].includes(extension)) {
    invalid("Unsupported file type. Upload CSV, XLSX, or XLS");
  }
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMPORT_BYTES) {
    invalid("File is empty or exceeds the 5 MB import limit");
  }
  if (["xlsx", "xls"].includes(extension) && buffer[0] !== 0x50 && buffer[0] !== 0xd0) {
    invalid("Spreadsheet signature is invalid");
  }
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
  } catch {
    invalid("The spreadsheet could not be parsed");
  }
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) invalid("The spreadsheet has no worksheets");
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], {
    header: 1,
    defval: "",
    raw: false,
  });
  if (matrix.length === 0) invalid("The spreadsheet has no rows");
  const columns = matrix[0]
    .map((header, index) => ({ header: String(header).trim(), index }))
    .filter((column) => Boolean(column.header));
  if (columns.length === 0) invalid("The first row must contain column headers");
  if (new Set(columns.map((column) => column.header)).size !== columns.length) invalid("Column headers must be unique");
  const headers = columns.map((column) => column.header);
  if (matrix.length - 1 > MAX_IMPORT_ROWS) invalid(`Import is limited to ${MAX_IMPORT_ROWS} data rows`);
  const rows = matrix.slice(1).map((row) => {
    const record: Record<string, unknown> = {};
    columns.forEach((column) => {
      record[column.header] = row[column.index] ?? "";
    });
    return record;
  });
  return { headers, rows };
}

export function autoMapping(headers: string[]): Record<string, string> {
  const normalized = headers.map((header) => header.toLowerCase().trim());
  const mapping: Record<string, string> = {};
  for (const field of CANONICAL_PARTICIPANT_FIELDS) {
    const index = normalized.findIndex((header) => aliases[field].includes(header));
    if (index >= 0) mapping[field] = headers[index];
  }
  return mapping;
}

/** Validate browser-supplied mappings against the actual source columns. */
export function normalizeImportMapping(headers: string[], mappingInput: Record<string, string>) {
  if (!mappingInput || typeof mappingInput !== "object" || Array.isArray(mappingInput)) invalid("Invalid column mapping");
  const allowedFields = new Set<string>(CANONICAL_PARTICIPANT_FIELDS);
  const mapping: Record<string, string> = {};
  for (const [field, source] of Object.entries(mappingInput)) {
    if (!allowedFields.has(field)) invalid(`Unknown participant field: ${field}`);
    if (source === "" || source === null || source === undefined) continue;
    if (typeof source !== "string" || !headers.includes(source)) invalid(`Column "${String(source)}" is not present in the spreadsheet`);
    if (Object.values(mapping).includes(source)) invalid("A spreadsheet column cannot be mapped to more than one participant field");
    mapping[field] = source;
  }
  const result = importMappingSchema.safeParse(mapping);
  if (!result.success) invalid("Invalid column mapping", result.error.issues);
  return result.data;
}

function valueFor(row: Record<string, unknown>, mapping: Record<string, string>, field: string): string {
  const source = mapping[field];
  if (!source) return "";
  return String(row[source] ?? "").trim();
}

function duplicateKey(data: JsonObject): string {
  return `id:${normalizeExternalId(String(data.registrationId ?? ""))}`;
}

function contactKey(data: JsonObject): string {
  const contact = String(data.email || data.phone || "");
  return contact ? `contact:${normalizeContact(contact)}` : "";
}

export function validateImportRows(
  rows: Record<string, unknown>[],
  mappingInput: Record<string, string>,
  existing: ExistingParticipant[] = [],
  headers?: string[],
): ImportPreview {
  const sourceHeaders = headers ?? Object.keys(rows[0] ?? {});
  const mapping = normalizeImportMapping(sourceHeaders, mappingInput);
  const validated: ImportRow[] = [];
  const seenIds = new Set<string>();
  const seenContacts = new Set<string>();
  const existingIds = new Set(
    existing.map((participant) => participant.externalRegistrationKey).filter(Boolean).map(String),
  );
  const existingContacts = new Set(
    existing
      .map((participant) => participant.email || participant.phone)
      .filter(Boolean)
      .map((contact) => `contact:${normalizeContact(String(contact))}`),
  );

  rows.forEach((row, index) => {
    const rowNumber = index + 2; // header is row 1
    if (Object.values(row).every((value) => String(value ?? "").trim() === "")) {
      validated.push({ rowNumber, category: "skipped", errors: [] });
      return;
    }
    const candidate = {
      name: valueFor(row, mapping, "name"),
      registrationId: valueFor(row, mapping, "registrationId"),
      email: valueFor(row, mapping, "email"),
      phone: valueFor(row, mapping, "phone"),
      affiliation: valueFor(row, mapping, "affiliation"),
      department: valueFor(row, mapping, "department"),
      year: valueFor(row, mapping, "year"),
      registrationStatus: valueFor(row, mapping, "registrationStatus") || "REGISTERED",
    };
    const parsed = participantRowSchema.safeParse(candidate);
    if (!parsed.success) {
      validated.push({
        rowNumber,
        category: "invalid",
        errors: parsed.error.issues.map((issue) => `${issue.path.join(".") || "row"}: ${issue.message}`),
      });
      return;
    }
    const data = parsed.data as unknown as JsonObject;
    const idKey = duplicateKey(data);
    const contact = contactKey(data);
    const normalizedId = normalizeExternalId(String(data.registrationId));
    const duplicate =
      existingIds.has(normalizedId) ||
      seenIds.has(idKey) ||
      (contact !== "" && (existingContacts.has(contact) || seenContacts.has(contact)));
    if (duplicate) {
      validated.push({
        rowNumber,
        category: "duplicate",
        errors: ["Likely duplicate participant; review before importing"],
        data,
      });
      return;
    }
    seenIds.add(idKey);
    if (contact) seenContacts.add(contact);
    validated.push({ rowNumber, category: "accepted", errors: [], data });
  });

  const counts: Record<ImportCategory, number> = { accepted: 0, duplicate: 0, invalid: 0, skipped: 0 };
  for (const row of validated) counts[row.category] += 1;
  return { headers: sourceHeaders, mapping, rows: validated, counts };
}

export function importErrorCsv(preview: ImportPreview): string {
  const lines = ["row,category,errors"];
  for (const row of preview.rows) {
    if (row.category === "accepted" || row.category === "skipped") continue;
    lines.push([row.rowNumber, row.category, `"${row.errors.join("; ").replaceAll('"', '""')}"`].join(","));
  }
  return lines.join("\n");
}

export function participantsToCsv(participants: Array<Record<string, unknown>>): string {
  const fields = ["name", "registrationId", "email", "phone", "affiliation", "department", "year", "registrationStatus"];
  const escape = (value: unknown) => {
    let text = String(value ?? "");
    // Prevent spreadsheet formula injection when an authorized export is opened.
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  return [fields.join(","), ...participants.map((participant) => fields.map((field) => escape(participant[field])).join(","))].join("\n");
}

export function assertImportMapping(mapping: Record<string, string>) {
  try {
    importMappingSchema.parse(mapping);
  } catch (error) {
    if (error instanceof z.ZodError) invalid("Invalid column mapping", error.issues);
    throw error;
  }
}

export function normalizedNameForMatch(name: string): string {
  return normalizeName(name);
}
