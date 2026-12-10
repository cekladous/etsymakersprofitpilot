/**
 * One machine catalog for the whole app.
 *
 * Both the machine form (Settings → Business) and the material settings dialog
 * (Tools → Material Settings) read from here, so a new machine is added once and
 * every screen sees it. Each model carries the laser type it actually has, so the
 * seller never has to state it separately: the machine decides it.
 *
 * `kind` splits laser machines from cutting machines. Laser-only screens show
 * `kind: 'laser'`, the machine form shows everything.
 *
 * REVIEWED_ON is shown to the seller as the catalog's age. When it gets stale, the
 * entry is the thing to update (see the note in the reply about moving this into
 * the database so it can be edited without a code change).
 */

export const REVIEWED_ON = '2026-12-09';

export const MACHINE_CATALOG = [
  {
    brand: 'atomstack', label: 'Atomstack', kind: 'laser', laserType: 'diode',
    models: ['A5 M50', 'A10 Pro', 'A20 Pro', 'X7 Pro', 'S10 Pro', 'P7 M40', 'Other'],
  },
  { brand: 'boss', label: 'Boss Laser', kind: 'laser', laserType: 'co2', models: ['LS-1416', 'LS-1630', 'HP-1610', 'HP-2440', 'LS-2436', 'Other'] },
  { brand: 'creality', label: 'Creality', kind: 'laser', laserType: 'diode', models: ['Falcon', 'Falcon 2', 'CV-30', 'Other'] },
  { brand: 'epilog', label: 'Epilog', kind: 'laser', laserType: 'co2', models: ['Zing 16', 'Zing 24', 'Fusion Pro', 'Fusion Edge', 'Other'] },
  { brand: 'fsl', label: 'Full Spectrum Laser', kind: 'laser', laserType: 'co2', models: ['Muse', 'H-Series', 'Pro Series', 'Other'] },
  {
    brand: 'generic', label: 'Generic/K40', kind: 'laser', laserType: 'co2',
    models: ['K40', 'Generic CO2', 'Generic Diode', 'Other'],
    overrides: { 'Generic Diode': { laserType: 'diode' } },
  },
  {
    brand: 'glowforge', label: 'Glowforge', kind: 'laser', laserType: 'co2',
    models: ['Basic', 'Plus', 'Pro', 'Aura', 'Other'],
    // Aura is the diode model; the rest are CO2.
    overrides: { Aura: { laserType: 'diode' } },
  },
  { brand: 'laserpecker', label: 'LaserPecker', kind: 'laser', laserType: 'diode', models: ['LP3', 'LP4', 'L1 Pro', 'L2', 'Other'] },
  { brand: 'longer', label: 'Longer', kind: 'laser', laserType: 'diode', models: ['Ray5', 'Laser B1', 'Other'] },
  { brand: 'monport', label: 'Monport', kind: 'laser', laserType: 'co2', models: ['40W', '50W', '60W', '80W', '100W', 'Other'] },
  { brand: 'omtech', label: 'OMTech', kind: 'laser', laserType: 'co2', models: ['40W', '50W', '60W', '80W', '100W', '130W', 'Other'] },
  { brand: 'ortur', label: 'Ortur', kind: 'laser', laserType: 'diode', models: ['LM2', 'LM3', 'Laser Master 3', 'H10', 'Other'] },
  { brand: 'thunder', label: 'Thunder Laser', kind: 'laser', laserType: 'co2', models: ['Nova 24', 'Nova 35', 'Nova 51', 'Odin', 'Other'] },
  { brand: 'trotec', label: 'Trotec', kind: 'laser', laserType: 'co2', models: ['Speedy 100', 'Speedy 300', 'Speedy 400', 'SP500', 'Other'] },
  { brand: 'wecreat', label: 'WeCreat', kind: 'laser', laserType: 'diode', models: ['Vision', 'Other'] },
  {
    brand: 'xtool', label: 'xTool', kind: 'laser', laserType: 'diode',
    models: ['D1', 'D1 Pro', 'M1', 'P2', 'P3', 'S1', 'F1', 'F1 Ultra', 'O1 Omni', 'Other'],
    overrides: {
      // CO2 models.
      P2: { laserType: 'co2' },
      P3: { laserType: 'co2' },
      // Fiber models.
      F1: { laserType: 'fiber' },
      'F1 Ultra': { laserType: 'fiber' },
      // The O1 Omni is a 4-in-1 UV/DTG/DTF printer whose laser head is a 60W mopa
      // fiber plus a 40W diode. Fiber is recorded as its laser type; it is a
      // printer first, so it is typed as one.
      'O1 Omni': { laserType: 'fiber', machineType: 'printer' },
    },
  },

  { brand: 'brother', label: 'Brother', kind: 'cutter', models: ['ScanNCut SDX85', 'ScanNCut SDX125', 'ScanNCut DX', 'Other'] },
  { brand: 'cricut', label: 'Cricut', kind: 'cutter', models: ['Maker', 'Maker 3', 'Explore 3', 'Explore Air 2', 'Venture', 'Joy', 'Joy Xtra', 'Other'] },
  { brand: 'graphtec', label: 'Graphtec', kind: 'cutter', models: ['CE6000', 'CE7000', 'FC9000', 'Other'] },
  { brand: 'roland', label: 'Roland', kind: 'cutter', models: ['GR-540', 'GX-24', 'BN2-20', 'BN2-20A', 'Other'] },
  { brand: 'silhouette', label: 'Silhouette', kind: 'cutter', models: ['Cameo 4', 'Cameo 5', 'Cameo Plus', 'Cameo Pro', 'Portrait 3', 'Portrait 4', 'Other'] },
  { brand: 'sizzix', label: 'Sizzix', kind: 'cutter', models: ['Big Shot', 'Vagabond 2', 'Other'] },
  { brand: 'uscutter', label: 'USCutter', kind: 'cutter', models: ['MH Series', 'SC2', 'LM2', 'Titan 3', 'Other'] },

  { brand: 'other', label: 'Other', kind: 'other', models: ['Custom'] },
];

