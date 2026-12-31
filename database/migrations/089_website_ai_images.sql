-- Pictures the AI drew for a customer's website, counted per day (UTC) next to the text drafts.
ALTER TABLE website_ai_usage ADD COLUMN IF NOT EXISTS images integer NOT NULL DEFAULT 0;
