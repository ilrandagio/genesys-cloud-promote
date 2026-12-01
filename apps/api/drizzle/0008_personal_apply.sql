ALTER TABLE "environments" ADD COLUMN "personal_apply" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "exec_token_encrypted" text;