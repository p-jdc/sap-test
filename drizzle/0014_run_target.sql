CREATE TABLE `app_person_target` (
	`user_id` text PRIMARY KEY NOT NULL,
	`target` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `run` ADD `target` text;--> statement-breakpoint
ALTER TABLE `run_queue` ADD `target` text;