import { base44 } from '@/api/base44Client';

/**
 * Records one import into OrderImportBatch, the app's import log.
 *
 * EtsyStatementImport already carries the monthly statements, deposits and the API
 * ledger. Every other importer writes here so one history panel can show them all:
 * what was imported, when, and which month it covered.
 */

const monthOf = (value) => {
  if (!value) return null;
  const text = String(value).trim();
  const iso = text.match(/^(\d{4})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const date = new Date(text);
  if (!isNaN(date)) return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  return null;
};

/** Latest month present in a list of dates, used when a file has no month of its own. */
export const monthFromDates = (values) => {
  const months = (values || []).map(monthOf).filter(Boolean).sort();
  return months.length ? months[months.length - 1] : null;
};

export async function logImport({
  kind,
  fileName,
  rows = 0,
  coveredMonth = null,
  status = 'success',
  notes = '',
}) {
  try {
    const me = await base44.auth.me();
    if (!me?.id) return;
    await base44.entities.OrderImportBatch.create({
      owner_user_id: me.id,
      channel: kind,
      covered_month: coveredMonth,
      source_file_name: fileName || 'upload',
      imported_at: new Date().toISOString(),
      row_count: rows,
      status,
      notes,
    });
  } catch (error) {
    // The history is a record of an import that already succeeded; failing to log
    // it must never turn a good import into an error for the seller.
    console.warn('Import history not recorded:', error?.message);
  }
}