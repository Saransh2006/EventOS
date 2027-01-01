import { describe, expect, it } from "vitest";
import { autoMapping, parseSpreadsheet, validateImportRows } from "@/lib/import";

describe("spreadsheet import mapping", () => {
  it("preserves source positions around blank headers", () => {
    const parsed = parseSpreadsheet(Buffer.from("Name,,Registration ID\nAlice,ignored,A-1\n"), "participants.csv");
    expect(parsed.headers).toEqual(["Name", "Registration ID"]);
    expect(parsed.rows[0]).toEqual({ Name: "Alice", "Registration ID": "A-1" });
    const preview = validateImportRows(parsed.rows, autoMapping(parsed.headers), [], parsed.headers);
    expect(preview.counts.accepted).toBe(1);
  });

  it("rejects duplicate headers and ambiguous or unknown mappings", () => {
    expect(() => parseSpreadsheet(Buffer.from("Name,Name\nAlice,Bob\n"), "participants.csv")).toThrow("Column headers must be unique");
    const parsed = parseSpreadsheet(Buffer.from("Name,Registration ID\nAlice,A-1\n"), "participants.csv");
    expect(() => validateImportRows(parsed.rows, { name: "Name", registrationId: "Name" }, [], parsed.headers)).toThrow("cannot be mapped");
    expect(() => validateImportRows(parsed.rows, { name: "Name", registrationId: "Missing" }, [], parsed.headers)).toThrow("not present");
  });
});
