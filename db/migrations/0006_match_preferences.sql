CREATE TABLE "match_preferences" (
	"user_id" text PRIMARY KEY NOT NULL,
	"locations" text[],
	"remote" text,
	"seniority" text,
	"excluded_terms" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "match_preferences" ADD CONSTRAINT "match_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;