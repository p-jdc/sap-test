CREATE TABLE `test_proposal` (
	`branch` text PRIMARY KEY NOT NULL,
	`commit` text NOT NULL,
	`number` integer NOT NULL,
	`url` text NOT NULL,
	`base` text NOT NULL,
	`state` text NOT NULL,
	`proposed_at` integer NOT NULL,
	`proposed_by` text,
	`checked_at` integer NOT NULL
);
