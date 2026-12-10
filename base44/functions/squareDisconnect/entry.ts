import { createClientFromRequest } from "npm:@base44/sdk@0.8.40";
import { requireUser } from "../../shared/authGate.ts";
import { revokeConnection } from "../../shared/squareOauth.ts";

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const { user, response } = await requireUser(base44);
    if (response) return response;

    const conns = await base44.asServiceRole.entities.SquareConnection.filter({
      owner_user_id: user.id,
      status: "active",
    });
    for (const c of conns || []) {
      await revokeConnection(base44, c);
    }
    return Response.json({ success: true });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}