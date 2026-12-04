import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { requireAdmin } from '../../shared/adminAuth.ts';

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const auth = await requireAdmin(base44);
    if (auth.error) {
      return Response.json({ error: auth.error }, { status: auth.status });
    }
    const user = auth.user;

    console.log(`[AUDIT] fixDecemberNetPayouts invoked by user ${user.id} (${user.email || 'no email'})`);

    // Scope to the calling admin's own records — never modify other users' data
    const decemberOrders = await base44.entities.EtsyOrder.filter({ owner_user_id: user.id });
    const decemberFiltered = decemberOrders.filter(o => 
      o.sale_date && o.sale_date.startsWith('2025-12')
    );

    console.log(`Found ${decemberFiltered.length} December orders`);

    // Get all order fees
    const allOrderFees = await base44.entities.OrderFee.filter({ owner_user_id: user.id });
    const feeMap = {};
    allOrderFees.forEach(f => {
      feeMap[f.order_id] = f;
    });

    // Update each December order with corrected net payout
    let updated = 0;
    for (const order of decemberFiltered) {
      const fees = feeMap[order.order_id];
      const totalFees = fees ? fees.total_fees : 0;
      const correctNetPayout = order.order_value - totalFees;

      // Only update if it's different
      if (order.order_net !== correctNetPayout) {
        await base44.entities.EtsyOrder.update(order.id, {
          order_net: correctNetPayout
        });
        updated++;
        console.log(`Updated order #${order.order_id}: ${order.order_net} → ${correctNetPayout}`);
      }
    }

    return Response.json({ 
      success: true,
      total: decemberFiltered.length,
      updated: updated,
      message: `Fixed ${updated} orders in December 2025`
    });
  } catch (error) {
    console.error('Error:', error);
    return Response.json({ error: error.message }, { status: 500 });
  }
});