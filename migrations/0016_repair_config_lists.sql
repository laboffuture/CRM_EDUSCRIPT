-- Repair: on newer SQLite (3.54+) the first versions of 0011_lead_sources.sql and 0013_instalment_due_days.sql
-- stored these configuration lists as text strings instead of lists. Turn such a string back into the list it
-- holds; a correct list is left alone, so this is safe on every database.
UPDATE settings SET data = json_set(data, '$.payTerms', json(json_extract(data, '$.payTerms')))
WHERE key = 'cfg' AND json_type(data, '$.payTerms') = 'text' AND json_valid(json_extract(data, '$.payTerms'));
UPDATE settings SET data = json_set(data, '$.sources', json(json_extract(data, '$.sources')))
WHERE key = 'cfg' AND json_type(data, '$.sources') = 'text' AND json_valid(json_extract(data, '$.sources'));
UPDATE settings SET data = json_set(data, '$.camps', json(json_extract(data, '$.camps')))
WHERE key = 'cfg' AND json_type(data, '$.camps') = 'text' AND json_valid(json_extract(data, '$.camps'));
UPDATE settings SET data = json_set(data, '$.fields', json(json_extract(data, '$.fields')))
WHERE key = 'cfg' AND json_type(data, '$.fields') = 'text' AND json_valid(json_extract(data, '$.fields'));
