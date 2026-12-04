CREATE TABLE `signavio_process` (
	`model_id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`model` text NOT NULL,
	`imported_at` integer NOT NULL,
	`imported_by` text,
	`xml` text NOT NULL,
	`outline` text NOT NULL,
	`changes` text
);
