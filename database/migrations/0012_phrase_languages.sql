-- Old games keep the historic letter rules and tile indexes.
ALTER TABLE rounds ADD COLUMN phrase_language TEXT;
ALTER TABLE rounds ADD COLUMN sources_json TEXT CHECK (sources_json IS NULL OR json_valid(sources_json));
-- Historic single-source choices can be recovered without reading a live catalog.
UPDATE rounds SET sources_json = (
  SELECT json_array(json_object('language', json_extract(a.payload_json,'$.language'),
                                'difficulty', json_extract(a.payload_json,'$.difficulty')))
    FROM actions a WHERE a.round_id = rounds.id AND a.action_type IN ('game:start','round:start')
    AND json_type(a.payload_json,'$.language')='text' AND json_type(a.payload_json,'$.difficulty')='text'
    ORDER BY a.rowid LIMIT 1
);
UPDATE rounds SET phrase_language = json_extract(sources_json,'$[0].language') WHERE sources_json IS NOT NULL;
