ALTER TABLE "stations" ADD COLUMN "bookingProfile" TEXT NOT NULL DEFAULT 'STANDARD';
ALTER TABLE "stations" ADD COLUMN "psvr2Rates" TEXT;

UPDATE "stations"
SET "bookingProfile" = 'PSVR2', "psvr2Rates" = '{"trial":150,"standard":300,"extended":600}',
    "hourlyRate" = 600, "minDuration" = 0.25, "hasControllers" = false
WHERE "id" = (
  SELECT "id" FROM "stations"
  WHERE "id" = 'psvr2' OR lower(replace(replace(trim("name"), ' ', ''), '-', '')) IN ('psvr2', 'playstationvr2')
  ORDER BY "isActive" DESC, ("id" = 'psvr2') DESC, "createdAt", "id"
  LIMIT 1
);

INSERT INTO "stations" ("id", "name", "description", "specs", "hourlyRate", "minDuration", "hasControllers", "bookingProfile", "psvr2Rates", "isActive", "position", "createdAt", "updatedAt")
SELECT 'psvr2', 'PSVR2', 'Play in virtual reality with PlayStation VR2.', 'PlayStation VR2 headset · 15, 30 or 60 minutes', 600, 0.25, false, 'PSVR2', '{"trial":150,"standard":300,"extended":600}', true, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "stations" WHERE "bookingProfile" = 'PSVR2');
