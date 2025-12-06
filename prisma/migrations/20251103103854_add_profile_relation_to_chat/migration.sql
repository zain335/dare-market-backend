-- CreateEnum
CREATE TYPE "AuthMode" AS ENUM ('email', 'twitter', 'wallet');

-- CreateEnum
CREATE TYPE "DisclaimerStatus" AS ENUM ('pending', 'accepted', 'rejected');

-- AlterTable
ALTER TABLE "Profile" ADD COLUMN     "authIdentifier" TEXT,
ADD COLUMN     "authMode" "AuthMode",
ADD COLUMN     "disclaimerStatus" "DisclaimerStatus" NOT NULL DEFAULT 'pending',
ALTER COLUMN "username" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_sender_fkey" FOREIGN KEY ("sender") REFERENCES "Profile"("wallet") ON DELETE RESTRICT ON UPDATE CASCADE;
