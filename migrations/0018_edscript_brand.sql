-- The EDSCRIPT name in the saved settings: organisation, message and e-mail templates, sender name.
-- Student IDs (LOF-26-…), staff and branch codes, e-mail addresses and web addresses are not touched.
-- To undo: UPDATE settings SET data=replace(data,'EDSCRIPT','Lab of Future') WHERE key='cfg';
UPDATE settings
SET data = replace(replace(replace(data, 'Lab of Future (LOF)', 'EDSCRIPT'), 'Lab of Future', 'EDSCRIPT'), 'Welcome to LOF!', 'Welcome to EDSCRIPT!'),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_by = 'edscript-brand'
WHERE key = 'cfg' AND (instr(data, 'Lab of Future') OR instr(data, 'Welcome to LOF!'));
