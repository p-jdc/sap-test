CREATE TABLE `run_queue` (
	`id` text PRIMARY KEY NOT NULL,
	`queued_at` integer NOT NULL,
	`files` text NOT NULL,
	`grep` text,
	`headed` integer NOT NULL,
	`by` text,
	`user_id` text,
	`error` text
);
--> statement-breakpoint
CREATE INDEX `run_queue_queued_at` ON `run_queue` (`queued_at`);