CREATE TABLE `app_workflow` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`system` text,
	`address` text,
	`goal` text NOT NULL,
	`plan` text,
	`rounds` text NOT NULL,
	`approved_hash` text,
	`approved_by` text,
	`approved_at` integer,
	`cancelled_at` integer,
	`created_by` text,
	`created_at` integer NOT NULL
);
