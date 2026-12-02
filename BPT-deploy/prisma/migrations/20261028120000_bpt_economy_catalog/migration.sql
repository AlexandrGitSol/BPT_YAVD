-- This migration is for the new, empty BPT experimental database only.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM game_sessions) THEN
    RAISE EXCEPTION 'BPT catalog migration requires an empty game database';
  END IF;
END $$;

ALTER TABLE object_types ADD COLUMN label TEXT NOT NULL DEFAULT '';
ALTER TABLE object_types ADD COLUMN buyout_price INTEGER NOT NULL DEFAULT 0;
ALTER TABLE object_types ADD COLUMN income_per_cycle INTEGER NOT NULL DEFAULT 0;
ALTER TABLE object_types ADD COLUMN lot_limit INTEGER NOT NULL DEFAULT 3;
ALTER TABLE object_types ADD CONSTRAINT object_types_lot_limit_positive CHECK (lot_limit > 0);
ALTER TABLE object_types ADD CONSTRAINT object_types_buyout_nonnegative CHECK (buyout_price >= 0);

ALTER TABLE patents ADD COLUMN owned_object_id UUID;
ALTER TABLE patents ADD CONSTRAINT patents_owned_object_id_fkey FOREIGN KEY (owned_object_id) REFERENCES owned_objects(id) ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX patents_owned_object_id_idx ON patents(owned_object_id);

DELETE FROM object_yields;
DELETE FROM object_types;
DELETE FROM resource_types;

INSERT INTO object_types (id, code, label, category, purchase_base_price, buyout_price, income_per_cycle, lot_limit, production_rules_json) VALUES
  ('30000000-0000-4000-8000-000000000001', 'PARK', 'Парк', 'Город', 3000, 1500, -100, 3, '{"supplierCode":null,"listedIncome":0,"listedUtility":100}'::jsonb),
  ('30000000-0000-4000-8000-000000000002', 'HOUSE', 'Дом', 'Услуги', 5000, 3000, 1300, 3, '{"supplierCode":"SAWMILL","listedIncome":1500,"listedUtility":200}'::jsonb),
  ('30000000-0000-4000-8000-000000000003', 'WORKSHOP', 'Мастерская', 'Услуги', 6000, 3500, 1300, 3, '{"supplierCode":"METAL_PLANT","listedIncome":1500,"listedUtility":200}'::jsonb),
  ('30000000-0000-4000-8000-000000000004', 'STORE', 'Магазин', 'Услуги', 6000, 3500, 1300, 3, '{"supplierCode":"GLASS_PLANT","listedIncome":1500,"listedUtility":200}'::jsonb),
  ('30000000-0000-4000-8000-000000000005', 'CAFE', 'Кафе', 'Услуги', 7000, 4000, 1800, 3, '{"supplierCode":"FOOD_PLANT","listedIncome":2000,"listedUtility":200}'::jsonb),
  ('30000000-0000-4000-8000-000000000006', 'BAKERY', 'Пекарня', 'Услуги', 7000, 4000, 1800, 3, '{"supplierCode":"FOOD_PLANT","listedIncome":2000,"listedUtility":200}'::jsonb),
  ('30000000-0000-4000-8000-000000000007', 'CINEMA', 'Кинотеатр', 'Услуги', 10000, 6000, 2700, 3, '{"supplierCode":"POWER_PLANT","listedIncome":3000,"listedUtility":300}'::jsonb),
  ('30000000-0000-4000-8000-000000000008', 'HOTEL', 'Отель', 'Услуги', 12000, 7000, 3100, 3, '{"supplierCode":"BRICK_PLANT","listedIncome":3500,"listedUtility":400}'::jsonb),
  ('30000000-0000-4000-8000-000000000009', 'BUSINESS_CENTER', 'Бизнес-центр', 'Услуги', 15000, 9000, 3600, 3, '{"supplierCode":"POWER_PLANT","listedIncome":4000,"listedUtility":400}'::jsonb),
  ('30000000-0000-4000-8000-000000000010', 'SAWMILL', 'Лесопилка', 'Производство', 8000, 4500, 1800, 3, '{"supplierCode":null,"listedIncome":2000,"listedUtility":200}'::jsonb),
  ('30000000-0000-4000-8000-000000000011', 'BRICK_PLANT', 'Кирпичный завод', 'Производство', 9000, 5000, 2200, 3, '{"supplierCode":null,"listedIncome":2500,"listedUtility":300}'::jsonb),
  ('30000000-0000-4000-8000-000000000012', 'GLASS_PLANT', 'Стекольный завод', 'Производство', 9000, 5000, 2200, 3, '{"supplierCode":null,"listedIncome":2500,"listedUtility":300}'::jsonb),
  ('30000000-0000-4000-8000-000000000013', 'FOOD_PLANT', 'Пищевой комбинат', 'Производство', 9000, 5000, 2200, 3, '{"supplierCode":null,"listedIncome":2500,"listedUtility":300}'::jsonb),
  ('30000000-0000-4000-8000-000000000014', 'POWER_PLANT', 'Электростанция', 'Производство', 10000, 6000, 2200, 3, '{"supplierCode":null,"listedIncome":2500,"listedUtility":300}'::jsonb),
  ('30000000-0000-4000-8000-000000000015', 'METAL_PLANT', 'Металлоперерабатывающий завод', 'Производство', 10000, 6000, 2200, 3, '{"supplierCode":null,"listedIncome":2500,"listedUtility":300}'::jsonb);
