import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { requireAdmin } from '../../shared/adminAuth.ts';

const parseMoney = (v) => {
  if (v === null || v === undefined || v === "") return 0;
  const str = String(v ?? "").trim();
  const isNegative = str.includes("(") && str.includes(")");
  const cleaned = str.replace(/[$(),\s]/g, "");
  const num = parseFloat(cleaned);
  return (isNaN(num) ? 0 : num) * (isNegative ? -1 : 1);
};

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const auth = await requireAdmin(base44);
    if (auth.error) {
      return Response.json({ error: auth.error }, { status: auth.status });
    }
    const user = auth.user;

    console.log(`[AUDIT] fixDepositAmounts invoked by user ${user.id} (${user.email || 'no email'})`);

    // Fetch deposits scoped to the calling admin — never access other users' data
    const allDeposits = await base44.entities.Transfer.filter({ owner_user_id: user.id });
    const depositsToFix = allDeposits.filter(d => 
      d.type === "etsy_deposit" && (!d.amount || d.amount === 0)
    );

    let fixed = 0;
    let skipped = 0;

    for (const deposit of depositsToFix) {
      const notes = deposit.notes || "";
      const amountMatch = notes.match(/\$[\d,]+\.?\d*/);
      
      if (amountMatch) {
        const extractedAmount = parseMoney(amountMatch[0]);
        if (extractedAmount > 0) {
          await base44.entities.Transfer.update(deposit.id, {
            amount: extractedAmount
          });
          fixed++;
        } else {
          skipped++;
        }
      } else {
        skipped++;
      }
    }

    return Response.json({
      success: true,
      message: `Fixed ${fixed} deposits, skipped ${skipped} (no amount found in description)`,
      fixed,
      skipped,
      total: depositsToFix.length
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
});