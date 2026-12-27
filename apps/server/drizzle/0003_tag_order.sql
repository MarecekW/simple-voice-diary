ALTER TABLE `entry_tags` ADD `position` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Until now an entry's tags were shown by name: they keep those places, also when one is renamed.
UPDATE `entry_tags` SET `position` = (
  SELECT count(*) FROM `entry_tags` AS `other`
  WHERE `other`.`entry_id` = `entry_tags`.`entry_id` AND `other`.`name_norm` < `entry_tags`.`name_norm`
);
