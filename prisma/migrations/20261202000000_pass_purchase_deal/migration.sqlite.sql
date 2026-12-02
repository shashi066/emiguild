-- Records the price context of each online pass purchase so the daily deal can be measured.
ALTER TABLE "pass_purchases" ADD COLUMN "dealPercent" INTEGER;
ALTER TABLE "pass_purchases" ADD COLUMN "listPricePaise" INTEGER;
ALTER TABLE "pass_purchases" ADD COLUMN "everydayPricePaise" INTEGER;
