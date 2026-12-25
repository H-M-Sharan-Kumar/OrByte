CREATE TABLE "holidays" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"section_id" uuid,
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "holiday_once" UNIQUE NULLS NOT DISTINCT("date","section_id")
);
--> statement-breakpoint
CREATE TABLE "timetable_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"timetable_id" uuid NOT NULL,
	"day" integer NOT NULL,
	"start" text NOT NULL,
	"end" text NOT NULL,
	"label" text NOT NULL,
	"kind" text NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"staff" text,
	"room" text,
	"needs_review" boolean DEFAULT false NOT NULL,
	"review_note" text,
	"verified_at" timestamp with time zone,
	CONSTRAINT "entry_day" CHECK ("timetable_entries"."day" between 1 and 7),
	CONSTRAINT "entry_time" CHECK ("timetable_entries"."start" < "timetable_entries"."end")
);
--> statement-breakpoint
CREATE TABLE "timetables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"section_id" uuid NOT NULL,
	"semester" text NOT NULL,
	"room" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"effective_from" date,
	"effective_to" date,
	"source_note" text,
	"based_on_id" uuid,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "class_sessions" ADD COLUMN "timetable_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "class_sessions" ADD COLUMN "rescheduled_to" text;--> statement-breakpoint
ALTER TABLE "sections" ADD COLUMN "usn_from" integer;--> statement-breakpoint
ALTER TABLE "sections" ADD COLUMN "usn_to" integer;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_section_id_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."sections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_timetable_id_timetables_id_fk" FOREIGN KEY ("timetable_id") REFERENCES "public"."timetables"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetables" ADD CONSTRAINT "timetables_section_id_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "public"."sections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entries_timetable_day" ON "timetable_entries" USING btree ("timetable_id","day");--> statement-breakpoint
CREATE INDEX "timetables_section" ON "timetables" USING btree ("section_id","status");--> statement-breakpoint
ALTER TABLE "class_sessions" ADD CONSTRAINT "class_sessions_timetable_entry_id_timetable_entries_id_fk" FOREIGN KEY ("timetable_entry_id") REFERENCES "public"."timetable_entries"("id") ON DELETE set null ON UPDATE no action;