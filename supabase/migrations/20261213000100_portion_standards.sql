-- SQL 88 (Dec 13, 2026): plan every dish for the full guest count.
-- House rule (Chef JP): 1 to 1.2 kg raw protein feeds 10 to 12 buffet guests, per main dish, for the whole headcount.
-- The old shares planned each main for 60% of guests (and vegetables 60%, pasta 70%, salads and desserts 80%),
-- which bought too little. Food trays are sold per tray and are not affected.
-- Also sets the two recipes encoded on Dec 12, 2026 to the rule: Chicken Adobo 3 chickens (3.6 kg) = 30 guests,
-- Romualdo's Fried Chicken 1 chicken (1.2 kg) = 10 guests, Lumpiang Shanghai 1 tray (50 pieces) = 16 guests at 3 pieces each.
-- Safe to run more than once.
update course_rules set share = 1.0, note = 'every guest: one tray per 10 guests for each dish (house rule, Dec 2026)'
 where course in ('Main', 'Vegetables', 'Pasta / noodles', 'Salad / appetizer', 'Dessert');
update recipes r set batch_serves = 30 from dishes d where d.id = r.dish_id and d.name = 'Chicken Adobo';
update recipes r set batch_serves = 10 from dishes d where d.id = r.dish_id and d.name in ('Romualdo’s Fried Chicken', 'Romualdo''s Fried Chicken');
update recipes r set batch_serves = 16 from dishes d where d.id = r.dish_id and d.name = 'Lumpiang Shanghai';
select course, share from course_rules order by course;
