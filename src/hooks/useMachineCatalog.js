import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { MACHINE_CATALOG, REVIEWED_ON } from "@/lib/machineCatalog";

/**
 * The machine list as data, read from MachineCatalogEntry.
 *
 * An admin edits it in Settings > Machines, so a new machine reaches the machine
 * form and the material settings dialog without a code change. The list in code
 * stays as the seed and as the fallback for the moment before the first query
 * resolves, so both screens always render a full list.
 *
 * The brand and model still decide the laser type. A stored empty laser_type means
 * "this machine does not determine one" (an "Other" model, or a machine with no
 * laser), and that is returned as empty rather than guessed.
 */

const lower = (v) => String(v || "").trim().toLowerCase();

const laserTypeOf = (brand, model) => {
  if (model === "Other") return "";
  const override = brand.overrides?.[model]?.laserType;
  if (override) return override;
  return brand.kind === "laser" ? brand.laserType : "";
};

const machineTypeOf = (brand, model) => {
  const override = brand.overrides?.[model]?.machineType;
  if (override) return override;
  if (brand.kind === "cutter") return "vinyl_cutter";
  if (brand.kind === "laser") return "laser";
  return "";
};

const SEEDED = MACHINE_CATALOG.map((brand) => ({
  brand: brand.brand,
  label: brand.label,
  kind: brand.kind,
  models: brand.models,
  types: Object.fromEntries(brand.models.map((m) => [m, laserTypeOf(brand, m)])),
  machineTypes: Object.fromEntries(brand.models.map((m) => [m, machineTypeOf(brand, m)])),
}));

export default function useMachineCatalog() {
  const { data, isLoading } = useQuery({
    queryKey: ["machine-catalog"],
    queryFn: () => base44.entities.MachineCatalogEntry.filter({ active: true }, "brand", 500),
    staleTime: 5 * 60 * 1000,
  });

  const groups = useMemo(() => {
    const rows = Array.isArray(data) ? data : [];
    if (!rows.length) return SEEDED;

    const byBrand = new Map();
    for (const row of rows) {
      const key = lower(row.brand);
      let group = byBrand.get(key);
      if (!group) {
        group = {
          brand: key,
          label: row.label || key,
          kind: row.kind || "laser",
          models: [],
          types: {},
          machineTypes: {},
        };
        byBrand.set(key, group);
      }
      if (!group.models.includes(row.model)) group.models.push(row.model);
      group.types[row.model] = row.laser_type || "";
      group.machineTypes[row.model] = row.machine_type || "";
    }
    return [...byBrand.values()];
  }, [data]);

  const reviewedOn =
    (Array.isArray(data) && data.length > 0 && data[0].reviewed_on) || REVIEWED_ON;

  const findBrand = (brand) => {
    const key = lower(brand);
    return groups.find((g) => g.brand === key) || groups.find((g) => lower(g.label) === key);
  };

  const findModel = (group, model) =>
    (group?.models || []).find((m) => lower(m) === lower(model));

  return {
    isLoading,
    reviewedOn,
    machineBrandOptions: () => groups.map((g) => ({ value: g.brand, label: g.label })),
    laserBrands: () =>
      groups
        .filter((g) => g.kind === "laser")
        .map((g) => ({ brand: g.brand, label: g.label, models: g.models })),
    modelsForBrand: (brand) => findBrand(brand)?.models || [],
    laserTypeFor: (brand, model) => {
      const group = findBrand(brand);
      if (!group) return "";
      const name = findModel(group, model);
      return name ? group.types[name] || "" : "";
    },
    machineTypeFor: (brand, model) => {
      const group = findBrand(brand);
      if (!group) return "";
      const name = findModel(group, model);
      if (name && group.machineTypes[name]) return group.machineTypes[name];
      if (group.kind === "cutter") return "vinyl_cutter";
      if (group.kind === "laser") return "laser";
      return "";
    },
    isCutterBrand: (brand) => findBrand(brand)?.kind === "cutter",
  };
}