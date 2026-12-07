CREATE TABLE `app_person_view` (
	`user_id` text PRIMARY KEY NOT NULL,
	`technical` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
