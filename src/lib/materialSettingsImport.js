/**
 * Reading a seller's laser settings out of a pasted table or an exported file.
 *
 * The rule is that nothing is guessed. A column is matched by name against the
 * aliases below; a value that is missing, non-numeric, in inches, or belongs to a
 * machine we do not know is held back with the reason, never coerced. The laser
 * type always comes from the machine list, because the machine decides it.
 */

export const COLUMN_ALIASES = {
  brand: ["brand", "machine brand", "manufacturer", "make"],
  model: ["model", "machine", "machine model"],
  laser_type: ["laser_type", "laser type", "laser", "type"],
  material_category: ["material_category", "material category", "category", "material type"],
  material_name: ["material_name", "material name", "material", "name"],
  thickness_mm: ["thickness_mm", "thickness (mm)", "thickness mm", "thickness", "mm"],
  operation: ["operation", "op", "mode", "action"],
  speed_mm_s: ["speed_mm_s", "speed (mm/s)", "speed mm/s", "speed", "mm/s"],
  power_min_pct: ["power_min_pct", "power min (%)", "power min", "min power", "power_min"],
  power_max_pct: ["power_max_pct", "power max (%)", "power max", "max power", "power_max"],
  passes: ["passes", "pass", "number of passes"],
  dpi_lpi: ["dpi_lpi", "dpi/lpi", "dpi", "lpi", "resolution"],
  frequency_hz: ["frequency_hz", "frequency (hz)", "frequency", "freq"],
  notes: ["notes", "note", "comment", "comments"],
};

const normaliseHeader = (h) => String(h ?? "").trim().toLowerCase().replace(/\s+/g, " ");

export const canonicalField = (header) => {
  const h = normaliseHeader(header);
  for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
    if (aliases.includes(h)) return field;
  }
  return null;
};

/** Split one line, honouring quoted cells so a comma inside a name survives. */
function splitLine(line, delimiter) {
  const cells = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = "";
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  return cells;
}

/** A pasted or uploaded table into an array of header-keyed rows. */
export function parseDelimited(text) {
  const lines = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => line.trim() !== "");
  if (lines.length < 2) return [];

  const delimiter = lines[0].includes("\t") ? "\t" : ",";
  const headers = splitLine(lines[0], delimiter).map((h) => h.trim());

  return lines.slice(1).map((line) => {
    const cells = splitLine(line, delimiter);
    const row = {};
    headers.forEach((header, index) => {
      if (header) row[header] = (cells[index] ?? "").trim();
    });
    return row;
  });
}

const identity = (s) =>
  [s.brand, s.model, s.material_name, s.thickness_mm ?? "", s.operation]
    .map((v) => String(v ?? "").trim().toLowerCase())
    .join("|");

const numeric = (value) => {
  const text = String(value ?? "").trim();
  if (text === "") return null;
  return Number.isFinite(Number(text)) ? Number(text) : NaN;
};

/**
 * @param rows      header-keyed rows from parseDelimited or a spreadsheet
 * @param catalog   { laserBrands, laserTypeFor } from useMachineCatalog
 * @param existing  the seller's current settings, so an identical row is not duplicated
 */
export function validateRows(rows, { laserBrands, laserTypeFor }, existing = []) {
  const brands = laserBrands();
  const findBrand = (value) => {
    const key = String(value ?? "").trim().toLowerCase();
    return brands.find((b) => b.brand === key) || brands.find((b) => b.label.toLowerCase() === key);
  };

  const seen = new Set(existing.map(identity));
  const ready = [];
  const problems = [];
  let duplicates = 0;

  rows.forEach((raw, index) => {
    const row = {};
    for (const [header, value] of Object.entries(raw)) {
      const field = canonicalField(header);
      if (field && row[field] === undefined) row[field] = String(value ?? "").trim();
    }

    const reasons = [];
    const notes = [];

    const brandRaw = row.brand || "";
    const modelRaw = row.model || "";
    const brand = findBrand(brandRaw);

    if (!brandRaw) reasons.push("no machine brand");
    else if (!brand) reasons.push(`brand "${brandRaw}" is not in the machine list`);

    if (!modelRaw) reasons.push("no machine model");
    else if (brand && !brand.models.some((m) => m.toLowerCase() === modelRaw.toLowerCase())) {
      reasons.push(`model "${modelRaw}" is not listed for ${brand.label}`);
    }

    const materialName = row.material_name || "";
    if (!materialName) reasons.push("no material name");

    const operation = (row.operation || "").toLowerCase();
    if (!operation) reasons.push("no operation");
    else if (operation !== "cut" && operation !== "engrave") {
      reasons.push(`operation "${row.operation}" is not cut or engrave`);
    }

    const thicknessRaw = row.thickness_mm || "";
    let thickness = null;
    if (thicknessRaw) {
      if (/in\b|inch|"/i.test(thicknessRaw)) {
        reasons.push("thickness looks like inches, convert it to mm");
      } else {
        const parsed = numeric(thicknessRaw);
        if (Number.isNaN(parsed)) reasons.push(`thickness "${thicknessRaw}" is not a number`);
        else thickness = parsed;
      }
    }

    const readNumber = (label, value, required) => {
      const text = String(value ?? "").trim();
      if (text === "") {
        if (required) reasons.push(`no ${label}`);
        return null;
      }
      const parsed = numeric(text);
      if (Number.isNaN(parsed)) {
        reasons.push(`${label} "${text}" is not a number`);
        return null;
      }
      return parsed;
    };

    const speed = readNumber("speed", row.speed_mm_s, true);
    const powerMin = readNumber("power minimum", row.power_min_pct, false);
    const powerMax = readNumber("power maximum", row.power_max_pct, false);
    const dpi = readNumber("DPI/LPI", row.dpi_lpi, false);
    const frequency = readNumber("frequency", row.frequency_hz, false);

    let passes = 1;
    if (String(row.passes ?? "").trim() !== "") {
      const parsed = numeric(row.passes);
      if (Number.isNaN(parsed) || parsed < 1 || !Number.isInteger(parsed)) {
        reasons.push(`passes "${row.passes}" is not a whole number of one or more`);
      } else {
        passes = parsed;
      }
    }

    let laserType = "";
    if (brand) {
      laserType = laserTypeFor(brand.brand, modelRaw) || "";
      const fromFile = (row.laser_type || "").toLowerCase();
      if (!laserType) {
        reasons.push(
          `the laser type cannot be determined for ${brand.label} ${modelRaw}, set it on the machine first`
        );
      } else if (fromFile && fromFile !== laserType) {
        notes.push(`laser type taken from the machine (${laserType}), not the file (${fromFile})`);
      }
    }

    if (reasons.length > 0) {
      problems.push({ line: index + 2, reason: reasons.join("; ") });
      return;
    }

    const setting = {
      brand: brand.brand,
      model: modelRaw,
      laser_type: laserType,
      material_category: row.material_category || "",
      material_name: materialName,
      thickness_mm: thickness,
      operation,
      speed_mm_s: speed,
      power_min_pct: powerMin,
      power_max_pct: powerMax,
      passes,
      dpi_lpi: dpi,
      frequency_hz: frequency,
      notes: [row.notes || "", ...notes].filter(Boolean).join(" "),
      source_type: "User",
      active: true,
    };

    if (seen.has(identity(setting))) {
      duplicates += 1;
      return;
    }
    seen.add(identity(setting));
    ready.push(setting);
  });

  return { ready, problems, duplicates };
}