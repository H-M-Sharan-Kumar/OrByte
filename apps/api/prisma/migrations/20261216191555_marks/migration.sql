-- CreateEnum
CREATE TYPE "AssessmentType" AS ENUM ('INTERNAL', 'ASSIGNMENT', 'QUIZ', 'LAB', 'OTHER');

-- CreateEnum
CREATE TYPE "AssessmentStatus" AS ENUM ('DRAFT', 'SUBMITTED');

-- AlterTable
ALTER TABLE "institutions" ADD COLUMN     "marks_correction_days" INTEGER NOT NULL DEFAULT 7;

-- CreateTable
CREATE TABLE "assessments" (
    "id" UUID NOT NULL,
    "institution_id" UUID NOT NULL,
    "allocation_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" "AssessmentType" NOT NULL,
    "max_marks" DECIMAL(6,2) NOT NULL,
    "pass_marks" DECIMAL(6,2),
    "decimal_places" INTEGER NOT NULL DEFAULT 0,
    "status" "AssessmentStatus" NOT NULL DEFAULT 'DRAFT',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "submitted_at" TIMESTAMP(3),
    "correctable_until" TIMESTAMP(3),
    "created_by_faculty_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_marks" (
    "id" UUID NOT NULL,
    "institution_id" UUID NOT NULL,
    "assessment_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "marks" DECIMAL(6,2),
    "absent" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by_faculty_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "student_marks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mark_versions" (
    "id" UUID NOT NULL,
    "mark_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "previous_marks" DECIMAL(6,2),
    "previous_absent" BOOLEAN NOT NULL,
    "new_marks" DECIMAL(6,2),
    "new_absent" BOOLEAN NOT NULL,
    "reason" TEXT NOT NULL,
    "changed_by_faculty_id" UUID NOT NULL,
    "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mark_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "assessments_institution_id_idx" ON "assessments"("institution_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessments_allocation_id_name_key" ON "assessments"("allocation_id", "name");

-- CreateIndex
CREATE INDEX "student_marks_student_id_idx" ON "student_marks"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_marks_assessment_id_student_id_key" ON "student_marks"("assessment_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "mark_versions_mark_id_version_key" ON "mark_versions"("mark_id", "version");

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_allocation_id_fkey" FOREIGN KEY ("allocation_id") REFERENCES "subject_allocations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_marks" ADD CONSTRAINT "student_marks_assessment_id_fkey" FOREIGN KEY ("assessment_id") REFERENCES "assessments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_marks" ADD CONSTRAINT "student_marks_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mark_versions" ADD CONSTRAINT "mark_versions_mark_id_fkey" FOREIGN KEY ("mark_id") REFERENCES "student_marks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
