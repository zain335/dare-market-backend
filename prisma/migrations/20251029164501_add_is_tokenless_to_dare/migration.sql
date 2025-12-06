/*
  Warnings:

  - You are about to drop the column `avatarUrl` on the `Profile` table. All the data in the column will be lost.
  - You are about to drop the column `bio` on the `Profile` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[username]` on the table `Profile` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[email]` on the table `Profile` will be added. If there are existing duplicate values, this will fail.
  - Added the required column `updatedAt` to the `Profile` table without a default value. This is not possible if the table is not empty.
  - Added the required column `username` to the `Profile` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "Dare" ADD COLUMN     "isTokenless" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Profile" DROP COLUMN "avatarUrl",
DROP COLUMN "bio",
ADD COLUMN     "avatarCid" CHAR(59),
ADD COLUMN     "bannerCid" CHAR(59),
ADD COLUMN     "discord" VARCHAR(64),
ADD COLUMN     "email" TEXT,
ADD COLUMN     "facebook" VARCHAR(64),
ADD COLUMN     "followers" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "instagram" VARCHAR(64),
ADD COLUMN     "offlineBannerCid" CHAR(59),
ADD COLUMN     "profileBio" TEXT,
ADD COLUMN     "shortBio" VARCHAR(160),
ADD COLUMN     "tiktok" VARCHAR(64),
ADD COLUMN     "twitter" VARCHAR(64),
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "username" TEXT NOT NULL,
ADD COLUMN     "youtube" VARCHAR(64);

-- CreateIndex
CREATE UNIQUE INDEX "Profile_username_key" ON "Profile"("username");

-- CreateIndex
CREATE UNIQUE INDEX "Profile_email_key" ON "Profile"("email");
