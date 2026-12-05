import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db, closeDatabase } from "../../db/index.js";
import { t } from "../../server/trpc.js";
import { appRouter } from "../../server/routers/index.js";
import {
  InventoryCountSession,
  INVENTORY_COUNT_STATUS,
} from "../../db/schema/inventoryCountSession.js";
import { Stock } from "../../db/schema/stock.js";
import { ROLES } from "../../types/user.js";
import {
  clearDatabase,
  getOrCreateTestTenant,
  createTestUser,
  createTestLocation,
  createTestSupplier,
  createTestProduct,
} from "../helpers/testDb.js";

const createCaller = t.createCallerFactory(appRouter);
const caller = (
  user: { id: string; role: string },
  tenantId: string,
  userLocationId: string | null = null,
) =>
  createCaller({
    req: {} as never,
    res: {} as never,
    db,
    user: { id: user.id, role: user.role },
    userLocationId,
    tenantId,
    isDemoTenant: false,
    clerkUserId: null,
    clerkOrgId: null,
    isOwner: false,
  });

describe("integration | getSuggestedPOs — projection floor", () => {
  beforeEach(async () => {
    await clearDatabase();
  });
  afterAll(async () => {
    await closeDatabase();
  });

  it("never projects below 0, and never suggests ordering more than the par level", async () => {
    const tenantId = await getOrCreateTestTenant();
    const location = await createTestLocation();
    const supplier = await createTestSupplier();
    const admin = await createTestUser({
      role: ROLES.admin,
      email: "admin@x.com",
    });

    const product = await createTestProduct({
      supplier_id: supplier!.id,
      unit: ["each"],
    });

    // expectedUsage (20) far exceeds qty (5): raw projection would be -15.
    // Before the fix, rawOrderQty = parLevel - projectedQty = 12 - (-15) = 27,
    // i.e. a suggestion to order more than double the par level.
    await db.insert(Stock).values({
      location_id: location!.id,
      productId: product!.id,
      tenant_id: tenantId,
      qty: 5,
      expectedUsage: 20,
      minimumStockLevel: 10,
      parLevel: 12,
    });

    const [session] = await db
      .insert(InventoryCountSession)
      .values({
        tenant_id: tenantId,
        location_id: location!.id,
        created_by: admin!.id,
        week_identifier: "2026-W42",
        status: INVENTORY_COUNT_STATUS.completed,
      })
      .returning();

    const result = await caller(
      admin!,
      tenantId,
    ).inventoryCount.getSuggestedPOs({
      session_id: session!.id,
      location_id: location!.id,
    });

    expect(result.suggestedPOs).toHaveLength(1);
    const item = result.suggestedPOs[0]!.items[0]!;

    // Projection floored at 0, never negative.
    expect(item.projected_qty).toBe(0);
    // Order quantity capped at the par level, never beyond it.
    expect(item.order_qty).toBe(12);
    expect(item.order_qty).toBeLessThanOrEqual(item.par_level);
  });
});
