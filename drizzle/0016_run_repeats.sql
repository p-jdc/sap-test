ALTER TABLE `run` ADD `repeats` text;--> statement-breakpoint
CREATE INDEX `run_repeats` ON `run` (`repeats`);--> statement-breakpoint
ALTER TABLE `run_queue` ADD `repeats` text;