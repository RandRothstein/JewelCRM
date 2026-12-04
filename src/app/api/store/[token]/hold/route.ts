import { NextRequest, NextResponse } from "next/server";
import { createHold } from "@/lib/holds";
import { resolveStoreToken, customerForStore } from "@/lib/store";
import { badRequest } from "@/lib/api";

/** Public endpoint: a valid store token authorises placing a hold. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const store = await resolveStoreToken(token);
  if (!store) return badRequest("Invalid store link", 404);
  if (store.kind === "expired") return badRequest("This store link has expired", 410);

  const b = await req.json().catch(() => ({}));
  const productId = String(b.productId || "");
  if (!productId) return badRequest("Product is required");

  const who = await customerForStore(store, b);
  if (!who.ok) return badRequest(`${who.error} to place a hold`);

  const result = await createHold({ productId, customerId: who.customerId, actorId: null, notes: "Placed via public store link" });
  if (!result.ok) return badRequest(result.error, result.status);
  return NextResponse.json(
    {
      productId,
      lockedPrice: result.hold.lockedPrice,
      expiresAt: result.hold.expiresAt,
      depositAmount: result.hold.depositAmount,
      depositPaymentUrl: result.depositPaymentUrl ?? null,
    },
    { status: 201 }
  );
}
