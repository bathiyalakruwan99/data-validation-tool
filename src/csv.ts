function* characters(source: string | Iterable<string>): Generator<string> {
  let carriage = "";
  for (const chunk of typeof source === "string" ? [source] : source) {
    if (!chunk) continue;
    const text = carriage + chunk;
    carriage = text.endsWith("\r") ? "\r" : "";
    const content = carriage ? text.slice(0, -1) : text;
    for (const [character] of content.matchAll(/\r\n|[\s\S]/gu)) yield character;
  }
  if (carriage) yield carriage;
}

export function* parseCsv(source: string | Iterable<string>): Generator<[row: number, cells: string[]]> {
  let row = 1;
  let startRow = 1;
  let cells: string[] = [];
  let field = "";
  let fieldLength = 0;
  let state: "start" | "plain" | "quoted" | "closed" = "start";

  function append(value: string): void {
    fieldLength += value === "\r\n" ? 2 : 1;
    if (fieldLength > 131072) throw new Error("field larger than field limit (131072)");
    field += value;
  }

  function endField(): void {
    cells.push(field);
    field = "";
    fieldLength = 0;
    state = "start";
  }

  for (const value of characters(source)) {
    const newline = value === "\n" || value.startsWith("\r");
    if (state === "quoted") {
      if (value === '"') state = "closed";
      else append(value);
    } else if (state === "closed" && value === '"') {
      append(value);
      state = "quoted";
    } else if (newline) {
      if (state !== "start" || cells.length) endField();
      yield [startRow, cells];
      cells = [];
      startRow = row + 1;
    } else if (value === ",") {
      endField();
    } else if (state === "closed") {
      throw new Error("',' expected after '\"'");
    } else if (state === "start" && value === '"') {
      state = "quoted";
    } else {
      append(value);
      state = "plain";
    }
    if (newline) row++;
  }

  if (state === "quoted") throw new Error("unexpected end of data");
  if (state !== "start" || cells.length) {
    endField();
    yield [startRow, cells];
  }
}

export function csvRow(fields: string[]): string {
  return fields.map(field => /[,"\n\r]/.test(field) || (fields.length === 1 && field === "")
    ? '"' + field.replace(/"/g, '""') + '"'
    : field).join(",") + "\r\n";
}
