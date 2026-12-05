-- CreateTable
CREATE TABLE "PreAuthCsrf" (
    "idHash" CHAR(64) NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PreAuthCsrf_pkey" PRIMARY KEY ("idHash")
);

-- CreateTable
CREATE TABLE "AuthSession" (
    "jtiHash" CHAR(64) NOT NULL,
    "userId" TEXT NOT NULL,
    "csrfTokenHash" CHAR(64),
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthSession_pkey" PRIMARY KEY ("jtiHash")
);

-- CreateIndex
CREATE INDEX "PreAuthCsrf_expiresAt_idx" ON "PreAuthCsrf"("expiresAt");

-- CreateIndex
CREATE INDEX "AuthSession_expiresAt_idx" ON "AuthSession"("expiresAt");

-- AddForeignKey
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
