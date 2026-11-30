-- AlterTable
ALTER TABLE "nfc_tags" ADD COLUMN "riddle_answer" VARCHAR(120);

-- CreateTable
CREATE TABLE "tag_riddle_solves" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "tag_id" UUID NOT NULL,
    "solved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tag_riddle_solves_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tag_riddle_solves_user_id_tag_id_key" ON "tag_riddle_solves"("user_id", "tag_id");

-- AddForeignKey
ALTER TABLE "tag_riddle_solves" ADD CONSTRAINT "tag_riddle_solves_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tag_riddle_solves" ADD CONSTRAINT "tag_riddle_solves_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "nfc_tags"("id") ON DELETE CASCADE ON UPDATE CASCADE;
