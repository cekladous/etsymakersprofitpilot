/**
 * The identity of an Etsy statement line.
 *
 * A line is identified by the charge itself: its date, type, amount, description,
 * the order it belongs to, and the listing or reference Etsy prints in the Info
 * column. The month is a prefix, never the identity.
 *
 * Etsy repeats genuinely identical charges (eleven 20c Etsy Plus listing credits on
 * one day, the same listing renewed twice), so an occurrence counter keeps those
 * apart. Two mistakes this replaces: keying without Info made two different listings
 * renewed on the same day at the same price collapse onto one key and read as one fee
 * recorded four times; keying on the row's position made a reordered re-import of the
 * same file create duplicates.
 *
 * src/components/imports/UnifiedEtsyStatementImport.jsx mirrors this rule, because the
 * frontend cannot import from here. A change in one has to be made in the other, or new
 * imports stop matching the lines already stored.
 */

const hash36 = (str: string) => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash = hash & hash;
  }
  return Math.abs(hash).toString(36);
};

export const lineUidBase = (
  date: any,
  type: any,
  amount: any,
  description: any,
  orderId: any,
  info: any
) => `${date}|${type}|${amount}|${description}|${orderId || ""}|${info || ""}`;

export const lineUidFor = (base: string, month: string, occurrence: number) =>
  `${month}_${hash36(base)}${occurrence ? `_${occurrence}` : ""}`;