const findBrand = (brand) =>
  MACHINE_CATALOG.find((b) => b.brand === String(brand || '').toLowerCase()) ||
  MACHINE_CATALOG.find((b) => b.label.toLowerCase() === String(brand || '').toLowerCase());

const findModel = (entry, model) =>
  (entry?.models || []).find((m) => m.toLowerCase() === String(model || '').toLowerCase());

/** Every brand, for the machine form. */
export const machineBrandOptions = () =>
  MACHINE_CATALOG.map((b) => ({ value: b.brand, label: b.label }));

/** Laser brands only, shaped for the material settings dialog. */
export const laserBrands = () =>
  MACHINE_CATALOG.filter((b) => b.kind === 'laser').map((b) => ({
    brand: b.brand,
    label: b.label,
    models: b.models,
  }));

export const modelsForBrand = (brand) => findBrand(brand)?.models || [];

/**
 * The laser type the chosen machine actually has: 'co2', 'diode', 'fiber', or ''
 * when the machine does not determine one (an unknown or generic model).
 */
export const laserTypeFor = (brand, model) => {
  const entry = findBrand(brand);
  if (!entry) return '';
  const name = findModel(entry, model);
  const override = name ? entry.overrides?.[name] : null;
  if (override?.laserType) return override.laserType;
  // "Other" is the seller's own machine: its type is unknown, so never guess it.
  if (name === 'Other') return '';
  // A specific model we know nothing about should not be guessed either.
  if (name && !entry.laserType) return '';
  return entry.laserType || '';
};

/** The machine type the chosen machine actually is. */
export const machineTypeFor = (brand, model) => {
  const entry = findBrand(brand);
  if (!entry) return '';
  const name = findModel(entry, model);
  const override = name ? entry.overrides?.[name] : null;
  if (override?.machineType) return override.machineType;
  if (entry.kind === 'cutter') return 'vinyl_cutter';
  if (entry.kind === 'laser') return 'laser';
  return '';
};

export const isCutterBrand = (brand) => findBrand(brand)?.kind === 'cutter';