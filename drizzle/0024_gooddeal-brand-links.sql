CREATE TABLE `gooddeal_brand_links` (
	`brand_id` text PRIMARY KEY NOT NULL,
	`gooddeal_id` text NOT NULL,
	`verified_at` integer NOT NULL,
	FOREIGN KEY (`brand_id`) REFERENCES `brands`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gooddeal_brand_links_gooddeal_id_unique` ON `gooddeal_brand_links` (`gooddeal_id`);