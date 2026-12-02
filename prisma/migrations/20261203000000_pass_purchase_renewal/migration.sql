-- Links a renewal-priced purchase to the old pass it renewed, so each old pass earns the renewal price once.
ALTER TABLE "pass_purchases" ADD COLUMN "renewalOfPassId" TEXT;
CREATE INDEX "pass_purchases_renewalOfPassId_idx" ON "pass_purchases"("renewalOfPassId");
