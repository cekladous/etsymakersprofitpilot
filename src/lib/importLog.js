import { base44 } from '@/api/base44Client';

/**
 * Records one import into OrderImportBatch, the app's import log.
 *
 * EtsyStatementImport already carries the monthly statements, deposits and the API
 * ledger. Every other importer writes here so one history panel can show them all:
 * what was imported, when, and which months it covered.
 *
 * Coverage is recorded as a RANGE, not a single month. A file that spans January to June
 * covered all six months, and recording only the last one would make the app think the
 * other five were never loaded, which is exactly the false gap this must never report.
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

/** First and last month present in the imported rows: the real period the file covered. */
export const monthRangeFromDates = (values) => {
  const months = (values || []).map(monthOf).filter(Boolean).sort();
  if (!months.length) return { from: null, to: null };
  return { from: months[0], to: months[months.length - 1] };
};

export async function logImport({
  kind,
  fileName,
  rows = 0,
  coveredMonth = null,
  coveredFrom = null,
  coveredTo = null,
  status = 'success',
  notes = '',
}) {
  try {
    const me = await base44.auth.me();
    if (!me?.id) return;
    const from = coveredFrom || coveredMonth || null;
    const to = coveredTo || coveredMonth || null;
    await base44.entities.OrderImportBatch.create({
      owner_user_id: me.id,
      channel: kind,
      covered_month: coveredMonth || to,
      covered_from: from,
      covered_to: to,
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