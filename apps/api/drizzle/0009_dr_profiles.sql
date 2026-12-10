CREATE TABLE "dr_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"source_env_id" uuid NOT NULL,
	"target_env_id" uuid NOT NULL,
	"selection" jsonb NOT NULL,
	"terraform_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"include_divisions" boolean DEFAULT false NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "dr_profiles_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "environments" ADD COLUMN "dr_auto_apply" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "auto_apply" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "dr_profile_id" uuid;--> statement-breakpoint
ALTER TABLE "dr_profiles" ADD CONSTRAINT "dr_profiles_source_env_id_environments_id_fk" FOREIGN KEY ("source_env_id") REFERENCES "public"."environments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dr_profiles" ADD CONSTRAINT "dr_profiles_target_env_id_environments_id_fk" FOREIGN KEY ("target_env_id") REFERENCES "public"."environments"("id") ON DELETE no action ON UPDATE no action;