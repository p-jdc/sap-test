ALTER TABLE `run` ADD `test_set` text;--> statement-breakpoint
ALTER TABLE `run` ADD `test_set_name` text;--> statement-breakpoint
CREATE INDEX `run_test_set` ON `run` (`test_set`);--> statement-breakpoint
ALTER TABLE `run_queue` ADD `test_set` text;--> statement-breakpoint
ALTER TABLE `run_queue` ADD `test_set_name` text;