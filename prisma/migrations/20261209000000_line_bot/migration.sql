-- CreateEnum
CREATE TYPE "EntryKind" AS ENUM ('EXPENSE', 'INCOME');

-- CreateEnum
CREATE TYPE "GroupMode" AS ENUM ('PERSONAL', 'SHARED', 'TRIP');

-- CreateEnum
CREATE TYPE "GroupStatus" AS ENUM ('ACTIVE', 'CLOSED');

-- AlterTable
ALTER TABLE "Group" ADD COLUMN     "lineChatId" TEXT,
ADD COLUMN     "mode" "GroupMode" NOT NULL DEFAULT 'SHARED',
ADD COLUMN     "status" "GroupStatus" NOT NULL DEFAULT 'ACTIVE';

-- AlterTable
ALTER TABLE "Participant" ADD COLUMN     "active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lineUserId" TEXT;

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "kind" "EntryKind" NOT NULL DEFAULT 'EXPENSE';

-- CreateTable
CREATE TABLE "LineChat" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "homeGroupId" TEXT,
    "activeTripId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LineChat_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LineChat_homeGroupId_key" ON "LineChat"("homeGroupId");

-- CreateIndex
CREATE UNIQUE INDEX "LineChat_activeTripId_key" ON "LineChat"("activeTripId");

-- CreateIndex
CREATE UNIQUE INDEX "Participant_groupId_lineUserId_key" ON "Participant"("groupId", "lineUserId");

-- AddForeignKey
ALTER TABLE "Group" ADD CONSTRAINT "Group_lineChatId_fkey" FOREIGN KEY ("lineChatId") REFERENCES "LineChat"("id") ON DELETE SET NULL ON UPDATE CASCADE;

