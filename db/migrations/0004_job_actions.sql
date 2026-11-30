CREATE TABLE "job_actions" (
	"user_id" text NOT NULL,
	"job_id" text NOT NULL,
	"action" text NOT NULL,
	"job" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "job_actions_user_id_job_id_pk" PRIMARY KEY("user_id","job_id")
);
--> statement-breakpoint
ALTER TABLE "job_actions" ADD CONSTRAINT "job_actions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_actions_user_action" ON "job_actions" USING btree ("user_id","action","created_at");