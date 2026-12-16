-- CreateEnum
CREATE TYPE "TopicCoverage" AS ENUM ('COMPLETED', 'PARTIAL');

-- CreateTable
CREATE TABLE "syllabi" (
    "id" UUID NOT NULL,
    "institution_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "approved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "syllabi_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "syllabus_units" (
    "id" UUID NOT NULL,
    "syllabus_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,

    CONSTRAINT "syllabus_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "syllabus_topics" (
    "id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "hours" DECIMAL(5,2) NOT NULL,

    CONSTRAINT "syllabus_topics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session_topics" (
    "id" UUID NOT NULL,
    "class_session_id" UUID NOT NULL,
    "topic_id" UUID NOT NULL,
    "coverage" "TopicCoverage" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_topics_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "syllabi_subject_id_key" ON "syllabi"("subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "syllabus_units_syllabus_id_number_key" ON "syllabus_units"("syllabus_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "syllabus_topics_unit_id_title_key" ON "syllabus_topics"("unit_id", "title");

-- CreateIndex
CREATE INDEX "session_topics_topic_id_idx" ON "session_topics"("topic_id");

-- CreateIndex
CREATE UNIQUE INDEX "session_topics_class_session_id_topic_id_key" ON "session_topics"("class_session_id", "topic_id");

-- AddForeignKey
ALTER TABLE "syllabi" ADD CONSTRAINT "syllabi_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "syllabus_units" ADD CONSTRAINT "syllabus_units_syllabus_id_fkey" FOREIGN KEY ("syllabus_id") REFERENCES "syllabi"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "syllabus_topics" ADD CONSTRAINT "syllabus_topics_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "syllabus_units"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_topics" ADD CONSTRAINT "session_topics_class_session_id_fkey" FOREIGN KEY ("class_session_id") REFERENCES "class_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_topics" ADD CONSTRAINT "session_topics_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "syllabus_topics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
