import { createClientFromRequest } from "npm:@base44/sdk@0.8.44";
import { requireUser } from "../../shared/authGate.ts";

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const { user, response } = await requireUser(base44);
    if (response) return response;

    const conns = await base44.asServiceRole.entities.EtsyConnection.filter({
      owner_user_id: user.id,
      status: "active",
    });
    for (const c of conns || []) {
      await base44.asServiceRole.entities.EtsyConnection.update(c.id, {
        status: "disconnected",
        access_token: "",
        refresh_token: "",
      });
    }

    return Response.json({ disconnected: true });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}