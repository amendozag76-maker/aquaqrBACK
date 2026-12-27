-- Alertas de flujo bajo y notificaciones al celular. Correr en Supabase ANTES de publicar el servidor.
CREATE TABLE IF NOT EXISTS "MachineAlert" (
  "id" TEXT NOT NULL,
  "externalId" TEXT,
  "machineId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "severity" TEXT NOT NULL DEFAULT 'WARNING',
  "title" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "dispenseId" TEXT,
  "customerUserId" TEXT,
  "data" JSONB,
  "courtesyId" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "resolvedById" TEXT,
  "resolvedByName" TEXT,
  "resolutionNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MachineAlert_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "MachineAlert_externalId_key" ON "MachineAlert"("externalId");
CREATE INDEX IF NOT EXISTS "MachineAlert_resolvedAt_createdAt_idx" ON "MachineAlert"("resolvedAt", "createdAt");
CREATE INDEX IF NOT EXISTS "MachineAlert_machineId_createdAt_idx" ON "MachineAlert"("machineId", "createdAt");

CREATE TABLE IF NOT EXISTS "PushSubscription" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "endpoint" TEXT NOT NULL,
  "p256dh" TEXT NOT NULL,
  "auth" TEXT NOT NULL,
  "userAgent" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSuccessAt" TIMESTAMP(3),
  CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");
CREATE INDEX IF NOT EXISTS "PushSubscription_userId_idx" ON "PushSubscription"("userId");

CREATE TABLE IF NOT EXISTS "AppSecret" (
  "key" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AppSecret_pkey" PRIMARY KEY ("key")
);

-- Solo el servidor (dueño de las tablas) las lee; la API pública de Supabase no.
ALTER TABLE "MachineAlert" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PushSubscription" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AppSecret" ENABLE ROW LEVEL SECURITY;

SELECT (SELECT count(*) FROM information_schema.tables WHERE table_name IN ('MachineAlert','PushSubscription','AppSecret')) AS tablas;
