CREATE TABLE candidate_search_preferences (
  candidate_id TEXT PRIMARY KEY NOT NULL REFERENCES candidates(id),
  role_family TEXT NOT NULL DEFAULT '' CHECK (length(role_family) <= 80),
  seniority TEXT NOT NULL DEFAULT '' CHECK (seniority IN ('', 'entry', 'mid', 'senior', 'lead')),
  minimum_annual_pay INTEGER CHECK (
    minimum_annual_pay IS NULL OR (typeof(minimum_annual_pay) = 'integer' AND minimum_annual_pay BETWEEN 1 AND 10000000)
  ),
  currency TEXT NOT NULL DEFAULT '' CHECK (currency IN ('', 'EUR', 'GBP', 'USD', 'CAD', 'AUD', 'INR')),
  keywords TEXT NOT NULL DEFAULT '' CHECK (length(keywords) <= 500),
  weekly_goal INTEGER CHECK (weekly_goal IS NULL OR (typeof(weekly_goal) = 'integer' AND weekly_goal BETWEEN 1 AND 250)),
  CHECK ((minimum_annual_pay IS NULL AND currency = '') OR (minimum_annual_pay IS NOT NULL AND currency <> ''))
);
