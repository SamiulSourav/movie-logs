-- Whether a saved suggestion batch came from the owner's ratings (1) or only from the typed text (0).
-- Batches saved before this migration were all personalised.
ALTER TABLE recommendation_batches ADD COLUMN personalized INTEGER NOT NULL DEFAULT 1;
