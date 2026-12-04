import { prisma } from "@/lib/prisma";

export type CountMethod = "RFID_MOCK" | "RFID_READER" | "MANUAL";

export function rfidProvider(): "mock" | "reader" {
  return process.env.RFID_PROVIDER === "reader" ? "reader" : "mock";
}

/** A tag payload starts with the SKU; anything after "#", ":" or "/" is the piece serial (e.g. JWL-1001#0003). */
export function skuFromTag(tag: string) {
  return tag.trim().split(/[#:/]/)[0].toUpperCase();
}

/** Mock RFID scan: randomly under-reports one piece on the rack. */
export async function mockRackCounts(rackId: string) {
  const products = await prisma.product.findMany({ where: { rackId } });
  return Object.fromEntries(products.map((p, i) => [p.sku, i === 0 && p.stockQty > 0 ? p.stockQty - 1 : p.stockQty]));
}

/** Unique tags read by a reader, counted per SKU (a tag read twice is one piece). */
export function countTags(tags: string[]) {
  const counts: Record<string, number> = {};
  for (const tag of new Set(tags.map((t) => t.trim()).filter(Boolean))) {
    const sku = skuFromTag(tag);
    counts[sku] = (counts[sku] || 0) + 1;
  }
  return counts;
}

/**
 * Compares counted quantities with expected stock for every product on the rack and records
 * mismatches for manager approval. Tags for products that belong elsewhere are listed in the notes.
 */
export async function recordRackCount(input: { rackId: string; counts: Record<string, number>; performedById: string; method: CountMethod; source?: string }) {
  const rack = await prisma.rack.findUnique({ where: { id: input.rackId }, include: { products: true } });
  if (!rack) throw new Error("Rack not found");
  const counts = Object.fromEntries(Object.entries(input.counts).map(([k, v]) => [k.toUpperCase(), Math.max(0, Math.floor(Number(v) || 0))]));
  const lines = rack.products.map((p) => ({ productId: p.id, expectedQty: p.stockQty, actualQty: counts[p.sku.toUpperCase()] ?? 0 }));
  const bad = lines.filter((l) => l.expectedQty !== l.actualQty);
  const onRack = new Set(rack.products.map((p) => p.sku.toUpperCase()));
  const foreign = Object.keys(counts).filter((sku) => !onRack.has(sku) && counts[sku] > 0);
  const label = input.method === "MANUAL" ? "Manual count" : input.method === "RFID_READER" ? "RFID reader scan" : "RFID scan";
  return prisma.stockCheck.create({
    data: {
      performedById: input.performedById,
      rackId: rack.id,
      completedAt: bad.length ? undefined : new Date(),
      notes: `${label} of ${rack.code}${input.source ? ` (${input.source})` : ""}: ${lines.length} SKUs, ${bad.length} mismatches${foreign.length ? `; tags from other racks: ${foreign.join(", ")}` : ""}`,
      mismatches: { create: bad },
    },
    include: { mismatches: { include: { product: true } } },
  });
}
